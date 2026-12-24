import { describe, expect, it, vi } from 'vitest';
import { copyText, generateUuidV4, installRandomUuidPolyfill } from './http-compat';

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('HTTP non-secure context browser compatibility', () => {
  it('generates RFC 4122 v4 UUIDs from random bytes', () => {
    const id1 = generateUuidV4((arr) => {
      arr.fill(0xff);
      return arr;
    });
    expect(id1).toMatch(UUID_V4_RE);
    expect(id1).toBe('ffffffff-ffff-4fff-bfff-ffffffffffff');

    const id2 = generateUuidV4((arr) => {
      arr.fill(0x00);
      return arr;
    });
    expect(id2).toMatch(UUID_V4_RE);
    expect(id2).toBe('00000000-0000-4000-8000-000000000000');
  });

  it('installs crypto.randomUUID only when missing and preserves existing implementation', () => {
    const native = vi.fn(() => 'native-uuid' as `${string}-${string}-${string}-${string}-${string}`);
    const alreadyPresent = { crypto: { randomUUID: native, getRandomValues: (a: Uint8Array) => a } };
    expect(installRandomUuidPolyfill(alreadyPresent as unknown as typeof globalThis)).toBe(false);
    expect(alreadyPresent.crypto.randomUUID()).toBe('native-uuid');

    const missing: { crypto: { randomUUID?: () => string; getRandomValues: (a: Uint8Array) => Uint8Array } } = {
      crypto: {
        getRandomValues: (arr) => {
          for (let i = 0; i < arr.length; i++) arr[i] = (i * 17 + 5) & 0xff;
          return arr;
        },
      },
    };
    expect(installRandomUuidPolyfill(missing as unknown as typeof globalThis)).toBe(true);
    expect(typeof missing.crypto.randomUUID).toBe('function');
    expect(missing.crypto.randomUUID!()).toMatch(UUID_V4_RE);
  });

  it('falls back to document.execCommand copy when navigator.clipboard is absent or throws', async () => {
    const prevNav = globalThis.navigator;
    const prevDoc = globalThis.document;
    const appended: unknown[] = [];
    const removed: unknown[] = [];
    const execCommand = vi.fn(() => true);
    const fakeArea = {
      value: '',
      style: {} as Record<string, string>,
      setAttribute: vi.fn(),
      focus: vi.fn(),
      select: vi.fn(),
      setSelectionRange: vi.fn(),
    };
    Object.defineProperty(globalThis, 'navigator', {
      value: {},
      configurable: true,
    });
    Object.defineProperty(globalThis, 'document', {
      value: {
        activeElement: null,
        body: {
          appendChild: (el: unknown) => appended.push(el),
          removeChild: (el: unknown) => removed.push(el),
        },
        createElement: () => fakeArea,
        execCommand,
      },
      configurable: true,
    });
    try {
      await copyText('CC(=O)Oc1ccccc1C(=O)O');
      expect(fakeArea.value).toBe('CC(=O)Oc1ccccc1C(=O)O');
      expect(execCommand).toHaveBeenCalledWith('copy');
      expect(appended).toHaveLength(1);
      expect(removed).toHaveLength(1);
    } finally {
      Object.defineProperty(globalThis, 'navigator', { value: prevNav, configurable: true });
      Object.defineProperty(globalThis, 'document', { value: prevDoc, configurable: true });
    }
  });
});
