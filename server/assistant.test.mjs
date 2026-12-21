import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import assistant from './assistant.mjs';
import { languageConfig, resolvePrivate } from './enterprise-llm.mjs';
import { councilReply, councilTurn, studyTurn, systemFor } from './assistant-prompts.mjs';

const names = ['SYNAPSE_LLM_PROVIDER', 'SYNAPSE_LLM_MODEL', 'SYNAPSE_LLM_API_KEY', 'SYNAPSE_LLM_BASE_URL'];
const fakeKey = 'testing-placeholder-key';
const fakeModel = 'testing/DeepSeek-R1';
const basic = { question: '请解释当前页面。', context: '合成测试数据', history: '合成历史', choices: [] };
const prefs = { ...basic, purpose: 'mission', question: '希望减少环节' };
const options = { ...basic, choices: [{ id: 'candidates', label: '比较候选' }] };
const env = (url) => ({
  SYNAPSE_LLM_PROVIDER: 'deepseek',
  SYNAPSE_LLM_BASE_URL: url,
  SYNAPSE_LLM_MODEL: fakeModel,
  SYNAPSE_LLM_API_KEY: fakeKey,
});

// Use only loopback fixtures. No real deployment or local model is loaded.
async function listen(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  return 'http://127.0.0.1:' + server.address().port;
}

async function app(t, settings = {}) {
  let handler;
  const server = createServer((req, res) =>
    handler(req, res, () => {
      res.statusCode = 404;
      res.end();
    }),
  );
  const original = Object.fromEntries(names.map((k) => [k, process.env[k]]));
  function replace(from) {
    for (const k of names) {
      if (from[k] === undefined) delete process.env[k];
      else process.env[k] = from[k];
    }
  }
  try {
    replace(settings);
    assistant().configureServer({
      httpServer: server,
      middlewares: {
        use(fn) {
          handler = fn;
        },
      },
    });
  } finally {
    replace(original);
  }
  const origin = await listen(t, server);
  const endpoint = origin + '/__synapse/assistant';
  return {
    get: async () => (await fetch(endpoint)).json(),
    post: (body, opts = {}) =>
      fetch(endpoint, {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        ...opts,
      }),
  };
}

async function fixture(t, send) {
  const requests = [];
  const upstream = await listen(
    t,
    createServer(async (req, res) => {
      let data = '';
      for await (const part of req) data += part;
      const payload = JSON.parse(data);
      requests.push({ payload, path: req.url, auth: req.headers.authorization });
      send(payload, res, requests.length);
    }),
  );
  const client = await app(t, env(upstream + '/gateway/v1/'));
  return { ...client, requests, upstream };
}
const answer = (res, content) => {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(
    JSON.stringify({
      choices: [{ message: { reasoning_content: 'private', content }, finish_reason: 'stop' }],
    }),
  );
};
const chunk = (delta) => 'data: ' + JSON.stringify({ choices: [{ delta }] }) + '\r\n\r\n';
async function events(res) {
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-synapse-llm'), 'deepseek');
  assert.match(res.headers.get('content-type'), /^application\/x-ndjson/);
  const lines = await res.text();
  assert.doesNotMatch(lines, /testing-placeholder|127\.0\.0\.1|testing\/DeepSeek|<think>|private/);
  return lines
    .trim()
    .split('\n')
    .map((row) => JSON.parse(row));
}

