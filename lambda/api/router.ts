import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { ApiResponse } from './types';
import {
  listMonitors,
  createMonitor,
  getMonitorDetail,
  updateMonitor,
  removeMonitor,
  getHistory,
} from './handlers/monitors';

export async function route(event: APIGatewayProxyEventV2): Promise<ApiResponse> {
  const method = event.requestContext.http.method;
  const segments = event.rawPath.split('/').filter(Boolean);

  // GET /monitors
  if (method === 'GET' && segments.length === 1 && segments[0] === 'monitors') {
    return listMonitors();
  }
  // POST /monitors
  if (method === 'POST' && segments.length === 1 && segments[0] === 'monitors') {
    return createMonitor(event.body ?? '{}');
  }
  // GET /monitors/{id}
  if (method === 'GET' && segments.length === 2 && segments[0] === 'monitors') {
    return getMonitorDetail(segments[1]);
  }
  // PUT /monitors/{id}
  if (method === 'PUT' && segments.length === 2 && segments[0] === 'monitors') {
    return updateMonitor(segments[1], event.body ?? '{}');
  }
  // DELETE /monitors/{id}
  if (method === 'DELETE' && segments.length === 2 && segments[0] === 'monitors') {
    return removeMonitor(segments[1]);
  }
  // GET /monitors/{id}/history
  if (
    method === 'GET' &&
    segments.length === 3 &&
    segments[0] === 'monitors' &&
    segments[2] === 'history'
  ) {
    return getHistory(segments[1], (event.queryStringParameters as Record<string, string>) ?? {});
  }

  return {
    statusCode: 404,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ error: 'Not found' }),
  };
}
