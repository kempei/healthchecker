# AWS Health Checker

UptimeRobot ライクな自己ホスト型ヘルスチェックシステム。AWS 上で完結するサーバーレス構成。

## 概要

- **ダッシュボード**: S3 静的 HTML + CloudFront（Auth0 認証）
- **ヘルスチェック**: EventBridge + Lambda
- **API**: Lambda Function URL（API Gateway 不使用）
- **通知**: SES メール
- **データ**: S3 JSON ファイル

---

## アーキテクチャ

```
[EventBridge (スケジューラ)]
        |
        v
[Lambda: hc-checker]
   |          |
   v          v
[S3: データバケット]  [SES メール通知]
   |
   v
[Lambda Function URL: hc-api]
        |
        v
[CloudFront + S3: ダッシュボードバケット]
        |
        v
[Auth0 認証 (ブラウザ)]
```

---

## S3 バケット構成

バケットは2つ使用する。どちらもパブリックアクセスはブロック。

### `hc-data-<account-id>`（データバケット）

Lambda が読み書きする。ダッシュボードからは Lambda Function URL 経由でのみアクセス。

```
hc-data-<account-id>/
├── monitors/
│   ├── index.json                 # モニター一覧インデックス
│   └── {monitor_id}.json          # モニター設定（1モニター1ファイル）
├── status/
│   └── {monitor_id}.json          # 現在ステータス（ダッシュボード一覧用）
└── results/
    └── {monitor_id}/
        └── {YYYY-MM}.json         # 月次チェック結果（最大12ファイル/モニター）
```

### `hc-dashboard-<account-id>`（ダッシュボードバケット）

静的 HTML/JS/CSS を配置。CloudFront OAC 経由のみアクセス可能。

---

## データ仕様

### `monitors/index.json`

```json
[
  {
    "monitor_id": "abc123",
    "name": "本番サイト",
    "enabled": true
  }
]
```

### `monitors/{monitor_id}.json`

```json
{
  "monitor_id": "abc123",
  "name": "本番サイト",
  "type": "http",
  "url": "https://example.com",
  "interval_minutes": 5,
  "timeout_seconds": 30,
  "expected_status_codes": [200, 302],
  "keyword": null,
  "notification_emails": ["admin@example.com"],
  "enabled": true,
  "created_at": "2026-01-01T00:00:00Z",
  "updated_at": "2026-01-01T00:00:00Z"
}
```

TCP チェックの場合は `url` の代わりに `host` と `port` を使用する。

| フィールド | 型 | 説明 |
|------------|-----|------|
| `type` | String | `http` / `tcp` |
| `url` | String | チェック対象 URL（HTTP 用） |
| `host` | String | ホスト名/IP（TCP 用） |
| `port` | Number | ポート番号（TCP 用） |
| `interval_minutes` | Number | チェック間隔: 1, 5, 10, 15, 30, 60 |
| `timeout_seconds` | Number | タイムアウト（デフォルト: 30） |
| `expected_status_codes` | Number[] | 正常とみなす HTTP ステータスコードのリスト（例: `[200, 302]`） |
| `keyword` | String \| null | レスポンスボディに含まれるべきキーワード（任意） |
| `notification_emails` | String[] | 通知先メールアドレス |

### `status/{monitor_id}.json`

チェックのたびに上書き更新する。稼働率・平均レスポンスタイムは `results/` の該当期間ファイルから計算して反映する。

```json
{
  "monitor_id": "abc123",
  "name": "本番サイト",
  "current_status": "up",
  "last_checked_at": "2026-03-07T12:00:00Z",
  "last_status_change_at": "2026-02-01T08:30:00Z",
  "uptime_24h": 100.0,
  "uptime_7d": 99.9,
  "uptime_30d": 99.8,
  "avg_response_time_ms_24h": 142
}
```

### `results/{monitor_id}/{YYYY-MM}.json`

月ごとのチェック結果配列。チェックのたびに読み込み→追記→書き戻しする。

