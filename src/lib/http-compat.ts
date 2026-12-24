// Browser compatibility helpers for non-HTTPS deployments (e.g. http://<public-ip>)
// where browsers disable Secure Context APIs like crypto.randomUUID and navigator.clipboard.

export function generateUuidV4(getRandomValues: (array: Uint8Array) => Uint8Array): `${string}-${string}-${string}-${string}-${string}` {
  const bytes = getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}` as `${string}-${string}-${string}-${string}-${string}`;
}

export function installRandomUuidPolyfill(target: typeof globalThis = globalThis): boolean {
  const cryptoObj = target.crypto;
  if (!cryptoObj || typeof cryptoObj.randomUUID === 'function') return false;
  if (typeof cryptoObj.getRandomValues !== 'function') return false;
  const fn = () => generateUuidV4((buf) => cryptoObj.getRandomValues(buf));
  try {
    Object.defineProperty(cryptoObj, 'randomUUID', {
      value: fn,
      configurable: true,
      writable: true,
    });
    return true;
  } catch {
    try {
      (cryptoObj as Crypto & { randomUUID: typeof fn }).randomUUID = fn;
      return true;
    } catch {
      return false;
    }
  }
}

export async function copyText(text: string): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fall through to legacy selection copy for non-HTTPS or restricted contexts.
    }
  }
  if (typeof document === 'undefined' || !document.body) {
    throw new Error('剪贴板不可用');
  }
  const active = document.activeElement as { isConnected?: boolean; focus?: (opts?: FocusOptions) => void } | null;
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.top = '-9999px';
  area.style.left = '-9999px';
  area.style.opacity = '0';
  document.body.appendChild(area);
  try {
    area.focus();
    area.select();
    area.setSelectionRange(0, text.length);
    if (!document.execCommand('copy')) {
      throw new Error('无法写入剪贴板');
    }
  } finally {
    document.body.removeChild(area);
    if (active?.isConnected && typeof active.focus === 'function') active.focus({ preventScroll: true });
  }
}

installRandomUuidPolyfill();
