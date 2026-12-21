import { connectionSettings } from '../assistant/model-session';
import type { SeatRef } from './council-types';

export const LOCAL_SEAT_MODEL = 'Qwen3 1.7B';
export interface SeatInfo {
  ref?: SeatRef;
  baseUrl?: string;
  hasKey?: boolean;
  expired?: boolean;
  editable: boolean;
  allowedUrls: string[] | null;
  localAvailable: boolean;
}
export type SeatInput =
  | {
      action: 'test' | 'apply';
      provider: 'compatible';
      baseUrl: string;
      model: string;
      apiKey?: string;
      reuseKey?: boolean;
    }
  | { action: 'test' | 'apply'; provider: 'local' }
  | { action: 'reset' };

const connections = new Map<string, string>();
const replacing = new Set<string>();
const validToken = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const validBinding = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
const isPool = (value: string) => /^P[1-8]$/.test(value);
function requireRole(slot: string) {
  if (!/^R[1-4]$/.test(slot)) throw Error('成员编号不正确。');
}
function storageKey(slot: string) {
  if (!isPool(slot)) requireRole(slot);
  return 'synapse.council.connection.v1.' + slot;
}
function tokenFor(slot: string) {
  const key = storageKey(slot);
  if (!connections.has(slot)) {
    try {
      const value = sessionStorage.getItem(key);
      connections.set(slot, validToken(value) ? value : '');
    } catch {
      connections.set(slot, '');
    }
  }
  return connections.get(slot)!;
}
function remember(slot: string, token: string) {
  connections.set(slot, token);
  try {
    if (token) sessionStorage.setItem(storageKey(slot), token);
    else sessionStorage.removeItem(storageKey(slot));
  } catch {
    /* Memory-only when tab storage is unavailable. */
  }
}
function headersFor(slot: string) {
  const token = tokenFor(slot);
  const headers: Record<string, string> = { [isPool(slot) ? 'x-synapse-pool' : 'x-synapse-seat']: slot };
  if (token) headers['x-synapse-session'] = token;
  return headers;
}

type ConnectionRef = SeatRef & { deployment?: string; profileId?: string };
function reference(
  slot: string,
  binding: unknown,
  provider: unknown,
  model: unknown,
  deployment?: unknown,
  profileId?: unknown,
): ConnectionRef {
  if (
    !validBinding(binding) ||
    typeof model !== 'string' ||
    !(
      (provider === 'local' && model === LOCAL_SEAT_MODEL) ||
      (provider === 'compatible' &&
        !model.includes('://') &&
        /^[A-Za-z0-9][A-Za-z0-9_./:+-]{0,199}$/.test(model))
    )
  )
    throw Error('无法核对成员模型，请重新连接。');
  if (isPool(slot)) {
    if (!validBinding(deployment) || (profileId !== undefined && !validBinding(profileId)))
      throw Error('无法核对部署标识，请重新连接。');
    return { slot, binding, provider, model, deployment, ...(profileId ? { profileId } : {}) };
  }
  return { slot, binding, provider, model };
}

function matchesScope(slot: string, data: { slot?: string; poolId?: string }) {
  return isPool(slot)
    ? data.poolId === slot && data.slot === undefined
    : data.slot === slot && data.poolId === undefined;
}

/** Only settings editors use this. The council receives the public reference,
 * never the endpoint, credentials or session capability. */
export async function readSeat(slot: string, signal: AbortSignal): Promise<SeatInfo> {
  requireRole(slot);
  return readConnection(slot, signal);
}
export async function readConnection(
  slot: string,
  signal: AbortSignal,
): Promise<Omit<SeatInfo, 'ref'> & { ref?: ConnectionRef }> {
  const headers = headersFor(slot);
  const data = await connectionSettings(signal, headers);
  signal.throwIfAborted();
  if (!matchesScope(slot, data) || typeof data.localAvailable !== 'boolean')
    throw Error('无法核对成员模型，请检查工作台服务版本。');
  const info: SeatInfo = {
    editable: data.editable === true,
    allowedUrls:
      data.allowedUrls === null
        ? null
        : Array.isArray(data.allowedUrls)
          ? data.allowedUrls.filter((x: unknown) => typeof x === 'string')
          : [],
    localAvailable: data.localAvailable,
    expired: !!data.expired,
  };
  if ((headers['x-synapse-session'] ?? '') !== tokenFor(slot)) throw Error('成员设置刚刚更新，请重新读取。');
  if (info.expired) {
    remember(slot, '');
    return info;
  }
  if (data.active) {
    if (!tokenFor(slot)) throw Error('成员会话不可用，请重新连接。');
    const { provider, model, baseUrl, binding, hasKey } = data.active;
    info.ref = reference(slot, binding, provider, model, data.active.deployment, data.active.profileId);
    if (provider === 'compatible' && typeof baseUrl === 'string') info.baseUrl = baseUrl;
    info.hasKey = hasKey === true;
  }
  return info;
}
export async function changeSeat(
  slot: string,
  input: SeatInput,
  signal: AbortSignal,
): Promise<{ elapsedMs: number; ref?: SeatRef }> {
  requireRole(slot);
  return changeConnection(slot, input, signal);
}
export async function changeConnection(
  slot: string,
  input: SeatInput,
  signal: AbortSignal,
): Promise<{ elapsedMs: number; ref?: ConnectionRef }> {
  const headers = headersFor(slot);
  if (replacing.has(slot)) throw Error('该成员正在更新连接。');
  replacing.add(slot);
  try {
    const data = await connectionSettings(signal, headers, input);
    signal.throwIfAborted();
    if (!matchesScope(slot, data) || !Number.isFinite(data.elapsedMs)) throw Error('无法核对成员设置。');
    if (input.action === 'apply') {
      if (!validToken(data.session)) throw Error('未能建立成员会话。');
      const ref = reference(
        slot,
        data.binding,
        input.provider,
        input.provider === 'local' ? LOCAL_SEAT_MODEL : input.model.trim(),
        data.deployment,
        data.profileId,
      );
      remember(slot, data.session);
      return { elapsedMs: data.elapsedMs, ref };
    }
    if (input.action === 'reset') remember(slot, '');
    return { elapsedMs: data.elapsedMs };
  } finally {
    replacing.delete(slot);
  }
}

/** A binding identifies the exact settings revision only. The gateway also
 * requires a separate secret capability scoped to the same member. */
export function seatHeaders(ref: SeatRef) {
  requireRole(ref.slot);
  if (ref.poolId !== undefined && !isPool(ref.poolId)) throw Error('模型池编号不正确。');
  const headers = headersFor(ref.poolId ?? ref.slot);
  headers['x-synapse-seat'] = ref.slot;
  reference(ref.slot, ref.binding, ref.provider, ref.model);
  if (!headers['x-synapse-session']) throw Error(ref.slot + ' 的连接已失效，请重新配置。');
  return { ...headers, 'x-synapse-binding': ref.binding, 'x-synapse-model': ref.model };
}
export function stillConnected(slot: string, token: string) {
  return !!token && tokenFor(slot) === token;
}