test('offline is the default, incomplete enterprise configuration fails closed', async (t) => {
  assert.deepEqual(languageConfig({ SYNAPSE_LLM_BASE_URL: 'http://127.0.0.1' }), { provider: 'local' });
  const local = await app(t);
  assert.equal((await local.get()).provider, 'local');
  const broken = await app(t, { SYNAPSE_LLM_PROVIDER: 'deepseek' });
  assert.deepEqual(await broken.get(), {
    available: false,
    provider: 'deepseek',
    model: 'DeepSeek',
    local: false,
  });
  assert.equal((await broken.post(basic)).status, 503);
  for (const host of [
    'https://203.0.113.9/v1',
    'http://[2001:db8::1]',
    'http://169.254.169.254',
    'ftp://10.1.2.3',
    'http://alice:bad@10.1.2.3',
    'http://10.1.2.3/v1?flag',
    'http://10.1.2.3#url',
  ]) {
    assert.equal(languageConfig(env(host)).provider, 'unavailable');
  }
  assert.equal(languageConfig(env('https://10.1.2.3')).path, '/v1/chat/completions');
  assert.equal(languageConfig(env('https://[fd00::1]/v1/chat/completions')).path, '/v1/chat/completions');
  await assert.rejects(
    resolvePrivate('fixture.invalid', async () => [{ address: '10.1.2.3' }, { address: '203.0.113.8' }]),
  );
  assert.equal(
    await resolvePrivate('fixture.invalid', async () => [{ address: '192.168.7.5' }]),
    '192.168.7.5',
  );
});

test('publishes only a fixed display name, rejects browser overrides and cross-origin requests', async (t) => {
  const client = await fixture(t, (_, res) => answer(res, '测试通过'));
  assert.deepEqual(await client.get(), {
    available: true,
    provider: 'deepseek',
    model: 'DeepSeek',
    local: false,
  });
  assert.equal((await client.post({ ...basic, baseURL: client.upstream })).status, 400);
  assert.equal((await client.post({ ...basic, choices: [{ id: 'adopt', label: '非法操作' }] })).status, 400);
  assert.equal(
    (
      await client.post(basic, {
        headers: { origin: 'http://localhost:9', 'content-type': 'application/json' },
      })
    ).status,
    403,
  );
  await assert.rejects(resolvePrivate('fixture.invalid', async () => [{ address: '203.0.113.86' }]));
  assert.equal(client.requests.length, 0);
  const rows = await events(await client.post(basic));
  assert.equal(rows.at(-1).type, 'done');
  assert.equal(rows.find((r) => r.type === 'delta').text, '测试通过');
  const [req] = client.requests;
  assert.equal(req.path, '/gateway/v1/chat/completions');
  assert.equal(req.auth, 'Bearer ' + fakeKey);
  assert.equal(req.payload.model, fakeModel);
  assert.equal(req.payload.stream, true);
  assert.equal(req.payload.messages[0].role, 'system');
  assert.ok(req.payload.messages[1].content.includes(basic.history));
  assert.ok(req.payload.messages[1].content.includes(basic.context));
  assert.ok(!JSON.stringify(req.payload).includes(fakeKey));
});

test('streams fragmented UTF-8 deltas while keeping thought tags, metadata and chain-of-thought private', async (t) => {
  const client = await fixture(t, (_, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
    const data = Buffer.from(
      ': ping\n\n' +
        chunk({ reasoning_content: 'private' }) +
        chunk({ content: '<thi' }) +
        chunk({ content: 'nk>private</thi' }) +
        chunk({ content: 'nk>第一' }) +
        chunk({ content: '句。' }) +
        chunk({ content: '1 < 2' }) +
        'data: [DONE]\n\n',
    );
    for (let i = 0; i < data.length; i += 2) res.write(data.subarray(i, i + 2));
    res.end();
  });
  const rows = await events(await client.post(basic));
  assert.equal(rows.at(-1).type, 'done');
  assert.deepEqual(
    rows.filter((r) => r.type === 'delta').map((r) => r.text),
    ['第一', '句。', '1 < 2'],
  );
});