```json
[
  {
    "checked_at": "2026-03-07T12:00:00Z",
    "status": "up",
    "response_time_ms": 142,
    "status_code": 200,
    "error_message": null
  },
  {
    "checked_at": "2026-03-07T12:05:00Z",
    "status": "down",
    "response_time_ms": null,
    "status_code": null,
    "error_message": "Connection timeout"
  }
]
```

- `response_time_ms`: リクエスト送信からレスポンス受信完了までの時間。タイムアウトや接続エラーの場合は `null`。
- `status_code`: HTTP チェックのみ。TCP チェックおよびエラー時は `null`。
- 保持期間: 1年（12ファイル）。S3 ライフサイクルルールで366日後に自動削除。

---

## Lambda 関数

### `hc-checker`（ヘルスチェック実行）

- **トリガー**: EventBridge スケジュールルール（1 分ごとに実行）
- **処理フロー**:
  1. `monitors/index.json` を取得し `enabled=true` のモニター一覧を取得
  2. 各モニターの設定ファイルを取得
  3. 現在時刻と `interval_minutes` を照合し、チェック対象を絞り込む
  4. 対象モニターを並列でチェック実行
  5. 当月の `results/{monitor_id}/{YYYY-MM}.json` に結果を追記（読み込み→追記→書き戻し）
  6. `status/{monitor_id}.json` を更新（稼働率・平均レスポンスタイムを再計算して反映）
  7. ステータスが変化した場合（up→down / down→up）に SES でメール送信

- **HTTP チェック**:
  - GET リクエストを送信しレスポンスタイムを計測
  - ステータスコードが `expected_status_codes` のいずれかと一致すれば `up`
  - `keyword` が指定されている場合はレスポンスボディを検索し、含まれない場合は `down`
  - タイムアウト内に応答がない場合は `down`

- **TCP チェック**:
  - 指定ホスト・ポートへの TCP 接続を試みレスポンスタイムを計測
  - 接続成功 → `up`、失敗またはタイムアウト → `down`

- **ランタイム**: Node.js 26.x
- **タイムアウト**: 60 秒
- **メモリ**: 256MB

### `hc-api`（REST API）

- **エンドポイント**: Lambda Function URL（HTTPS）
- **CORS**: ダッシュボードの CloudFront ドメインのみ許可
- **認証**: Authorization ヘッダーの Bearer トークン（Auth0 JWT）を Lambda 内で検証
  - Auth0 の JWKS エンドポイントから公開鍵を取得して署名検証
  - `audience` と `issuer` を検証
- **ランタイム**: Node.js 26.x

---

## API 仕様（Lambda Function URL）

Lambda Function URL はパスルーティングを持たないため、`hc-api` Lambda 内でパスと HTTP メソッドを解釈してルーティングする。

| メソッド | パス | 説明 |
|----------|------|------|
| GET | `/monitors` | モニター一覧（ステータス付き）を取得 |
| POST | `/monitors` | モニター作成 |
| GET | `/monitors/{id}` | モニター詳細取得 |
| PUT | `/monitors/{id}` | モニター更新 |
| DELETE | `/monitors/{id}` | モニター削除 |
| GET | `/monitors/{id}/history` | チェック履歴取得（クエリ: `year`, `month`） |

全エンドポイントで Auth0 Bearer トークンが必須。

---

## SES 通知

### 通知タイミング

- **ダウン検知**: `up` → `down` に変化したとき
- **復旧検知**: `down` → `up` に変化したとき

### メール内容（ダウン通知）

```
件名: [ALERT] <モニター名> がダウンしました

<モニター名> でエラーが検出されました。

URL:        https://example.com
ステータス: DOWN
発生日時:   2026-03-07 12:00:00 UTC
エラー内容: Connection timeout

ダッシュボード: https://<cloudfront-domain>/
```

### メール内容（復旧通知）

```
件名: [RESOLVED] <モニター名> が復旧しました

<モニター名> が復旧しました。

URL:        https://example.com
ステータス: UP
復旧日時:   2026-03-07 12:05:00 UTC
ダウン時間: 5 分

ダッシュボード: https://<cloudfront-domain>/
```

---

## ダッシュボード（S3 + CloudFront）

