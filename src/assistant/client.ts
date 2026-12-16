import { canUseService } from '../services/network';
import { contextText, localAnswer, menu, type Answer, type Topic } from './logic';
import { editorSource, hasReview, names, type Scope } from './bridge';

const url = '/__synapse/assistant';
export type ModelProvider = 'local' | 'deepseek';
export type AssistantStatus = {
  available: boolean;
  provider: ModelProvider | 'unavailable';
  model: string;
};
export async function assistantStatus(signal: AbortSignal): Promise<AssistantStatus> {
  const unavailable: AssistantStatus = { available: false, provider: 'unavailable', model: '' };
  if (!canUseService()) return unavailable;
  const res = await fetch(url, { signal, cache: 'no-store', credentials: 'omit', redirect: 'error' });
  if (!res.ok || !res.headers.get('content-type')?.includes('application/json')) return unavailable;
  const data = await res.json();
  if (data?.provider === 'deepseek' && data.local === false && data.model === 'DeepSeek')
    return { available: data.available === true, provider: 'deepseek', model: 'DeepSeek' };
  if (data?.local === true && data.model === 'Qwen3 1.7B' && (!data.provider || data.provider === 'local'))
    return { available: data.available === true, provider: 'local', model: 'Qwen3 1.7B' };
  return unavailable;
}
export async function localStatus(signal: AbortSignal) {
  return (await assistantStatus(signal)).available;
}

export type Mode = 'auto' | 'chat' | 'tools';
export type Kind = 'tool' | 'model' | 'routed' | 'help';
interface Request {
  scope: Scope;
  question: string;
  topic?: Topic;
  history: string;
  evidence?: string;
  mode: Mode;
  available: boolean;
  provider?: AssistantStatus['provider'];
  signal: AbortSignal;
  status: (msg: string) => void;
  chunk: (msg: string) => void;
}

export async function respond({
  scope,
  question,
  topic,
  history,
  evidence,
  mode,
  available,
  provider: expectedProvider,
  signal,
  status,
  chunk,
}: Request): Promise<{ answer: Answer; kind: Kind; provider?: ModelProvider }> {
  if (mode !== 'chat' && scope.page?.view === 'workflow') {
    const { answerDraftEvidence } = await import('./mission/insights');
    const text = answerDraftEvidence(scope.page.document, question, scope.page.selected);
    if (text) return { kind: 'tool', answer: { title: '实验依据 · 草稿快照', text } };
  }
  if (mode !== 'chat') {
    const direct = localAnswer(scope, question, topic);
    if (direct) return { answer: direct, kind: 'tool' };
  }
  const enterprise = expectedProvider === 'deepseek';
  if (
    !available ||
    mode === 'tools' ||
    expectedProvider === 'unavailable' ||
    (typeof location !== 'undefined' && !canUseService())
  )
    return {
      kind: 'help',
      answer: {
        title:
          mode === 'tools' && available
            ? '当前为工具模式'
            : enterprise
              ? '内网 DeepSeek 暂不可用'
              : '本机模型不可用',
        text:
          mode === 'tools' && available
            ? '这个问题需要自由问答。可从输入框下方选择「模型问答」后重新发送。'
            : enterprise
              ? '请检查内网服务配置。仍可使用工作台工具核对分子、路线、物料和推演结果。'
              : '此页面只启用了工作台工具，可提问当前分子、路线差异、物料或推演结果。要使用自由问答，请在项目环境运行本地模型服务。',
      },
    };
  const choices = mode === 'auto' ? menu(scope) : [];
  const res = await fetch(url, {
    method: 'POST',
    signal,
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    headers: {
      'content-type': 'application/json',
      ...(expectedProvider ? { 'x-synapse-llm': expectedProvider } : {}),
    },
    body: JSON.stringify({
      question,
      context: evidence ?? contextText(scope),
      history: history.slice(-1800),
      choices,
    }),
  });
  if (!res.ok || !res.body || !res.headers.get('content-type')?.includes('application/x-ndjson')) {
    throw new Error(
      res.status === 429
        ? '模型正忙，请稍后重试。'
        : res.status === 409
          ? '模型配置已变化，请重新打开助理。'
          : enterprise
            ? '内网 DeepSeek 暂不可用，可先使用工作台工具。'
            : '语言模型服务暂不可用，可先使用工作台工具。',
    );
  }
  const provider = res.headers.get('x-synapse-llm') || expectedProvider || 'local';
  if (provider !== 'deepseek' && provider !== 'local') throw new Error('未识别模型来源，请重新检测。');
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '',
    content = '',
    answer: Answer | null = null,
    done = false;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      buffer += next.value;
      const lines = buffer.split('\n');
      buffer = lines.pop()!;
      for (const line of lines) {
        if (!line) continue;
        const event = JSON.parse(line);
        if (typeof event.text !== 'string') continue;
        if (event.type === 'error') throw new Error(event.text);
        if (event.type === 'status') status(event.text);
        if (event.type === 'tool' && choices.some((c) => c.id === event.text)) {
          answer = localAnswer(scope, question, topic, event.text);
        }
        if (event.type === 'delta' && !answer) {
          content += event.text;
          chunk(content);
        }
        if (event.type === 'done') done = true;
      }
    }
  } finally {
    reader.releaseLock();
  }
  signal.throwIfAborted();
  if (!done || (!answer && !content.trim())) throw new Error('没有收到完整回答，可以重新发送。');
  return answer
    ? { answer, kind: 'routed', provider }
    : { answer: { title: '', text: content.trim() }, kind: 'model', provider };
}

export function sourceLabel(scope: Scope) {
  const p = scope.page;
  const source =
    p?.view === 'routes'
      ? p.stress
        ? '压力测试'
        : (p.result.source === 'demo' ? '演示' : p.result.model?.name || '模型接口') +
          ' · ' +
          p.batch.slice(0, 8)
      : p?.view === 'editor'
        ? editorSource(p)
        : p?.view === 'workflow'
          ? (hasReview(p.document) ? '模型评审草稿 ' : '草稿 ') +
            p.document.id.replace(/^workflow-/, '').slice(0, 8)
          : p?.view === 'strategy'
            ? p.atlas.groups[0].target.origin === 'api'
              ? '模型历史'
              : '演示数据'
            : '';
  return [names[scope.view], scope.name, scope.hint, source].filter(Boolean).join(' · ');
}
