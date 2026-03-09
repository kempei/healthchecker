import { Monitor } from './types';
import { httpCheck } from './http-check';
import { tcpCheck } from './tcp-check';
import {
  getMonitorIndex,
  getMonitor,
  getMonitorStatus,
  putMonitorStatus,
  appendCheckResult,
  getRecentResults,
  calcUptime,
  calcAvgResponseTime,
} from './s3-store';
import { sendDownAlert, sendRecoveryAlert } from './ses-notify';

export const handler = async (): Promise<void> => {
  const now = new Date();
  const minuteOfDay = now.getUTCHours() * 60 + now.getUTCMinutes();

  const index = await getMonitorIndex();
  const enabled = index.filter(m => m.enabled);

  const monitors = (
    await Promise.all(enabled.map(entry => getMonitor(entry.monitor_id)))
  ).filter((m): m is Monitor => m !== null);

  const due = monitors.filter(m => minuteOfDay % m.interval_minutes === 0);
  if (due.length === 0) return;

  // Run sequentially to avoid concurrent writes to the same monthly result file
  for (const monitor of due) {
    await checkMonitor(monitor);
  }
};

async function checkMonitor(monitor: Monitor): Promise<void> {
  try {
    const result =
      monitor.type === 'http'
        ? await httpCheck(
            monitor.url!,
            monitor.expected_status_codes,
            monitor.timeout_seconds,
            monitor.keyword,
          )
        : await tcpCheck(monitor.host!, monitor.port!, monitor.timeout_seconds);

    await appendCheckResult(monitor.monitor_id, result);

    const prevStatus = await getMonitorStatus(monitor.monitor_id);
    const prevStatusValue = prevStatus?.current_status ?? 'up';

    const recentResults = await getRecentResults(monitor.monitor_id, 30);

    await putMonitorStatus({
      monitor_id: monitor.monitor_id,
      name: monitor.name,
      current_status: result.status,
      last_checked_at: result.checked_at,
      last_status_change_at:
        result.status !== prevStatusValue
          ? result.checked_at
          : (prevStatus?.last_status_change_at ?? result.checked_at),
      uptime_24h: calcUptime(recentResults, 24),
      uptime_7d: calcUptime(recentResults, 7 * 24),
      uptime_30d: calcUptime(recentResults, 30 * 24),
      avg_response_time_ms_24h: calcAvgResponseTime(recentResults, 24),
    });

    if (prevStatusValue === 'up' && result.status === 'down') {
      await sendDownAlert(monitor, result);
    } else if (prevStatusValue === 'down' && result.status === 'up' && prevStatus) {
      await sendRecoveryAlert(monitor, result, prevStatus);
    }
  } catch (err) {
    console.error(`Error checking monitor ${monitor.monitor_id} (${monitor.name}):`, err);
  }
}
