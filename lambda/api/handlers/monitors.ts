import { randomUUID } from 'crypto';
import { Monitor, ApiResponse } from '../types';
import {
  getMonitorIndex,
  putMonitorIndex,
  getMonitor,
  putMonitor,
  deleteMonitorFile,
  getMonitorStatus,
  getMonthlyResults,
} from '../s3-store';

const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN!;

function corsHeaders(): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
  };
}

function ok(body: unknown): ApiResponse {
  return { statusCode: 200, headers: corsHeaders(), body: JSON.stringify(body) };
}

function created(body: unknown): ApiResponse {
  return { statusCode: 201, headers: corsHeaders(), body: JSON.stringify(body) };
}

function notFound(message: string): ApiResponse {
  return { statusCode: 404, headers: corsHeaders(), body: JSON.stringify({ error: message }) };
}

function badRequest(message: string): ApiResponse {
  return { statusCode: 400, headers: corsHeaders(), body: JSON.stringify({ error: message }) };
}

function validateMonitor(input: Partial<Monitor>): string | null {
  if (!input.name?.trim()) return 'name is required';
  if (!input.type || !['http', 'tcp'].includes(input.type)) return 'type must be "http" or "tcp"';
  if (input.type === 'http' && !input.url) return 'url is required for http type';
  if (input.type === 'tcp' && (!input.host || !input.port)) {
    return 'host and port are required for tcp type';
  }
  return null;
}

export async function listMonitors(): Promise<ApiResponse> {
  const index = await getMonitorIndex();

  const items = await Promise.all(
    index.map(async (entry) => {
      const [monitor, status] = await Promise.all([
        getMonitor(entry.monitor_id),
        getMonitorStatus(entry.monitor_id),
      ]);
      return { ...monitor, status };
    }),
  );

  return ok(items);
}

export async function createMonitor(body: string): Promise<ApiResponse> {
  let input: Partial<Monitor>;
  try {
    input = JSON.parse(body);
  } catch {
    return badRequest('Invalid JSON');
  }

  const err = validateMonitor(input);
  if (err) return badRequest(err);

  const now = new Date().toISOString();
  const monitor: Monitor = {
    monitor_id: randomUUID(),
    name: input.name!.trim(),
    type: input.type!,
    url: input.url,
    host: input.host,
    port: input.port,
    interval_minutes: input.interval_minutes ?? 5,
    timeout_seconds: input.timeout_seconds ?? 30,
    expected_status_codes: input.expected_status_codes ?? [200],
    keyword: input.keyword ?? null,
    notification_emails: input.notification_emails ?? [],
    enabled: input.enabled ?? true,
    created_at: now,
    updated_at: now,
  };

  await putMonitor(monitor);

  const index = await getMonitorIndex();
  index.push({ monitor_id: monitor.monitor_id, name: monitor.name, enabled: monitor.enabled });
  await putMonitorIndex(index);

  return created(monitor);
}

export async function getMonitorDetail(monitorId: string): Promise<ApiResponse> {
  const [monitor, status] = await Promise.all([
    getMonitor(monitorId),
    getMonitorStatus(monitorId),
  ]);
  if (!monitor) return notFound('Monitor not found');
  return ok({ ...monitor, status });
}

export async function updateMonitor(monitorId: string, body: string): Promise<ApiResponse> {
  const existing = await getMonitor(monitorId);
  if (!existing) return notFound('Monitor not found');

  let input: Partial<Monitor>;
  try {
    input = JSON.parse(body);
  } catch {
    return badRequest('Invalid JSON');
  }

  const updated: Monitor = {
    ...existing,
    ...input,
    monitor_id: monitorId,
    created_at: existing.created_at,
    updated_at: new Date().toISOString(),
  };

  await putMonitor(updated);

  if (input.name !== undefined || input.enabled !== undefined) {
    const index = await getMonitorIndex();
    const idx = index.findIndex(m => m.monitor_id === monitorId);
    if (idx !== -1) {
      index[idx] = { monitor_id: monitorId, name: updated.name, enabled: updated.enabled };
      await putMonitorIndex(index);
    }
  }

  return ok(updated);
}

export async function removeMonitor(monitorId: string): Promise<ApiResponse> {
  const existing = await getMonitor(monitorId);
  if (!existing) return notFound('Monitor not found');

  await deleteMonitorFile(monitorId);

  const index = await getMonitorIndex();
  await putMonitorIndex(index.filter(m => m.monitor_id !== monitorId));

  return ok({ deleted: true });
}

export async function getHistory(
  monitorId: string,
  query: Record<string, string>,
): Promise<ApiResponse> {
  const monitor = await getMonitor(monitorId);
  if (!monitor) return notFound('Monitor not found');

  const now = new Date();
  const year = parseInt(query.year ?? String(now.getUTCFullYear()), 10);
  const month = parseInt(query.month ?? String(now.getUTCMonth() + 1), 10);

  if (isNaN(year) || isNaN(month) || month < 1 || month > 12) {
    return badRequest('Invalid year or month');
  }

  const results = await getMonthlyResults(monitorId, year, month);
  return ok({ monitor_id: monitorId, year, month, results });
}
