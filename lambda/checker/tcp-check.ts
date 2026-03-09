import * as net from 'net';
import { CheckResult } from './types';

export function tcpCheck(
  host: string,
  port: number,
  timeoutSeconds: number,
): Promise<CheckResult> {
  const checkedAt = new Date().toISOString();
  const start = Date.now();

  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;

    const done = (result: CheckResult) => {
      if (!settled) {
        settled = true;
        socket.destroy();
        resolve(result);
      }
    };

    socket.setTimeout(timeoutSeconds * 1000);

    socket.connect(port, host, () => {
      done({
        checked_at: checkedAt,
        status: 'up',
        response_time_ms: Date.now() - start,
        status_code: null,
        error_message: null,
      });
    });

    socket.on('timeout', () => {
      done({
        checked_at: checkedAt,
        status: 'down',
        response_time_ms: null,
        status_code: null,
        error_message: 'Connection timeout',
      });
    });

    socket.on('error', (err) => {
      done({
        checked_at: checkedAt,
        status: 'down',
        response_time_ms: Date.now() - start,
        status_code: null,
        error_message: err.message,
      });
    });
  });
}