test('mission and query decisions are allowlisted and receive only the question and allowed menu', async (t) => {
  const client = await fixture(t, (_, res, index) =>
    answer(
      res,
      [
        '{"preference":"容易采购"}',
        '{"preference":"run"}',
        '{"intent":"candidates"}',
        '{"intent":"adopt"}',
        '只读问答',
      ][index - 1],
    ),
  );
  for (const [body, type, value] of [
    [prefs, 'preference', 'available'],
    [prefs, 'preference', 'unknown'],
    [options, 'tool', 'candidates'],
    [options, 'delta', '只读问答'],
  ]) {
    const rows = await events(await client.post(body));
    assert.equal(rows.find((r) => r.type === type)?.text, value);
    assert.equal(rows.at(-1).type, 'done');
  }
  assert.equal(client.requests.length, 5);
  for (const r of client.requests.slice(0, 4)) {
    assert.equal(r.payload.stream, false);
    assert.ok(!JSON.stringify(r.payload.messages).includes(basic.context));
    assert.ok(!JSON.stringify(r.payload.messages).includes(basic.history));
  }
  assert.match(systemFor('仅限当前研究任务第 1 版。来源为模型预测'), /模型预测需注明尚待验证/);
});

test('redirects, error bodies, truncated streams and echoed credentials fail without any provider switch', async (t) => {
  const client = await fixture(t, (_, res, index) => {
    if (index === 1) {
      res.writeHead(307, { location: '/unexpected' });
      res.end();
      return;
    }
    if (index === 2) {
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: fakeKey }));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    if (index === 3) res.end(chunk({ content: '未完成' }));
    else if (index === 4)
      res.end(chunk({ content: 'testing-place' }) + chunk({ content: 'holder-key' }) + 'data: [DONE]\n\n');
    else res.end(chunk({ content: 'http://127.0.' }) + chunk({ content: '0.1:9876' }) + 'data: [DONE]\n\n');
  });
  for (let i = 1; i <= 5; i++) {
    const rows = await events(await client.post(basic));
    assert.equal(rows.at(-1).type, 'error');
    assert.ok(!rows.some((r) => r.type === 'done'));
    assert.equal(client.requests.length, i);
  }
});

test('aborting a browser stream cancels its upstream while leaving the next request usable', async (t) => {
  let ready, closed;
  const started = new Promise((resolve) => (ready = resolve));
  const stopped = new Promise((resolve) => (closed = resolve));
  const client = await fixture(t, (_, res, index) => {
    if (index !== 1) return answer(res, '再试成功');
    res.once('close', () => closed(true));
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write(chunk({ content: '开始' }));
    ready();
  });
  const ctrl = new AbortController();
  const stream = await client.post(basic, { signal: ctrl.signal });
  await started;
  ctrl.abort();
  await assert.rejects(stream.text());
  assert.equal(
    await Promise.race([stopped, new Promise((resolve) => setTimeout(() => resolve(false), 2000).unref())]),
    true,
  );
  assert.equal((await events(await client.post(basic))).at(-1).type, 'done');
});

test('concurrent conversations do not share context and excess requests are refused', async (t) => {
  const holding = [];
  let ready;
  const started = new Promise((resolve) => (ready = resolve));
  const client = await fixture(t, (payload, res) => {
    holding.push([res, payload.messages[1].content.slice(-1)]);
    if (holding.length === 4) ready();
  });
  const replies = await Promise.all(
    ['甲', '乙', '丙', '丁'].map((id) => client.post({ ...basic, question: id })),
  );
  await started;
  assert.equal((await client.post(basic)).status, 429);
  for (const [res, id] of holding) answer(res, id);
  const received = await Promise.all(replies.map(events));
  assert.deepEqual(
    received.map((rows) => rows.find((row) => row.type === 'delta').text),
    ['甲', '乙', '丙', '丁'],
  );
});

test('form extraction only accepts numbered labels, with no tools or chat history', async (t) => {
  const extracted = JSON.stringify({ items: [{ field: 'F1', value: '周工' }] });
  const client = await fixture(t, (_, res) => answer(res, extracted));
  const form = {
    purpose: 'form',
    question: '这项由周工负责',
    history: '',
    choices: [],
    context: JSON.stringify({ F1: '负责人' }),
  };
  for (const invalid of [
    { history: '旧记录' },
    { choices: options.choices },
    { context: 'not-json' },
    { context: '{"F1":{"value":"旧值"}}' },
    { context: '{"__proto__":"x"}' },
    { context: '{}' },
  ])
    assert.equal((await client.post({ ...form, ...invalid })).status, 400);
  const rows = await events(await client.post(form));
  assert.equal(rows.find((row) => row.type === 'delta').text, extracted);
  assert.equal(client.requests.length, 1);
  const [system, user] = client.requests[0].payload.messages;
  assert.match(system.content, /只读表单/);
  assert.deepEqual(JSON.parse(user.content), { fields: { F1: '负责人' }, text: form.question });
});

