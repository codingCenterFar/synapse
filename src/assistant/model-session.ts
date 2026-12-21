import { canUseService } from '../services/network';

export type RemoteModel = 'compatible' | 'deepseek-cloud';
export interface ModelSettingsInfo {
  editable: boolean;
  cloudAllowed: boolean;
  allowedUrls: string[] | null;
  active: { provider: RemoteModel; baseUrl: string; model: string; hasKey: boolean } | null;
  expired: boolean;
  defaultLabel: string;
}
export type ModelSettingsInput =
  | { action: 'reset' }
  | {
      action: 'test' | 'apply';
      provider: RemoteModel;
      baseUrl: string;
      model: string;
      apiKey?: string;
      reuseKey?: boolean;
      allowCloud?: boolean;
    };

const endpoint = '/__synapse/assistant/settings';
const storageKey = 'synapse.assistant.connection.v1';
const valid = (id: unknown): id is string => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id);
let current: string | undefined;
function session() {
  if (current === undefined) {
    try {
      const raw = sessionStorage.getItem(storageKey);
      current = valid(raw) ? raw : '';
    } catch {
      current = '';
    }
  }
  return current;
}
function setSession(id: string) {
  current = id;
  try {
    if (id) sessionStorage.setItem(storageKey, id);
    else sessionStorage.removeItem(storageKey);
  } catch {
    /* Private browsing may disable storage. The current page still works. */
  }
}

// Only a random session capability accompanies a question. Send no
// connection details in the question, the URL or the conversation log.
export function modelSessionHeaders(): Record<string, string> {
  const token = session();
  return token ? { 'x-synapse-session': token } : {};
}

const errors: Record<string, string> = {
  auth: '认证失败。请检查 API Key 和模型访问权限。',
  model: '未找到接口或模型。请核对服务地址和模型名称。',
  network: '无法连接模型服务。请检查网络、服务地址和证书。',
  format: '返回内容不是有效的对话响应，请确认接口兼容 Chat Completions。',
  timeout: '连接测试超时。请检查服务是否可用后再试。',
  restricted: '该地址不在允许范围内，请检查内网地址或联系管理员。',
  rate: '服务繁忙或超过调用额度，请稍后再试。',
  invalid: '模型配置无效。请核对地址、模型名称和密钥格式。',
  reenter: '连接已变化或失效，请重新填写密钥。',
};
// Callers supply the entire header set so a member connection never inherits
// the assistant's token, including when the member has no session yet.
export async function connectionSettings(
  signal: AbortSignal,
  headers: Record<string, string>,
  body?: object,
) {
  if (!canUseService()) throw new Error('请通过本机或受信任的内网工作台设置模型。');
  let response: Response;
  try {
    response = await fetch(endpoint, {
      signal,
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      method: body ? 'POST' : 'GET',
      headers: { ...headers, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    signal.throwIfAborted();
    throw new Error('无法连接工作台，请检查本机服务。');
  }
  const data = response.headers.get('content-type')?.includes('application/json')
    ? await response.json().catch(() => null)
    : null;
  if (!response.ok || !data) {
    const code = data?.error;
    if (typeof code === 'string' && Object.hasOwn(errors, code)) throw new Error(errors[code]);
    throw new Error('模型设置暂不可用，请检查工作台服务版本。');
  }
  return data;
}

export async function readSettings(signal: AbortSignal): Promise<ModelSettingsInfo> {
  return connectionSettings(signal, modelSessionHeaders());
}
export async function changeSettings(
  body: ModelSettingsInput,
  signal: AbortSignal,
): Promise<{ elapsedMs: number }> {
  const data = await connectionSettings(signal, modelSessionHeaders(), body);
  signal.throwIfAborted();
  if (body.action === 'apply') {
    if (!valid(data.session)) throw new Error('未能建立模型会话，请重试。');
    setSession(data.session);
  }
  if (body.action === 'reset') setSession('');
  return { elapsedMs: data.elapsedMs };
}
