import { assistantStatus } from '../assistant/client';
import { modelSessionHeaders } from '../assistant/model-session';
import type { Director } from './types';
import type { Speech, SeatRef } from './council-types';
import { seatHeaders, stillConnected } from './seat-connections';

export interface StudyQuery {
  phase: 'plan' | 'review' | 'recommend' | 'team' | 'benchmark' | 'author';
  question: string;
  summary: string;
  choices: { id: string; label: string }[];
}
export type CouncilQuery = Omit<StudyQuery, 'phase'> & {
  phase: 'design' | Speech | 'independent' | 'ballot' | 'retrospect';
  seatCount?: number;
};
export type ExpectedModel = ModelIdentity & { seat?: SeatRef };
export type Consult = (
  query: CouncilQuery,
  signal: AbortSignal,
  expected?: ExpectedModel,
) => Promise<ModelIdentity & { payload: unknown }>;
export type ModelIdentity = Required<Pick<Director, 'provider' | 'model'>>;
export type SelectAction = (
  query: StudyQuery,
  signal: AbortSignal,
  expected?: ExpectedModel,
) => Promise<ModelIdentity & { choice: string }>;

function pause(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel);
      resolve();
    }, 600);
    function cancel() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener('abort', cancel, { once: true });
  });
}

// The model may only select an existing action. It cannot construct requests,
// write a draft, change providers, invent citations or execute arbitrary text.
async function request(
  purpose: 'study' | 'council',
  query: StudyQuery | CouncilQuery,
  signal: AbortSignal,
  expected?: ExpectedModel,
) {
  const kind = purpose === 'study' ? 'decision' : 'council';
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.throwIfAborted();
  signal.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(abort, 95000);
  try {
    const seat = expected?.seat;
    if (query.phase === 'retrospect' && !seat?.poolId) throw Error('复盘需要模型池中的独立部署。');
    if (query.phase === 'benchmark' && (!seat?.poolId || seat.slot !== 'R1'))
      throw Error('请先连接要测评的模型池条目。');
    if ((query.phase === 'team' || query.phase === 'author') && (!seat?.poolId || seat.slot !== 'R1'))
      throw Error('请指定模型池中的组队主持人。');
    const bound = seat && seatHeaders(seat);
    if (
      !seat &&
      (['independent', 'ballot'].includes(query.phase) ||
        (query.phase === 'design' && query.seatCount !== undefined))
    )
      throw Error('请先绑定成员模型。');
    const status = seat ? { ...seat, available: true } : await assistantStatus(controller.signal);
    if (!status.available || status.provider === 'unavailable')
      throw Error('决策模型暂不可用。请检查模型设置，再重试本次决策。');
    if (status.provider === 'deepseek-cloud')
      throw Error('自主研究只使用本机或企业内网模型。请在研究助理中切换模型。');
    const { provider, model } = status;
    if (expected && (provider !== expected.provider || model !== expected.model))
      throw Error('决策模型已切换。请先恢复原模型，或以新目标重新开始。');
    const headers: Record<string, string> = {
      ...(bound ?? modelSessionHeaders()),
      'content-type': 'application/json',
      'x-synapse-llm': provider,
    };
    function checkBinding() {
      if (seat && !stillConnected(seat.poolId ?? seat.slot, headers['x-synapse-session']))
        throw Error(seat.slot + ' 的模型连接已更新，旧回答已丢弃。');
    }
    const body = JSON.stringify({
      purpose,
      question: query.question,
      history: '',
      context: JSON.stringify({
        phase: query.phase,
        summary: query.summary,
        ...(query.phase === 'design' && query.seatCount !== undefined ? { seatCount: query.seatCount } : {}),
      }),
      choices: query.choices.map(({ id, label }) => ({ id, label })),
    });
    for (let attempt = 0; ; attempt++) {
      controller.signal.throwIfAborted();
      checkBinding();
      const res = await fetch('/__synapse/assistant', {
        method: 'POST',
        body,
        headers,
        signal: controller.signal,
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
      });
      if (res.status === 429 && attempt < 8) {
        await pause(controller.signal);
        continue;
      }
      if (seat && res.status === 409) throw Error(seat.slot + ' 的模型连接已变化或过期，请重新配置。');
      if (
        !res.ok ||
        (seat && res.headers.get('x-synapse-binding') !== seat.binding) ||
        !res.headers.get('content-type')?.includes('application/x-ndjson') ||
        res.headers.get('x-synapse-llm') !== provider
      )
        throw Error(
          res.status === 429
            ? '决策模型正在处理其他任务，请稍后重试。'
            : '决策服务未返回有效结果，请检查模型连接后重试。',
        );
      const raw = await res.text();
      controller.signal.throwIfAborted();
      checkBinding();
      if (raw.length > 16384) throw Error('决策结果超出范围。');
      const events = raw
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line));
      const decisions = events.filter((e) => e?.type === kind);
      if (
        events.at(-1)?.type !== 'done' ||
        events.some((e) => !['status', kind, 'done'].includes(e?.type)) ||
        decisions.length !== 1 ||
        typeof decisions[0].text !== 'string' ||
        (purpose === 'study' && !query.choices.some((c) => c.id === decisions[0].text))
      )
        throw Error('模型未选出可验证的行动，已保留当前结果。');
      return { provider, model, choice: decisions[0].text as string };
    }
  } catch (error) {
    if (controller.signal.aborted) throw Error('决策等待超时或已中断。');
    if (error instanceof SyntaxError || error instanceof TypeError)
      throw Error('决策响应无法读取，请检查模型连接。');
    throw error;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', abort);
  }
}
export const selectAction: SelectAction = (query, signal, expected) =>
  request('study', query, signal, expected);
export const consult: Consult = async (query, signal, expected) => {
  const { provider, model, choice } = await request('council', query, signal, expected);
  try {
    return { provider, model, payload: JSON.parse(choice) };
  } catch {
    throw Error('讨论内容无法解析，请重试本轮发言。');
  }
};
