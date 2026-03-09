# CLAUDE.md

このプロジェクトの実装を始める前に、必ず `README.md` を読んでください。

## プロジェクト概要

AWS 上で動作する自己ホスト型ヘルスチェックシステム。仕様の詳細はすべて `README.md` に記載されています。

## 必読ドキュメント

- **`README.md`**: アーキテクチャ、データ仕様、API 仕様、IAM 権限、ディレクトリ構成、コスト試算を含む完全な仕様書。実装前に必ず全体を読むこと。

## 技術スタック

- **IaC**: AWS CDK (TypeScript)
- **Lambda ランタイム**: Node.js 22.x
- **ダッシュボード**: Vanilla JS + Chart.js + Auth0 SPA SDK
- **データストア**: S3 JSON ファイル（DynamoDB 不使用）
- **API**: Lambda Function URL（API Gateway 不使用）

## 重要な設計判断

- API Gateway は使わず **Lambda Function URL** を使用する
- データは DynamoDB ではなく **S3 の JSON ファイル** に保存する
- チェック結果は `results/{monitor_id}/{YYYY-MM}.json` に月次集約する
- 稼働率・平均レスポンスタイムは `status/{monitor_id}.json` に計算済み値を保持する
- HTTP チェックの正常判定は `expected_status_codes`（配列）のいずれかと一致するか
- Auth0 JWT 検証は Lambda 内で直接行う（JWKS エンドポイントを使用）
