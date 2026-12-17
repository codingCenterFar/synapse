import { modelSessionHeaders } from '../model-session';
import type { ModelProvider } from '../client';
import type { Preference } from './analysis';

// The model can select one ranking policy. It has no authority to choose a
// different molecule, relax a hard constraint, run an external API or persist.
export async function interpretPreference(
  question: string,
  signal: AbortSignal,
  provider?: ModelProvider | 'unavailable',
): Promise<Preference | undefined> {
  const res = await fetch('/__synapse/assistant', {
    method: 'POST',
    headers: {
      ...modelSessionHeaders(),
      'content-type': 'application/json',
      ...(provider ? { 'x-synapse-llm': provider } : {}),
    },
    signal,
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    body: JSON.stringify({
      purpose: 'mission',
      question,
      history: '',
      context: '',
      choices: [],
    }),
  });
  if (!res.ok || !res.headers.get('content-type')?.includes('application/x-ndjson')) return;
  const data = (await res.text())
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  if (data.at(-1)?.type !== 'done' || data.some((r) => r.type === 'error')) return;
  const preference = data.find((r) => r.type === 'preference')?.text;
  // Do not silently accept an implausible choice when the direction is explicit.
  if (/供应情况|供货|有货|采购|市场上|供应商|找得到/.test(question)) return 'available';
  if (/减少中间|精简环节|少绕|缩短路径/.test(question)) return 'shortest';
  if (preference === 'shortest' || preference === 'available' || preference === 'score') return preference;
}
export function implicitPriority(text: string) {
  return (
    !/成本|收率|毒性|活性|产率|价格|真实库存/.test(text) &&
    /希望|尽可能|在意|希望能|更想|最好|首要|尽量|侧重|关注|着重|重视|看重|更倾向|偏向|换个思路|侧重点/.test(
      text,
    ) &&
    !/评分|分数|得分|最短|步数|最少|容易买|可得性?|易得|好买|好采购|优先|少几步|最多|[?？]|为什么|如果|假设|怎样|如何|吗/.test(
      text,
    )
  );
}
