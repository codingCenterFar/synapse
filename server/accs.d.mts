import type { Plugin } from 'vite';
type AccsEnv = Readonly<Record<string,string|undefined>>;
export function accsConfigured(env?: AccsEnv): boolean;
export default function accs(options?: {env?:AccsEnv;fetchImpl?:typeof fetch}): Plugin;
