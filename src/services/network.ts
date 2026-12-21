// The offline server sets this marker on its own HTML. A packaged intranet
// build also clears any remote endpoint inherited from a developer's .env.
export function offline() {
  return typeof document !== 'undefined' && document.documentElement.dataset.synapseNetwork === 'offline';
}
export function canUseService() {
  return (
    typeof location !== 'undefined' &&
    (['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) || (offline() && location.protocol === 'https:'))
  );
}
// Only the server can opt this build into its fixed, same-origin route adapter.
// Neither the upstream URL nor its credentials belong in the HTML or Vite env.
export const intranetRouteEndpoint = '/__synapse/route-provider';
export function intranetRouteEnabled(): boolean {
  return typeof document !== 'undefined' && document.documentElement.dataset.synapseRouteProvider === 'configured';
}

export function externalRetro(): string | undefined {
  if (intranetRouteEnabled()) return intranetRouteEndpoint;
  // Preserve existing public developer integrations outside packaged builds.
  return offline() ? undefined : import.meta.env.VITE_RETRO_API_URL?.trim();
}

// The offline scheduler builds this same client with its private local adapter.
export const serviceFetch:typeof fetch=(input,init)=>fetch(input,init);
