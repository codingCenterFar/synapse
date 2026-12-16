import type { Plugin } from 'vite';
import type { InferenceResult } from '../src/types';
type RouteEnv = Readonly<Record<string, string | undefined>>;
export default function routeProvider(options?: { env?: RouteEnv; fetchImpl?: typeof fetch }): Plugin;
export function markRouteProvider(html: string, env?: RouteEnv): string;
export function routeProviderConfigured(env?: RouteEnv): boolean;
export function normalizeRouteResponse(payload: unknown): Omit<InferenceResult, 'input'>;
