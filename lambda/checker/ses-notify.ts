import { SESClient, SendEmailCommand } from '@aws-sdk/client-ses';
import { Monitor, CheckResult, MonitorStatus } from './types';

const ses = new SESClient({});
const FROM_EMAIL = process.env.SES_FROM_EMAIL!;
const DASHBOARD_URL = process.env.DASHBOARD_URL!;

export async function sendDownAlert(monitor: Monitor, result: CheckResult): Promise<void> {
  const target = monitor.type === 'http' ? monitor.url! : `${monitor.host}:${monitor.port}`;
  const body = [
    `${monitor.name} でエラーが検出されました。`,
    '',
    `URL:        ${target}`,
    `ステータス: DOWN`,
    `発生日時:   ${formatDate(result.checked_at)}`,
    `エラー内容: ${result.error_message ?? '不明'}`,
    '',
    `ダッシュボード: ${DASHBOARD_URL}`,
  ].join('\n');

  await sendEmail(
    monitor.notification_emails,
    `[ALERT] ${monitor.name} がダウンしました`,
    body,
  );
}

export async function sendRecoveryAlert(
  monitor: Monitor,
  result: CheckResult,
  prevStatus: MonitorStatus,
): Promise<void> {
  const target = monitor.type === 'http' ? monitor.url! : `${monitor.host}:${monitor.port}`;
  const downDuration = calcDownDuration(prevStatus.last_status_change_at, result.checked_at);
  const body = [
    `${monitor.name} が復旧しました。`,
    '',
    `URL:        ${target}`,
    `ステータス: UP`,
    `復旧日時:   ${formatDate(result.checked_at)}`,
    `ダウン時間: ${downDuration}`,
    '',
    `ダッシュボード: ${DASHBOARD_URL}`,
  ].join('\n');

  await sendEmail(
    monitor.notification_emails,
    `[RESOLVED] ${monitor.name} が復旧しました`,
    body,
  );
}

async function sendEmail(to: string[], subject: string, body: string): Promise<void> {
  if (to.length === 0) return;
  await ses.send(new SendEmailCommand({
    Source: FROM_EMAIL,
    Destination: { ToAddresses: to },
    Message: {
      Subject: { Data: subject, Charset: 'UTF-8' },
      Body: { Text: { Data: body, Charset: 'UTF-8' } },
    },
  }));
}

function formatDate(iso: string): string {
  return iso.replace('T', ' ').replace(/\.\d+Z$/, ' UTC').replace('Z', ' UTC');
}

function calcDownDuration(from: string, to: string): string {
  const diffMs = new Date(to).getTime() - new Date(from).getTime();
  const minutes = Math.round(diffMs / 60000);
  if (minutes < 60) return `${minutes} 分`;
  const hours = Math.floor(minutes / 60);
  const remaining = minutes % 60;
  return remaining > 0 ? `${hours} 時間 ${remaining} 分` : `${hours} 時間`;
}
