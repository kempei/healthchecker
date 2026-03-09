import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import { Monitor, MonitorIndexEntry, MonitorStatus, CheckResult } from './types';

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

export async function putMonitorIndex(index: MonitorIndexEntry[]): Promise<void> {
  await putJson('monitors/index.json', index);
}

export async function getMonitor(monitorId: string): Promise<Monitor | null> {
  return getJson<Monitor>(`monitors/${monitorId}.json`);
}

export async function putMonitor(monitor: Monitor): Promise<void> {
  await putJson(`monitors/${monitor.monitor_id}.json`, monitor);
}

export async function deleteMonitorFile(monitorId: string): Promise<void> {
  await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: `monitors/${monitorId}.json` }));
}

export async function getMonitorStatus(monitorId: string): Promise<MonitorStatus | null> {
  return getJson<MonitorStatus>(`status/${monitorId}.json`);
}

export async function getMonthlyResults(
  monitorId: string,
  year: number,
  month: number,
): Promise<CheckResult[]> {
  const key = `results/${monitorId}/${year}-${String(month).padStart(2, '0')}.json`;
  return (await getJson<CheckResult[]>(key)) ?? [];
}
