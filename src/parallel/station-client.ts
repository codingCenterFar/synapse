import type { StationInfo } from './station-types';
export class StationFailure extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
export async function station<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch('/__synapse/station/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'X-Synapse-Station': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(body ? 80000 : 15000),
  });
  if (!response.headers.get('content-type')?.includes('application/json'))
    throw new StationFailure('工作台未提供值守服务。', response.status);
  const value = await response.json();
  if (!response.ok) throw new StationFailure(value.error || '操作未完成，请重试。', response.status);
  return value;
}
export function stationInfo() {
  return import.meta.env.DEV
    ? Promise.resolve<StationInfo>({ enabled: false })
    : station<StationInfo>('health');
}
