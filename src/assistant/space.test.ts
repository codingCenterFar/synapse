import { afterEach, describe, expect, it, vi } from 'vitest';
import { spaceAnswer, spaceContext, spaceSuggestions } from './space';
import { useAssistant, useSpaceTarget, scopeFor, type SpacePage, type SpaceCommand } from './bridge';
import { localAnswer, menu } from './logic';
import { dispatchAction } from './actions';
import { sourceLabel, respond } from './client';
import { quickTools } from './QuickTools';
import { builtinTemplate } from '../workflow/catalog';
import type { InferenceResult } from '../types';
import type { EvidenceBundle } from '../evidence/types';

const operation = () => builtinTemplate('reference');
const result: InferenceResult = {
  id: 'test-result',
  source: 'api',
  routeProvider: 'intranet',
  input: { mode: 'molecule', smiles: 'CCO', name: '测试' },
  createdAt: '2026-01-01',
  routes: [1, 2].map((i) => ({
    id: 'route-' + i,
    name: '候选 ' + i,
    steps: 1,
    score: i * 30,
    description: '模拟数据',
    availability: 20,
    duration: '未知',
    nodes: [
      { id: 'src', name: '来源', smiles: 'CO', kind: 'starting' },
      { id: 'tgt', name: '目标', smiles: 'CCO', kind: 'target' },
    ],
    edges: [{ id: 'link', source: 'src', target: 'tgt', label: '测试' }],
    reactions: [{ id: 'rx', inputs: ['src'], output: 'tgt', name: '测试步骤', description: '' }],
  })),
};
const bundle: EvidenceBundle = {
  version: 1,
  resultId: result.id,
  routeId: 'route-1',
  steps: [
    {
      reactionId: 'rx',
      topic: '例题',
      model: 'fixture',
      retrievedAt: '2026-01-01T00:00:00Z',
      neighbors: 1,
      patents: [{ id: 'US1234567A1', row: 2, similarity: 0.75, match: 'analog', conditions: {} }],
      predictions: [],
      state: 'weak',
      papers: [],
      literature: 'empty',
    },
  ],
};
function page(): SpacePage {
  const doc = operation();
  const op = doc.nodes.find((n) => n.data.kind === 'operation')!;
  doc.route = {
    routeId: 'route-1',
    routeName: '候选 1',
    target: { name: '测试', smiles: 'CCO' },
    reactions: [{ id: 'rx', name: '测试步骤' }],
    provenance: {
      batchId: 'test-batch',
      resultId: 'test-result',
      createdAt: result.createdAt,
      adoptedAt: '2026-01-03',
      source: 'api',
      input: result.input,
      options: { maxRoutes: 2, maxSteps: 3, strategy: 'shortest' },
    },
  };
  op.data.reactionId = 'rx';
  return {
    view: 'space',
    level: 'equipment',
    name: '研究 A',
    projectId: 'p1',
    projects: [
      { id: 'p1', name: '研究 A' },
      { id: 'p2', name: '研究 B' },
    ],
    document: doc,
    operationId: op.id,
    result,
    batchId: 'test-batch',
    routeId: 'route-1',
    nodeId: 'tgt',
    smiles: 'CCO',
    formula: 'C2H6O',
    bundle,
    apply: vi.fn(),
  };
}
const here = (p: SpacePage, loading = false) =>
  scopeFor('space', loading, { ...useAssistant.getState(), pages: { space: p } });