const study = {
  purpose: 'study',
  question: '研究测试分子，优先覆盖文献',
  context: JSON.stringify({ phase: 'plan', summary: '仅使用当前分支' }),
  choices: [
    { id: 'P1', label: '综合评分' },
    { id: 'P14', label: '综合评分和文献覆盖' },
  ],
  history: '',
};

test('local semantic planning grammar has one alias per allowed plan and cannot add excluded strategies', () => {
  const choices = [
    { id: 'P34', label: '2 个分支 · 原料可得性、文献覆盖' },
    { id: 'P24', label: '2 个分支 · 步数最少、文献覆盖' },
  ];
  const plan = studyTurn(study.context, study.question, choices, true);
  assert.deepEqual(plan.aliases, [
    '综合评分=否，步数最少=否，原料可得性=是，文献覆盖=是，结构差异=否 P34',
    '综合评分=否，步数最少=是，原料可得性=否，文献覆盖=是，结构差异=否 P24',
  ]);
  const edited = [{ ...choices[0], label: '2 个分支 · 步数最少、文献覆盖' }];
  assert.equal(studyTurn(study.context, study.question, edited, true).aliases, undefined);
  assert.equal(studyTurn(study.context, study.question, choices).aliases, undefined);
  const review = JSON.stringify({ phase: 'review', summary: '' });
  assert.equal(studyTurn(review, study.question, choices, true).aliases, undefined);
});

test('study gateway forwards only the current choices, objective and phase summary, returning a single valid ID', async (t) => {
  const client = await fixture(t, (_, res, index) =>
    answer(res, JSON.stringify({ choice: ['P14', 'MergeBA', 'PickA'][index - 1] })),
  );
  for (const [phase, id, label] of [
    ['plan', 'P14', '综合评分和文献覆盖'],
    ['review', 'MergeBA', '合并 B 至 A'],
    ['recommend', 'PickA', '推荐 A'],
  ]) {
    const choices = [
      { id, label },
      { id: 'Other', label: '其他' },
    ];
    const body = { ...study, choices, context: JSON.stringify({ phase, summary: '测试摘要' }) };
    const rows = await events(await client.post(body));
    assert.deepEqual(
      rows.filter((row) => row.type !== 'status'),
      [
        { type: 'decision', text: id },
        { type: 'done', text: '' },
      ],
    );
    const payload = client.requests.at(-1).payload;
    assert.equal(payload.stream, false);
    assert.equal(payload.messages.length, 2);
    assert.match(payload.messages[0].content, /研究决策/);
    assert.ok(payload.messages[1].content.includes(label));
    assert.ok(payload.messages[1].content.includes('测试摘要'));
    assert.ok(payload.messages[1].content.includes(study.question));
  }
});

