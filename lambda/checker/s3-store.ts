import { S3Client, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { Monitor, MonitorIndexEntry, CheckResult, MonitorStatus } from './types';

const s3 = new S3Client({});
const BUCKET = process.env.DATA_BUCKET_NAME!;

async function getJson<T>(key: string): Promise<T | null> {
  try {
    const res = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }));
    const body = await res.Body!.transformToString();
    return JSON.parse(body) as T;
  } catch (err: any) {
    if (err.name === 'NoSuchKey') return null;
    throw err;
  }
}

async function putJson(key: string, data: unknown): Promise<void> {
  await s3.send(new PutObjectCommand({
    Bucket: BUCKET,
    Key: key,
    Body: JSON.stringify(data),
    ContentType: 'application/json',
  }));
}

export async function getMonitorIndex(): Promise<MonitorIndexEntry[]> {
  return (await getJson<MonitorIndexEntry[]>('monitors/index.json')) ?? [];
}

export async function getMonitor(monitorId: string): Promise<Monitor | null> {
  return getJson<Monitor>(`monitors/${monitorId}.json`);
}

export async function getMonitorStatus(monitorId: string): Promise<MonitorStatus | null> {
  return getJson<MonitorStatus>(`status/${monitorId}.json`);
}

export async function putMonitorStatus(status: MonitorStatus): Promise<void> {
  await putJson(`status/${status.monitor_id}.json`, status);
}

export async function appendCheckResult(monitorId: string, result: CheckResult): Promise<void> {
  const now = new Date();
  const key = `results/${monitorId}/${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}.json`;
  const existing = (await getJson<CheckResult[]>(key)) ?? [];
  existing.push(result);
  await putJson(key, existing);
}

export async function getRecentResults(monitorId: string, daysBack: number): Promise<CheckResult[]> {
  const now = new Date();
  const monthKeys = new Set<string>();

  for (let d = 0; d <= daysBack; d++) {
    const date = new Date(now.getTime() - d * 24 * 60 * 60 * 1000);
    monthKeys.add(`${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`);
  }

  const allResults: CheckResult[] = [];
  for (const month of monthKeys) {
    const data = await getJson<CheckResult[]>(`results/${monitorId}/${month}.json`);
    if (data) allResults.push(...data);
  }

  const cutoff = new Date(now.getTime() - daysBack * 24 * 60 * 60 * 1000).toISOString();
  return allResults
    .filter(r => r.checked_at >= cutoff)
    .sort((a, b) => a.checked_at.localeCompare(b.checked_at));
}

export function calcUptime(results: CheckResult[], hoursBack: number): number {
  const cutoff = new Date(Date.now() - hoursBack * 60 * 60 * 1000).toISOString();
  const filtered = results.filter(r => r.checked_at >= cutoff);
  if (filtered.length === 0) return 100;
  const upCount = filtered.filter(r => r.status === 'up').length;
  return Math.round((upCount / filtered.length) * 1000) / 10;
}

export function calcAvgResponseTime(results: CheckResult[], hoursBack: number): number | null {
  const cutoff = new Date(Date.now() - hoursBack * 60 * 60 * 1000).toISOString();
  const filtered = results.filter(r => r.checked_at >= cutoff && r.response_time_ms !== null);
  if (filtered.length === 0) return null;
  const sum = filtered.reduce((acc, r) => acc + r.response_time_ms!, 0);
  return Math.round(sum / filtered.length);
}