afterEach(() => {
  vi.unstubAllGlobals();
  useSpaceTarget.setState({ target: undefined });
  useAssistant.setState(useAssistant.getInitialState(), true);
});
describe('科研空间与研究助理', () => {
  it.each<[string, SpaceCommand]>([
    ['打开分子层', { type: 'level', level: 'molecule' }],
    ['进入路线层', { type: 'level', level: 'routes' }],
    ['进入设备特写', { type: 'level', level: 'equipment' }],
    ['进入实验全景', { type: 'level', level: 'lab' }],
    ['返回研究全景', { type: 'level', level: 'overview' }],
    ['打开证据层', { type: 'level', level: 'evidence' }],
    ['聚焦当前设备', { type: 'focus' }],
    ['返回上一层', { type: 'back' }],
    ['展开设备层级', { type: 'split' }],
    ['合并层级', { type: 'merge' }],
    ['复位视角', { type: 'reset' }],
    ['选择第 2 个项目', { type: 'project', id: 'p2' }],
    ['查看第二条路线', { type: 'route', id: 'route-2' }],
    ['查看第一步反应', { type: 'reaction', id: 'rx' }],
    ['定位第一个分子', { type: 'molecule', id: 'src' }],
  ])('%s uses a checked, scoped navigation action', async (q, expected) => {
    const p = page(),
      scope = here(p);
    const action = localAnswer(scope, q)?.actions?.[0];
    expect(action).toMatchObject({ kind: 'space', change: expected });
    expect(p.apply).not.toHaveBeenCalled();
    await dispatchAction(action!, scope.key, scope, vi.fn(), vi.fn());
    expect(p.apply).toHaveBeenCalledWith(expected);
  });
  it('guards duplicate labels, changed projects and missing nodes', async () => {
    const p = page(),
      ops = p.document!.nodes.filter((n) => n.data.kind === 'operation');
    ops[1].data.operationName = ops[0].data.operationName;
    const scope = here(p, true);
    expect(scope.hint).toContain('推理进行中');
    const a = localAnswer(scope, '定位第2个设备')?.actions?.[0]!;
    expect(a).toMatchObject({ change: { type: 'operation', id: ops[1].id } });
    expect(localAnswer(scope, '定位第20个设备')?.actions).toBeUndefined();
    for (const changed of [
      { projectId: 'p2' },
      { nodeId: 'src' },
      { routeId: 'route-2' },
      { operationId: ops[2].id },
      { split: true },
    ]) {
      await expect(
        dispatchAction(a, scope.key, here({ ...p, ...changed }), vi.fn(), vi.fn()),
      ).rejects.toThrow(/变化/);
    }
    await expect(
      dispatchAction(
        { kind: 'space', label: 'bad', change: { type: 'route', id: 'nonexistent' } },
        scope.key,
        scope,
        vi.fn(),
        vi.fn(),
      ),
    ).rejects.toThrow(/对应对象/);
    expect(p.apply).not.toHaveBeenCalled();
  });
  it('shows precise evidence gaps and refuses stale records', () => {
    const p = page();
    const report = spaceAnswer(p, '哪些反应缺少依据？');
    expect(report?.rows?.[0][1]).toContain('类似 1');
    expect(spaceContext(p)).toContain('US1234567A1');
    expect(spaceAnswer(p, '当前操作有哪些依据？')?.rows).toContainEqual(['结构类似', 'US1234567A1']);
    expect(spaceAnswer({ ...p, routeId: 'route-2' }, '这一步的依据？')?.title).toContain('缺少匹配');
    expect(
      spaceAnswer(
        { ...p, operationId: p.document!.nodes.filter((n) => n.data.kind === 'operation')[1].id },
        '当前操作有哪些依据？',
      )?.title,
    ).toContain('缺少匹配');
    expect(spaceAnswer(p, '第 2 个操作有哪些依据？')?.title).toContain('缺少匹配');
    expect(spaceContext({ ...p, routeId: 'route-2' })).not.toContain('US1234567A1');
    expect(
      spaceAnswer({ ...p, bundle: { ...bundle, resultId: 'other' } }, '哪些反应缺少依据？')?.text,
    ).toContain('未找到');
    expect(spaceAnswer({ ...p, result: { ...result, source: 'demo' } }, '检查证据')?.text).toContain('演示');
    expect(
      spaceAnswer({ ...p, level: 'molecule', availableLevels: ['overview', 'molecule'] }, '进入实验全景')
        ?.title,
    ).toContain('无法进入');
  });
  it('handles each launch suggestion, keeps catalog instruments distinct and asks before opening the actual draft', async () => {
    const p = page();
    p.projects = [{ id: 'catalog:TEST', name: '目录设备' }];
    expect(localAnswer(here(p), '有哪些研究项目？')?.text).toContain('不计入已保存研究');
    expect(localAnswer(here(p), '有哪些研究项目？')?.title).toContain('0 个目标或实验');
    p.projects = [...p.projects, { id: 'real', name: '研究 A' }];
    const inventory = localAnswer(here(p), '有哪些研究项目？');
    expect(inventory?.title).toContain('1 个目标或实验');
    expect(inventory?.actions).toMatchObject([
      { label: '定位 02 · 研究 A', change: { type: 'project', id: 'real' } },
    ]);
    expect(localAnswer(here(p), '拆分当前设备')?.actions?.[0]).toMatchObject({ change: { type: 'split' } });
    expect(localAnswer(here(p), '说明当前设备')?.title).toContain('01');
    expect(localAnswer(here(p), '比较候选路线')?.rows).toHaveLength(2);
    const scope = here(p);
    const cmd = localAnswer(scope, '打开当前实验草稿')!.actions![0];
    expect(cmd).toMatchObject({ kind: 'space', change: { type: 'editDraft' }, confirm: true });
    await dispatchAction(cmd, scope.key, scope, vi.fn(), vi.fn());
    expect(p.apply).toHaveBeenCalledWith({ type: 'editDraft' });
    await expect(
      dispatchAction(cmd, scope.key, here({ ...p, document: undefined }), vi.fn(), vi.fn()),
    ).rejects.toThrow(/变化/);
  });
  it('offers context appropriate shortcuts without starting a mission', () => {
    const p = page(),
      scope = here(p);
    for (const q of spaceSuggestions(p)) expect(localAnswer(scope, q)).not.toBeNull();
    for (const [, q] of quickTools(scope)) expect(localAnswer(scope, q)).not.toBeNull();
    expect(sourceLabel(scope)).toContain('科研空间');
    expect(menu(scope).map((x) => x.id)).toContain('audit');
    useAssistant.setState({ pages: { space: p } });
    useAssistant.getState().ask('列出研究项目');
    expect(useAssistant.getState().submitted).toEqual({ text: '列出研究项目', key: scope.key });
    useAssistant.getState().hide();
    expect(useAssistant.getState().submitted).toBeUndefined();
  });
  it('rejects stale mission handoff events', () => {
    const base = { batchId: 'a', routeId: 'b', resultId: 'c' };
    const next = { ...base, batchId: 'd' };
    useSpaceTarget.setState({ target: next });
    useSpaceTarget.getState().clear(base);
    expect(useSpaceTarget.getState().target).toBe(next);
    useSpaceTarget.getState().clear(next);
    expect(useSpaceTarget.getState().target).toBeUndefined();
  });
  it('reports a selected atom with the same one-based label as the viewport and invalidates prior selections', async () => {
    const p: SpacePage = { ...page(), level: 'molecule', atom: { index: 0, element: 'C' } };
    const original = here(p);
    const answer = localAnswer(original, '解释选中原子')!;
    expect(answer.title).toContain('C · 1');
    expect(answer.text).toContain('计算构象');
    expect(original.hint).toContain('C · 1');
    expect(spaceContext(p)).toContain('C · 1');
    const changed = here({ ...p, atom: { index: 1, element: 'C' } });
    await expect(dispatchAction(answer.actions![0], original.key, changed, vi.fn(), vi.fn())).rejects.toThrow(
      /变化/,
    );
    expect(localAnswer(here({ ...p, atom: undefined }), '这个原子是什么元素？')?.title).toContain('尚未选中');
  });
  it('limits model context to a concise summary and never turns response prose into executable actions', async () => {
    vi.stubGlobal('location', { hostname: '127.0.0.1', protocol: 'http:' });
    const p = page(),
      scope = here(p);
    p.document!.nodes[0].data.note = 'private memo';
    const fetcher = vi.fn(
      async (_url: string, _opts: RequestInit) =>
        new Response('{"type":"delta","text":"请查看当前任务"}\n{"type":"done","text":""}\n', {
          headers: { 'Content-Type': 'application/x-ndjson', 'x-synapse-llm': 'deepseek' },
        }),
    );
    vi.stubGlobal('fetch', fetcher);
    const response = await respond({
      scope,
      mode: 'chat',
      available: true,
      provider: 'deepseek',
      signal: new AbortController().signal,
      question: '说说当前研究的局限',
      history: '',
      status: vi.fn(),
      chunk: vi.fn(),
    });
    const body = JSON.parse(fetcher.mock.calls[0][1].body as string);
    expect(body.context).toContain('设备特写');
    expect(body.context).not.toMatch(/private memo|sourceData|preset/);
    expect(response.answer.actions).toBeUndefined();
    expect(p.apply).not.toHaveBeenCalled();
  });
});