test('study validates the whole menu, phase, context and empty history before any model call', async (t) => {
  const client = await fixture(t, (_, res) => answer(res, '{"choice":"Arg0"}'));
  const item = { id: 'Arg0', label: '选项' };
  const many = Array.from({ length: 48 }, (_, i) => ({ id: 'Arg' + i, label: '字'.repeat(160) }));
  for (const patch of [
    { history: '先前对话' },
    { choices: [] },
    { choices: [null] },
    { choices: [item, item] },
    { choices: [...many, { id: 'Arg48', label: '越界' }] },
    ...['', '1', 'A-B', '汉', 'A B', 'A'.repeat(33), []].map((id) => ({ choices: [{ ...item, id }] })),
    ...['', '   ', 'A'.repeat(161), {}].map((label) => ({ choices: [{ ...item, label }] })),
    { choices: [{ ...item, arguments: {} }] },
    { context: 'garbage' },
    { context: 'null' },
    { context: JSON.stringify({ phase: 'other', summary: '无' }) },
    { context: JSON.stringify({ phase: 'plan', summary: '无', history: '不应接收' }) },
    { context: JSON.stringify({ phase: 'plan', summary: [] }) },
    { context: JSON.stringify({ phase: 'review', summary: '字'.repeat(3600) }) },
    { question: '字'.repeat(2001) },
    { question: '  ' },
    { purpose: 'other' },
  ])
    assert.equal((await client.post({ ...study, ...patch })).status, 400);
  assert.equal(client.requests.length, 0);
  const rows = await events(await client.post({ ...study, choices: many }));
  assert.equal(rows.find((row) => row.type === 'decision').text, 'Arg0');
  assert.equal(client.requests.length, 1);
});

test('study refuses invalid, duplicate, mixed and unknown choices without leaking raw replies or falling through to chat', async (t) => {
  const replies = [
    'P14',
    '{"choice":"Other"}',
    '{"choice":"P1","choice":"P14"}',
    '{"choice":"P1","notes":"private"}',
    '{"choice":["P1"]}',
    '{"choice":"P1"} extra',
    '{"choice":"P1"}{"choice":"P14"}',
    '```json\n{"choice":"P14"}\n```',
  ];
  const client = await fixture(t, (_, res, index) => answer(res, replies[index - 1]));
  for (const ignored of replies) {
    const rows = await events(await client.post(study));
    assert.equal(rows.at(-1).type, 'error');
    assert.ok(rows.every((row) => row.type === 'status' || row.type === 'error'));
  }
  assert.equal(client.requests.length, replies.length);
});

const members = [
  {
    role: '路线精简师',
    brief: '核对评分与反应步数',
    strategy: '短路径复核',
    primary: 'steps',
    secondary: 'score',
    weight: 68,
  },
  {
    role: '专利评议员',
    brief: '核对结构记录和论文覆盖',
    strategy: '多源证据复核',
    primary: 'exact',
    secondary: 'papers',
    weight: 73,
  },
];

const council = (phase = 'design') => ({
  question: '研究测试分子，希望步骤少且有证据支持',
  purpose: 'council',
  history: '',
  context: JSON.stringify({ phase, summary: '仅本轮目标、角色和事实摘要' }),
  choices:
    phase === 'design'
      ? []
      : [
          { id: 'A_steps', label: 'A 方案反应步骤更少' },
          { id: 'B_exact', label: 'B 方案有结构匹配记录' },
        ],
});
test('council accepts original role formulas and independent, bounded statements for each phase', async (t) => {
  const text = '步骤少，但结构匹配来源能覆盖所有转化吗？';
  const client = await fixture(t, (_, res, i) =>
    answer(res, JSON.stringify(i === 1 ? { members } : { choice: 'B_exact', text })),
  );
  for (const phase of ['design', 'propose', 'challenge', 'verify', 'respond', 'decide']) {
    const req = council(phase);
    const rows = await events(await client.post(req));
    assert.deepEqual(
      rows.map((row) => row.type),
      ['status', 'status', 'council', 'done'],
    );
    assert.deepEqual(
      JSON.parse(rows.at(-2).text),
      phase === 'design' ? { members } : { choice: 'B_exact', text },
    );
    const request = client.requests.at(-1).payload;
    assert.equal(request.stream, false);
    assert.equal(request.messages.length, 2);
    assert.match(request.messages[0].content, /只给出最终JSON/);
    const submitted = JSON.parse(request.messages[1].content);
    assert.equal(submitted.研究目标, req.question);
    assert.equal(submitted.研究摘要, JSON.parse(req.context).summary);
    assert.deepEqual(
      submitted.证据菜单,
      phase === 'design' ? undefined : { A_steps: 'A 方案反应步骤更少', B_exact: 'B 方案有结构匹配记录' },
    );
  }
  assert.equal(client.requests.length, 6);
});

