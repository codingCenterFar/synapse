import { AsyncLocalStorage } from 'node:async_hooks';
type Bound = { request: (path: string, init: RequestInit) => Promise<Response>; intranet: boolean };
export const services = new AsyncLocalStorage<Bound>();
export function canUseService() {
  return !!services.getStore();
}
export function offline() {
  return true;
}
export const intranetRouteEndpoint = '/__synapse/route-provider';
export function intranetRouteEnabled() {
  return !!services.getStore()?.intranet;
}
export function externalRetro() {
  return intranetRouteEnabled() ? intranetRouteEndpoint : undefined;
}
export function serviceFetch(path: string, init: RequestInit) {
  if (!['/__synapse/retro', '/__synapse/evidence', intranetRouteEndpoint].includes(path))
    throw Error('未知推理服务。');
  const bound = services.getStore();
  if (!bound) throw Error('服务上下文已关闭。');
  return bound.request(path, init);
}
