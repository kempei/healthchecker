export interface Monitor {
  monitor_id: string;
  name: string;
  type: 'http' | 'tcp';
  url?: string;
  host?: string;
  port?: number;
  interval_minutes: number;
  timeout_seconds: number;
  expected_status_codes: number[];
  keyword: string | null;
  notification_emails: string[];
  enabled: boolean;
  created_at: string;
  updated_at: string;
}

export interface MonitorIndexEntry {
  monitor_id: string;
  name: string;
  enabled: boolean;
}

export interface CheckResult {
  checked_at: string;
  status: 'up' | 'down';
  response_time_ms: number | null;
  status_code: number | null;
  error_message: string | null;
}

export interface MonitorStatus {
  monitor_id: string;
  name: string;
  current_status: 'up' | 'down';
  last_checked_at: string;
  last_status_change_at: string;
  uptime_24h: number;
  uptime_7d: number;
  uptime_30d: number;
  avg_response_time_ms_24h: number | null;
}

export interface ApiResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}