test('council refuses unrelated history, tool arguments and malformed phase menus before invoking a model', async (t) => {
  const client = await fixture(t, (_, res) => answer(res, JSON.stringify({ members })));
  const speak = council('respond');
  for (const invalid of [
    { ...council(), history: '先前对话' },
    { ...council(), choices: speak.choices },
    { ...speak, choices: [] },
    { ...speak, choices: [speak.choices[0], speak.choices[0]] },
    { ...speak, choices: [{ ...speak.choices[0], extra: 'x' }] },
    { ...speak, choices: [{ id: 'invalid"\n', label: 'x' }] },
    { ...council(), context: JSON.stringify({ phase: 'design', summary: '摘要', command: 'save' }) },
    council('plan'),
    council('execute'),
  ])
    assert.equal((await client.post(invalid)).status, 400);
  assert.equal(client.requests.length, 0);
});

test('unusable council designs and invalid references never leak a partial model reply', async (t) => {
  const extra = { ...members[1], role: '原料审查员', strategy: '起始原料角度' };
  const designs = [
    [],
    [members[0]],
    Array(5).fill(members[0]),
    members.concat(extra),
    [members[0], { ...members[1], primary: 'wrong' }],
    [members[0], { ...members[1], primary: ['score'] }],
    [members[0], { ...members[1], secondary: 'exact' }],
    [members[0], { ...members[1], role: members[0].role }],
    [members[0], { ...members[1], strategy: members[0].strategy }],
    [members[0], { ...members[1], primary: 'score', secondary: 'steps', weight: 32 }],
    ...[19, 81, 40.25, '65'].map((weight) => [members[0], { ...members[1], weight }]),
    [members[0], { ...members[1], brief: '配方使用示例' }],
    [members[0], { ...members[1], role: '测'.repeat(21) }],
    [members[0], { ...members[1], strategy: '测'.repeat(25) }],
    [members[0], { ...members[1], brief: '测'.repeat(81) }],
    [members[0], { ...members[1], brief: '隐藏记录\n' }],
    [members[0], { ...members[1], op: 'run' }],
  ].map((members) => JSON.stringify({ members }));
  const replies = [
    '{"choice":"A_steps","text":"你好","choice":"B_exact"}',
    '{"choice":"A_steps","text":"仅供核对","command":"save"}',
    '{"choice":"B_score","text":"仅供核对"}',
    '{"choice":"A_steps","text":"执行升温操作"}',
    '{"choice":"A_steps","text":"测试记录12345"}',
    '{"choice":"A_steps","text":"<script>"}',
    JSON.stringify({ choice: 'A_steps', text: '测'.repeat(161) }),
    'not-json',
  ];
  const all = [...designs, ...replies];
  const client = await fixture(t, (_, res, i) => answer(res, all[i - 1]));
  for (let i = 0; i < all.length; i++) {
    const rows = await events(await client.post(i < designs.length ? council() : council('respond')));
    assert.equal(rows.at(-1).type, 'error', String(i));
    assert.ok(rows.every((row) => ['status', 'error'].includes(row.type)));
  }
});

test('verification never contradicts the recorded consistency check or publishes a fabricated correction', async (t) => {
  const statements = [
    ['来源一致，仍有证据缺口。', '记录不一致，无法核对。'],
    ['来源存在差异。', '来源完全一致。'],
    ['尚不能确认来源一致。', '记录吻合。'],
  ];
  const client = await fixture(t, (_, res, i) =>
    answer(res, JSON.stringify({ choice: 'CheckA', text: statements[i - 1][1] })),
  );
  for (const [label] of statements) {
    const rows = await events(
      await client.post({ ...council('verify'), choices: [{ id: 'CheckA', label }] }),
    );
    assert.equal(rows.at(-1).type, 'error');
    assert.ok(rows.every((row) => ['status', 'error'].includes(row.type)));
  }
});