### 認証フロー

1. ブラウザで CloudFront ドメインにアクセス
2. 未認証の場合は Auth0 Universal Login にリダイレクト
3. ログイン後、Auth0 からアクセストークン（JWT）を取得
4. `hc-api` の Lambda Function URL に Bearer トークン付きでリクエスト

### 画面構成

**モニター一覧画面（トップ）**

- モニターカード一覧
  - モニター名
  - 現在ステータス（UP / DOWN バッジ）
  - 最終チェック日時
  - 稼働率（24h / 7d / 30d）
  - 平均レスポンスタイム（直近24時間）
- 「モニター追加」ボタン

**モニター詳細画面**

- 上記情報 + レスポンスタイムグラフ（直近 24 時間）
- インシデント履歴（過去の down/up イベント一覧）
- 設定変更・削除ボタン

**モニター追加/編集モーダル**

- 各設定項目の入力フォーム

### 技術スタック

- Vanilla JS（フレームワークなし）
- Chart.js（レスポンスタイムグラフ）
- Auth0 SPA SDK

---

## AWS リソース一覧

| リソース | 名前 | 説明 |
|----------|------|------|
| Lambda | `hc-checker` | ヘルスチェック実行 |
| Lambda | `hc-api` | REST API（Function URL 付き） |
| EventBridge | `hc-checker-schedule` | 1 分毎のスケジュールルール |
| S3 | `hc-data-<account-id>` | JSON データ（非公開） |
| S3 | `hc-dashboard-<account-id>` | 静的ファイル（非公開） |
| CloudFront | - | ダッシュボード配信（OAC 経由） |
| SES | - | メール送信（送信者ドメイン要検証） |
| IAM Role | `hc-checker-role` | `hc-checker` Lambda 実行ロール |
| IAM Role | `hc-api-role` | `hc-api` Lambda 実行ロール |

---

## IAM 権限設計

### `hc-checker-role`

```json
{
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject"],
      "Resource": "arn:aws:s3:::hc-data-*/*"
    },
    {
      "Effect": "Allow",
      "Action": ["ses:SendEmail"],
      "Resource": "*"
    },
    {
      "Effect": "Allow",
      "Action": ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"],
      "Resource": "arn:aws:logs:*:*:*"
    }
  ]
}
```

### `hc-api-role`

```json
{
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject", "s3:ListBucket"],
      "Resource": [
        "arn:aws:s3:::hc-data-*",
        "arn:aws:s3:::hc-data-*/*"
      ]
    },
    {
      "Effect": "Allow",
      "Action": ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"],
      "Resource": "arn:aws:logs:*:*:*"
    }
  ]
}
```

---

## ディレクトリ構成

```
healthchecker/
├── README.md
├── CLAUDE.md
├── cdk/                        # AWS CDK インフラ定義
│   ├── bin/app.ts
│   ├── lib/healthchecker-stack.ts
│   ├── cdk.json
│   ├── package.json
│   └── tsconfig.json
├── lambda/
│   ├── checker/                # hc-checker Lambda
│   │   ├── index.ts
│   │   ├── http-check.ts
│   │   ├── tcp-check.ts
│   │   ├── s3-store.ts
│   │   ├── ses-notify.ts
│   │   ├── types.ts
│   │   └── package.json
│   └── api/                    # hc-api Lambda
│       ├── index.ts
│       ├── router.ts
│       ├── auth.ts             # Auth0 JWT 検証
│       ├── s3-store.ts
│       ├── types.ts
│       ├── handlers/
│       │   └── monitors.ts
│       └── package.json
└── dashboard/                  # S3 静的ファイル
    ├── index.html
    ├── app.js
    └── style.css
```

---

## デプロイ手順

### 前提条件

- AWS CLI 設定済み（`aws configure`）
- Node.js 26.x インストール済み
- Auth0 テナント作成済み
- SES でメール送信元ドメイン/アドレスの検証済み

### Auth0 設定

