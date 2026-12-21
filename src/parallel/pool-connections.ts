import { changeConnection, readConnection, type SeatInfo, type SeatInput } from './seat-connections';
import type { PoolRef } from './pool-types';

export type { PoolRef } from './pool-types';
export type PoolInfo = Omit<SeatInfo, 'ref'> & { ref?: PoolRef; saved: boolean };

const prefix = 'synapse.council.vault.v1.';
const ids = Array.from({ length: 8 }, (_, i) => 'P' + (i + 1));
function storageKey(id: string) {
  if (!ids.includes(id)) throw Error('模型池编号不正确。');
  return prefix + id;
}
export function canSavePool(): boolean {
  try {
    return !!globalThis.crypto?.subtle && typeof localStorage?.getItem === 'function';
  } catch {
    return false;
  }
}
function ciphertext(id: string) {
  const key = storageKey(id);
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function poolRef(ref: {
  slot: string;
  model: string;
  binding: string;
  provider: PoolRef['provider'];
  deployment?: string;
  profileId?: string;
}): PoolRef {
  if (!ref.deployment) throw Error('部署标识缺失，请重新连接。');
  return {
    id: ref.slot,
    model: ref.model,
    binding: ref.binding,
    provider: ref.provider,
    deployment: ref.deployment,
    ...(ref.profileId ? { profileId: ref.profileId } : {}),
  };
}
export async function readPool(id: string, signal: AbortSignal): Promise<PoolInfo> {
  storageKey(id);
  const { ref, ...info } = await readConnection(id, signal);
  return { ...info, saved: !!ciphertext(id), ...(ref ? { ref: poolRef(ref) } : {}) };
}

// Every entry is independently authenticated against its P-number. Deleting
// one connection requires no passphrase and cannot damage the other records.
// Never cache the passphrase, decrypted settings or key across operations.
const encoder = new TextEncoder();
function encode(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes));
}
function decode(raw: string) {
  return Uint8Array.from(atob(raw), (c) => c.charCodeAt(0));
}
type Sealed = { salt: string; iv: string; payload: string };
function records() {
  const entries = new Map<string, Sealed>();
  for (const id of ids) {
    const raw = ciphertext(id);
    if (!raw) continue;
    try {
      if (raw.length > 32768) throw Error();
      const { salt, iv, payload } = JSON.parse(raw);
      if (
        typeof salt !== 'string' ||
        typeof iv !== 'string' ||
        typeof payload !== 'string' ||
        decode(salt).length !== 16 ||
        decode(iv).length !== 12 ||
        decode(payload).length < 16
      )
        throw Error();
      entries.set(id, { salt, iv, payload });
    } catch {
      throw Error(id + ' 的密文无法读取，请清除该条目后重新配置。');
    }
  }
  return entries;
}
async function openVault(passphrase: string, signal: AbortSignal) {
  signal.throwIfAborted();
  if (!canSavePool()) throw Error('本地加密不可用，请使用本机或 HTTPS 并允许浏览器存储。');
  if (passphrase.trim().length < 8 || passphrase.length > 256)
    throw Error('保险箱口令应为 8 到 256 个字符。');
  const entries = records();
  const salt = entries.values().next().value?.salt ?? encode(crypto.getRandomValues(new Uint8Array(16)));
  const material = await crypto.subtle.importKey('raw', encoder.encode(passphrase), 'PBKDF2', false, [
    'deriveKey',
  ]);
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: decode(salt), iterations: 600000 },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
  const connections = new Map<string, SeatInput>();
  // Authenticate all records before sending any credential to the gateway.
  for (const [id, entry] of entries) {
    signal.throwIfAborted();
    try {
      if (entry.salt !== salt) throw Error();
      const clear = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: decode(entry.iv), additionalData: encoder.encode(storageKey(id)) },
        key,
        decode(entry.payload),
      );
      const input = JSON.parse(new TextDecoder().decode(clear));
      if (input.action !== 'apply' || !['local', 'compatible'].includes(input.provider) || input.reuseKey)
        throw Error();
      connections.set(id, input);
    } catch {
      throw Error('保险箱口令不正确或密文已损坏。');
    }
  }
  return { key, salt, connections };
}
async function seal(id: string, input: SeatInput, passphrase: string, signal: AbortSignal) {
  if (input.action !== 'apply') throw Error('请先确认要保存的连接。');
  if (input.provider === 'compatible' && input.reuseKey) throw Error('加密保存时需重新输入 API Key。');
  const { key, salt } = await openVault(passphrase, signal);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(storageKey(id)) },
    key,
    encoder.encode(JSON.stringify(input)),
  );
  return JSON.stringify({ salt, iv: encode(iv), payload: encode(new Uint8Array(encrypted)) });
}

// Serialize vault updates across tabs where Web Locks are available. A stale
// unlock must never rotate an already active pool connection.
let updating = false;
async function exclusive<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  signal.throwIfAborted();
  if (globalThis.navigator?.locks) return navigator.locks.request(prefix, { signal }, work);
  if (updating) throw Error('模型池正在更新，请稍后重试。');
  updating = true;
  try {
    return await work();
  } finally {
    updating = false;
  }
}
export async function changePool(
  id: string,
  input: SeatInput,
  signal: AbortSignal,
  passphrase?: string,
): Promise<{ elapsedMs: number; ref?: PoolRef }> {
  const key = storageKey(id);
  return exclusive(signal, async () => {
    const sealed =
      input.action === 'apply' && passphrase !== undefined ? await seal(id, input, passphrase, signal) : null;
    signal.throwIfAborted();
    const { ref, elapsedMs } = await changeConnection(id, input, signal);
    if (input.action !== 'test') {
      try {
        if (sealed) localStorage.setItem(key, sealed);
        else if (ciphertext(id)) localStorage.removeItem(key);
      } catch {
        throw Error('会话已更新，保险箱写入失败。请检查存储权限与剩余空间。');
      }
    }
    return { elapsedMs, ...(ref ? { ref: poolRef(ref) } : {}) };
  });
}

export async function unlockPool(
  passphrase: string,
  signal: AbortSignal,
): Promise<{ unlocked: string[]; failed: string[] }> {
  return exclusive(signal, async () => {
    const { connections } = await openVault(passphrase, signal);
    if (!connections.size) throw Error('未找到已加密保存的模型。');
    const unlocked: string[] = [],
      failed: string[] = [];
    const items = [...connections];
    // The service has four probe slots. Leave one available for settings.
    for (let i = 0; i < items.length; i += 3) {
      await Promise.all(
        items.slice(i, i + 3).map(async ([id, input]) => {
          signal.throwIfAborted();
          try {
            const info = await readPool(id, signal);
            if (info.ref) return;
            await changeConnection(id, input, signal);
            unlocked.push(id);
          } catch {
            signal.throwIfAborted();
            failed.push(id);
          }
        }),
      );
    }
    return { unlocked: unlocked.sort(), failed: failed.sort() };
  });
}