test('role replies keep explicit questions tied to available fact references', async (t) => {
  const body = {
    ...council('respond'),
    question: 'B 的库命中率等同于库存吗？',
    choices: [
      { id: 'B_stock', label: 'B 库命中率高，但库存未知' },
      { id: 'B_exact', label: 'B 的专利未匹配' },
    ],
  };
  const client = await fixture(t, (_, res, i) =>
    answer(res, JSON.stringify({ choice: i === 1 ? 'B_exact' : 'B_stock', text: '命中信息不等同于库存。' })),
  );
  assert.equal((await events(await client.post(body))).at(-1).type, 'error');
  const rows = await events(await client.post(body));
  assert.equal(JSON.parse(rows.at(-2).text).choice, 'B_stock');
  const options = JSON.parse(client.requests[0].payload.messages[1].content).证据菜单;
  assert.deepEqual(Object.keys(options), ['B_stock']);
  await client.post({ ...body, question: '库命中率和专利匹配分别说明什么？' }).then(events);
  assert.deepEqual(Object.keys(JSON.parse(client.requests[2].payload.messages[1].content).证据菜单), [
    'B_stock',
    'B_exact',
  ]);
});

test('a literature question during inference is grounded in the paper status, even before a route exists', () => {
  const context = JSON.stringify({ phase: 'respond', summary: '尚未完成路线推理' });
  const choices = [
    { id: 'A_stock', label: '尚未选路，库存未知' },
    { id: 'A_papers', label: '尚未检索，需查看原文' },
  ];
  for (const local of [true, false]) {
    const result = councilTurn(context, '如何判断这些文献是否适用？', choices, local);
    assert.deepEqual(
      result.choices.map((item) => item.id),
      ['A_papers'],
    );
    assert.doesNotMatch(result.user, /库存/);
    assert.match(result.user, /原文/);
  }
});

test('local and intranet opinions cannot turn missing evidence into measured facts', () => {
  const missing = { id: 'CheckC', label: '未连接库存。结构匹配专利覆盖 0/2 步，论文题录 0 篇。' };
  const blocked = [
    '仍需核查结构匹配专利覆盖是否准确，步骤数与实际工时不符。',
    '实际工时与步骤数完全一致。',
    '该步骤库存已确认充足。',
    '库存充足，可以供应。',
    '实际库存为零。',
    '参考库命中说明有现货。',
    '该路线实验成功。',
    '该路线实验失败。',
    '该方案已经取得成功。',
    '该路线已通过实验验证。',
    '该方案可直接执行。',
    '实际收率很高。',
    '已有结构匹配专利。',
    '该路线有论文支持。',
    '论文题录足以证明路线可行。',
    '此项文献证据充分。',
  ];
  const permitted = [
    '来源一致，但没有实际工时数据。',
    '反应步数不代表实际工时。',
    '实际工时是否与步骤数相符？',
    '尚需核查采购记录，实际库存未知。',
    '库命中率不能说明现货情况。',
    '目前没有库存数据。',
    '能否核对实际库存是否充足？',
    '请确认结构匹配专利覆盖情况。',
    '仍需核查反应条件的适用性。',
    '建议查明文献可靠性。',
    '实验可行性仍待验证。',
    '该评分不能证明实验成功。',
  ];
  for (const local of [true, false]) {
    function check(text) {
      const input = local ? { 引用: missing.id, 意见: text } : { choice: missing.id, text };
      return JSON.parse(councilReply(JSON.stringify(input), 'verify', [missing], local));
    }
    for (const opinion of blocked) {
      const row = check(opinion);
      assert.deepEqual(
        row,
        { choice: missing.id, text: '本条意见未通过依据检查，请核对引用记录。', withheld: true },
        opinion,
      );
      assert.ok(!JSON.stringify(row).includes(opinion));
    }
    for (const text of permitted) assert.deepEqual(check(text), { choice: missing.id, text }, text);
  }
});