1. Auth0 管理コンソールで **Application** を作成（Type: Single Page Application）
2. **Allowed Callback URLs** に CloudFront ドメインを追加（デプロイ後に更新）
3. **Allowed Logout URLs** に CloudFront ドメインを追加（同上）
4. **API** を作成し `Identifier`（= Audience）を設定

### SSM Parameter Store への設定登録

デプロイ前に `/app/healthchecker` パラメータを作成する。Auth0 ドメインは既存の他アプリと共通のものを使用。

```bash
aws ssm put-parameter \
  --name "/app/healthchecker" \
  --type String \
  --value '{
    "auth0Domain": "your-tenant.us.auth0.com",
    "auth0ClientId": "<healthchecker用アプリのClient ID>",
    "auth0Audience": "<healthchecker用APIのIdentifier>",
    "sesFromEmail": "no-reply@yourdomain.com",
    "allowedEmails": ["your-email@example.com"]
  }'
```

`allowedEmails` にはダッシュボードへのアクセスを許可する Auth0 ユーザーのメールアドレスを列挙する。空配列の場合は全ユーザーを許可する。

> **注意**: Auth0 Access Token にはデフォルトで `email` クレームが含まれない。以下の Auth0 Action を **Login / Post Login** トリガーに追加すること。
>
> ```js
> exports.onExecutePostLogin = async (event, api) => {
>   api.accessToken.setCustomClaim('email', event.user.email);
> };
> ```

### CDK デプロイ

CDK はデプロイ時に `/app/healthchecker` を SSM から自動読み取りする。

```bash
npm install          # リポジトリルート: Lambda バンドル用の esbuild
(cd lambda/api && npm install)
cd cdk
npm install
npx cdk bootstrap   # 初回のみ
npx cdk deploy
```

デプロイ完了後、出力される `DashboardUrl` を Auth0 の Callback/Logout URL に追加する。

### 初期モニター登録

デプロイ後、ダッシュボードにログインして「+ モニター追加」からモニターを登録する。
または AWS CLI で直接 S3 に JSON を配置することも可能。

```bash
# 例: monitors/index.json の初期化
aws s3 cp monitors-init.json s3://hc-data-<account-id>/monitors/index.json \
  --content-type application/json
```

---

## 制約・注意事項

- **SES サンドボックス**: 本番利用前に SES 本番環境へのリクエストが必要。サンドボックス環境では検証済みメールアドレスにしか送信できない。
- **ICMP (ping)**: Lambda からは ICMP が使えないため ping チェックは非対応。HTTP / TCP のみ対応。
- **チェック間隔の最小値**: EventBridge の最小スケジュール間隔は 1 分。
- **S3 書き込み競合**: 月次ファイルはモニターごとに独立しているため、モニター間の競合は発生しない。同一モニターへの並列書き込みは発生しない設計（1回の Lambda 実行で1モニターにつき1回のみ書き込む）。
- **Auth0 設定**: Auth0 テナントのセットアップ、Allowed Callback URLs、API Audience の設定が別途必要。
- **Lambda Function URL の CORS**: ダッシュボードの CloudFront ドメインを `AllowOrigins` に設定する。
- **S3 ライフサイクルルール**: `results/` 配下のオブジェクトに 366 日後に自動削除するルールを設定する。

---

## コスト試算（目安）

2 モニター・5 分間隔チェックの場合:

| サービス | 月間使用量 | 無料枠 | 概算コスト |
|----------|-----------|--------|------------|
| Lambda 呼び出し（checker） | 約 8,640 回 | 100 万回/月 | 無料 |
| Lambda 呼び出し（api） | 少量 | 100 万回/月 | 無料 |
| EventBridge | 1 ルール | 無料 | 無料 |
| S3 PUT（結果書き込み） | 約 17,000 回 | 2,000 回/月 | ~$0.04 |
| S3 GET | 少量 | 20,000 回/月 | 無料 |
| S3 ストレージ | 数 MB | 5 GB | 無料 |
| CloudFront | 少量リクエスト | 1 TB / 1,000 万リクエスト/月 | 無料 |
| SES | 通知メールのみ（数通/月） | 62,000 通/月（Lambda 経由） | 無料 |
| **合計** | | | **~$0.04/月** |
