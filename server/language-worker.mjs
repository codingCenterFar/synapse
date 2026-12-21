import { fileURLToPath } from 'node:url';
import {
  formPrompt,
  formMessage,
  chatPrompt,
  preferencePrompt,
  studyTurn,
  councilTurn,
  councilGrammar,
  councilReply,
  systemFor,
  toolPrompt,
} from './assistant-prompts.mjs';
import { getLlama, LlamaChatSession, QwenChatWrapper } from 'node-llama-cpp';

const path = fileURLToPath(new URL('./models/Qwen3-1.7B-Q8_0.gguf', import.meta.url));

let runtime;
let active;
const emit = (id, type, text = '') => {
  if (process.connected) process.send({ id, type, text });
};

async function init() {
  const llama = await getLlama({
    ...(process.platform === 'win32' ? { gpu: false } : {}),
    build: 'never',
    skipDownload: true,
    progressLogs: false,
    logger: () => {},
  });
  const model = await llama.loadModel({ modelPath: path });
  const context = await model.createContext({ contextSize: 6144, sequences: 1 });
  return { llama, context };
}

async function run({ id, question, context: summary, history, choices, plan, form, study, council }, signal) {
  const { llama, context } = await (runtime ??= init().catch((error) => {
    runtime = undefined;
    throw error;
  }));
  signal.throwIfAborted();
  const start = (systemPrompt) =>
    new LlamaChatSession({
      contextSequence: context.getSequence(),
      chatWrapper: new QwenChatWrapper({ variation: '3', thoughts: 'discourage' }),
      systemPrompt,
      autoDisposeSequence: true,
    });
  const params = { signal, temperature: 0.25, topP: 0.85, topK: 24, budgets: { thoughtTokens: 0 } };
  if (council) {
    const turn = councilTurn(summary, question, choices, true);
    emit(id, 'status', turn.status);
    if (context.model.tokenize(turn.system + turn.user).length + turn.tokens + 160 > context.contextSize)
      throw Error('council context');
    // Retry a rejected opinion once in a fresh session, restricted to the
    // original citation. Never feed the rejected text back to the model.
    async function generate(request) {
      signal.throwIfAborted();
      const grammar = await llama.createGrammar({
        grammar: councilGrammar(request.phase, request.choices, request.seatCount),
      });
      const session = start(request.system);
      try {
        const raw = await session.prompt(request.user + '\n/no_think', {
          ...params,
          grammar,
          temperature: 0,
          ...(request.phase === 'design' ? {} : { repeatPenalty: { lastTokens: 40, penalty: 1.14 } }),
          maxTokens: request.tokens,
        });
        signal.throwIfAborted();
        return councilReply(raw, request.phase, request.choices, true, request.recent, request.seatCount);
      } finally {
        session.dispose({ disposeSequence: true });
      }
    }
    let result = await generate(turn);
    const verdict = JSON.parse(result);
    if (verdict.withheld) {
      const refs = turn.choices.filter((item) => item.id === verdict.choice);
      const retry = councilTurn(summary, question, refs, true);
      emit(id, 'status', '正在重新核对该条意见');
      retry.system +=
        '\n只围绕唯一引用，换一个角度，点明仍缺哪项记录。不得复述原问题，不提与引用无关的指标。';
      if (
        context.model.tokenize(retry.system + retry.user).length + retry.tokens + 160 <=
        context.contextSize
      )
        result = await generate(retry);
    }
    emit(id, 'council', result);
    return;
  }
  if (study) {
    const { status, system, user, aliases } = studyTurn(summary, question, choices, true);
    emit(id, 'status', status);
    // Never let automatic context shifting silently drop the objective or options.
    if (context.model.tokenize(system + user).length + 160 > context.contextSize)
      throw Error('study context');
    const session = start(system);
    try {
      const labels = aliases ?? choices.map((item) => item.id);
      const grammar = await llama.createGrammarForJsonSchema({
        type: 'object',
        properties: { choice: { enum: labels } },
        required: ['choice'],
        additionalProperties: false,
      });
      const raw = await session.prompt(user + '\n/no_think', {
        ...params,
        grammar,
        temperature: 0,
        maxTokens: 64,
      });
      signal.throwIfAborted();
      const { choice } = grammar.parse(raw);
      const selection = choices[labels.indexOf(choice)];
      if (!selection) throw Error('invalid decision');
      emit(id, 'decision', selection.id);
    } finally {
      session.dispose({ disposeSequence: true });
    }
    return;
  }
  if (form) {
    emit(id, 'status', '正在从原文识别字段');
    const session = start(formPrompt);
    try {
      const grammar = await llama.createGrammarForJsonSchema({
        type: 'object',
        properties: {
          items: {
            type: 'array',
            items: {
              type: 'object',
              properties: { field: { enum: Object.keys(JSON.parse(summary)) }, value: { type: 'string' } },
              required: ['field', 'value'],
              additionalProperties: false,
            },
          },
        },
        required: ['items'],
        additionalProperties: false,
      });
      const raw = await session.prompt(formMessage(summary, question) + '\n/no_think', {
        ...params,
        grammar,
        temperature: 0,
        maxTokens: 512,
      });
      emit(id, 'delta', JSON.stringify(grammar.parse(raw)));
    } finally {
      session.dispose({ disposeSequence: true });
    }
    return;
  }
  if (plan) {
    emit(id, 'status', '正在识别研究偏好');
    const planner = start(preferencePrompt);
    try {
      const grammar = await llama.createGrammarForJsonSchema({
        type: 'object',
        properties: { preference: { enum: ['其他', '减少步骤', '容易采购', '综合评分'] } },
        required: ['preference'],
        additionalProperties: false,
      });
      const raw = await planner.prompt(
        '中间环节越少越好 → 减少步骤\n原料随时都买得到 → 容易采购\n只关注收率 → 其他\n' +
          question +
          ' → /no_think',
        { ...params, grammar, temperature: 0, maxTokens: 48 },
      );
      const { preference } = grammar.parse(raw);
      emit(
        id,
        'preference',
        { 减少步骤: 'shortest', 容易采购: 'available', 综合评分: 'score' }[preference] ?? 'unknown',
      );
    } finally {
      planner.dispose({ disposeSequence: true });
    }
    return;
  }
  if (choices.length) {
    emit(id, 'status', '正在识别问题');
    const classifier = start(toolPrompt);
    try {
      const grammar = await llama.createGrammarForJsonSchema({
        type: 'object',
        properties: { intent: { enum: ['chat', ...choices.map((c) => c.id)] } },
        required: ['intent'],
        additionalProperties: false,
      });
      const input =
        'chat = 自由问答、解释、总结、其他\n' +
        choices.map((c) => c.id + ' = ' + c.label).join('\n') +
        '\n用户问题：' +
        question +
        ' /no_think';
      const raw = await classifier.prompt(input, { ...params, grammar, temperature: 0, maxTokens: 42 });
      const { intent } = grammar.parse(raw);
      if (choices.some((c) => c.id === intent)) {
        emit(id, 'tool', intent);
        return;
      }
    } catch {
      signal.throwIfAborted();
    } finally {
      classifier.dispose({ disposeSequence: true });
    }
  }
  emit(id, 'status', '本机模型正在回答');
  const session = start(systemFor(summary));
  try {
    const prompt = chatPrompt(summary, history, question) + '\n/no_think';
    const result = await session.prompt(prompt, {
      ...params,
      maxTokens: 540,
      repeatPenalty: { lastTokens: 120, penalty: 1.1 },
      onTextChunk: (chunk) => {
        if (!signal.aborted && chunk) emit(id, 'delta', chunk);
      },
    });
    if (!result.trim()) throw new Error('empty');
  } finally {
    session.dispose({ disposeSequence: true });
  }
}

process.on('disconnect', () => process.exit(0));
process.on('message', async (request) => {
  if (request.type === 'cancel') {
    if (active?.id === request.id) active.controller.abort();
    return;
  }
  if (active) {
    emit(request.id, 'error', '模型正忙，请稍后重试。');
    return;
  }
  const controller = new AbortController();
  active = { id: request.id, controller };
  try {
    await run(request, controller.signal);
    emit(request.id, 'done');
  } catch {
    if (!controller.signal.aborted)
      emit(request.id, 'error', '本地模型未能完成回答。请重试或切换到工作台工具。');
    else emit(request.id, 'done');
  } finally {
    active = undefined;
  }
});