test('a repeated or unsupported opinion preserves a valid citation without sending the comparison window upstream', async (t) => {
  const original = '建议核查原始论文是否覆盖目标结构。';
  const output = [
    original,
    '请核查原始论文是否覆盖目标结构！',
    '建议核查原始论文是否覆盖目标结构和原料。',
    '核实记录，核实记录。',
    '实际库存充足。',
    '请对照专利的结构匹配范围。',
  ];
  const client = await fixture(t, (_, res, i) =>
    answer(res, JSON.stringify({ choice: 'B_exact', text: output[i - 1] })),
  );
  const summary = '专利覆盖待核对';
  const recent = [original, '不要向模型发送这句话', '建议核查原始论文是否覆盖目标结构和原料种类。'];
  for (let i = 0; i < output.length; i++) {
    const context = JSON.stringify({
      phase: 'propose',
      summary: summary + '\n近期发言 ' + JSON.stringify(recent),
    });
    const rows = await events(await client.post({ ...council('propose'), context }));
    assert.equal(rows.at(-1).type, 'done');
    const actual = JSON.parse(rows.at(-2).text);
    assert.equal(actual.choice, 'B_exact');
    if (i === output.length - 1) assert.deepEqual(actual, { choice: 'B_exact', text: output[i] });
    else {
      assert.equal(actual.withheld, true, output[i]);
      assert.ok(!JSON.stringify(rows).includes(output[i]));
    }
    const input = client.requests.at(-1).payload.messages;
    assert.equal(JSON.parse(input[1].content).研究摘要, summary);
    assert.ok(!JSON.stringify(input).includes('不要向模型发送这句话'));
  }
  assert.equal(client.requests.length, output.length);
});

test('withholding never accepts unknown citations, injected fields or operational content', () => {
  const choices = [{ id: 'A_score', label: '模型评分' }];
  for (const text of [
    '{"choice":"D_score","text":"实际库存充足。"}',
    '{"choice":"A_score","withheld":true,"text":"实际库存充足。"}',
    '{"choice":"A_score","text":"实际库存充足，执行加热。"}',
    '{"choice":"A_score","text":"实际库存充足。","text":"意见。"}',
  ])
    assert.throws(() => councilReply(text, 'respond', choices));
});

test('selected citation checks distinguish missing, present and partial coverage on the same metric', () => {
  for (const [label, unsupported, allowed] of [
    ['论文题录 2 篇', '尚未检索到任何论文。', '没有论文全文，仍需阅读原文。'],
    ['论文题录 0 篇', '已经找到论文。', '该分支没有找到论文。'],
    ['结构匹配专利覆盖 0/2 步', '全部步骤均有结构匹配。', '没有结构匹配的专利。'],
    ['结构匹配专利覆盖 1/2 步', '专利已覆盖全部步骤。', '需核对专利是否覆盖全部步骤？'],
    ['结构匹配专利覆盖 2/2 步', '该方案没有结构匹配专利。', '需要核对这些专利。'],
    ['有出处 1/3 步', '该路线每步均有出处。', '是否每步均有出处？'],
  ]) {
    function evaluate(text) {
      return JSON.parse(councilReply(JSON.stringify({ choice: 'A', text }), 'respond', [{ id: 'A', label }]));
    }
    assert.equal(evaluate(unsupported).withheld, true, unsupported);
    assert.deepEqual(evaluate(allowed), { choice: 'A', text: allowed }, allowed);
  }
});

test('questions about actual work time cannot receive an unrelated stock reference or glossary', () => {
  const context = JSON.stringify({ phase: 'respond', summary: '只比较步骤' });
  const choices = [
    { id: 'B_steps', label: '反应步数少' },
    { id: 'B_stock', label: '库存未知' },
  ];
  for (const local of [false, true]) {
    const turn = councilTurn(context, '有工时记录吗？', choices, local);
    assert.deepEqual(
      turn.choices.map((item) => item.id),
      ['B_steps'],
    );
    assert.match(turn.user, /未记录实际工时/);
    assert.doesNotMatch(turn.user, /库存/);
  }
});
