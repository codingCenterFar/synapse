import { connectionSettings } from '../assistant/model-session';

/** An isolated, one-shot catalogue request. It never sends a stored
 * capability, reads the encrypted vault or switches the active model. */
export async function discoverPool(
  id: string,
  baseUrl: string,
  apiKey: string,
  signal: AbortSignal,
): Promise<string[]> {
  signal.throwIfAborted();
  if (!/^P[1-8]$/.test(id)) throw Error('模型池编号不正确。');
  const data = await connectionSettings(
    signal,
    { 'x-synapse-pool': id },
    {
      action: 'discover',
      provider: 'compatible',
      baseUrl: baseUrl.trim(),
      apiKey,
    },
  );
  signal.throwIfAborted();
  const models: unknown = data.models;
  if (
    data.poolId !== id ||
    data.slot !== undefined ||
    data.session !== undefined ||
    !Array.isArray(models) ||
    models.length > 128 ||
    !models.every(
      (model: unknown) =>
        typeof model === 'string' &&
        /^[A-Za-z0-9][A-Za-z0-9_./:+-]{0,199}$/.test(model) &&
        !model.includes('://') &&
        model !== apiKey &&
        (!apiKey || apiKey.length < 5 || !model.toLowerCase().includes(apiKey.toLowerCase())),
    )
  )
    throw Error('未能核对服务返回的模型列表，请手动填写模型名称。');
  return [...new Set(models)];
}
