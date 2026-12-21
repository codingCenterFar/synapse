import { describe, expect, it } from 'vitest';
import { createWorkflowStore } from '../workflow/store';
import { DRAFTS_KEY } from '../workflow/experiment';
import { formSession, localFields, matchesForm, reviewForm, suggestBasic } from './form-plan';
import { modelFields, readModelFields } from './form-model';
import type { Scope } from './bridge';

const memory = () => {
  const entries = new Map<string, string>();
  return {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, v: string) => {
      entries.set(key, v);
    },
  };
};
function setup() {
  const storage = memory();
  const store = createWorkflowStore(storage);
  function scope(step = 1): Scope {
    const s = store.getState();
    return {
      view: 'workflow',
      key: '',
      hint: '',
      name: '',
      page: {
        view: 'workflow',
        step,
        name: s.document.name,
        selected: s.selectedNodeId,
        document: s.document,
        stocks: s.stocks,
        form: { metadata: s.metadata, submit: s.submitReviewed, gallery: false },
        apply: () => null,
        locate: () => {},
        gotoStep: () => {},
        back: () => {},
      },
    };
  }
  return { store, storage, scope };
}
describe('reviewed edits to the active experiment', () => {
  it('opens locally on chat instructions, drafts from context, and never edits on preview', () => {
    const { scope, store, storage } = setup();
    const session = formSession(scope(), '帮我填写当前表单')!;
    expect(session.kind).toBe('basic');
    expect(session.instruction).toBe('');
    expect(formSession(scope(), '帮我填表')?.kind).toBe('basic');
    expect(formSession(scope(), '保存并下一步')?.kind).toBe('basic');
    expect(formSession(scope(), '负责人是谁？')).toBeUndefined();
    expect(formSession(scope(), '检查流程和缺失参数')).toBeUndefined();
    const blocked = '负责人改成林工，所属项目 P-302，其余不要改';
    expect(formSession(scope(), blocked)?.kind).toBe('basic');
    expect(() => localFields(session, blocked)).toThrow();
    expect(formSession(scope(2), '根据当前实验起草基本信息')?.kind).toBe('basic');
    const suggestion = suggestBasic(session);
    expect(suggestion.name).toBeTruthy();
    expect(suggestion.owner).toBeUndefined();
    expect(reviewForm(session, { owner: '周工' }).problem).toContain('名称');
    expect(() => reviewForm(session, { owner: 'x'.repeat(61) })).toThrow(/60/);
    expect(() => reviewForm(session, { constructor: 'x' })).toThrow(/字段/);
    expect(reviewForm(session, suggestion).changes).toHaveLength(2);
    expect(store.getState().document).toBe(session.record.document);
    expect(storage.getItem(DRAFTS_KEY)).toBeNull();
  });
  it('rejects a stale snapshot on the same page, and a newer localStorage copy from another tab', () => {
    const { scope, store, storage } = setup();
    store.getState().patchMetadata({ name: '原始' });
    const session = formSession(scope(), '负责人林悦')!;
    const { edit } = reviewForm(session, { owner: '林悦' });
    expect(matchesForm(session, scope(2).page)).toBe(false);
    const other = createWorkflowStore(storage);
    other.getState().patchMetadata({ name: '同行修改' });
    expect(store.getState().submitReviewed(session.record, edit)).toContain('另一页面');
    expect(store.getState().metadata).toBe(session.record.metadata);
    expect(createWorkflowStore(storage).getState().metadata.name).toBe('同行修改');
    store.getState().patchMetadata({ owner: '原页面编辑' });
    expect(matchesForm(session, scope().page)).toBe(false);
    expect(store.getState().submitReviewed(session.record, edit)).toContain('已变化');
  });
  it('keeps a reviewed title through graph undo and rejects repeated submission', () => {
    const { scope, store } = setup();
    store.getState().add('operation', 'ACT-CPP-Parameters', { x: 30, y: 40 });
    const session = formSession(scope(), '实验名称改为资料复核，负责人林悦')!;
    const { edit } = reviewForm(session, localFields(session, session.instruction));
    expect(store.getState().submitReviewed(session.record, edit)).toBeNull();
    expect(store.getState().submitReviewed(session.record, edit)).toContain('变化');
    store.getState().undo();
    expect(store.getState().document.nodes).toHaveLength(0);
    expect(store.getState().metadata).toMatchObject({ name: '资料复核', owner: '林悦' });
    store.getState().redo();
    expect(store.getState().document.name).toBe('资料复核');
  });
});

describe('model transcription is data only', () => {
  const fields = [
    { id: 'owner', value: '私有原值', label: '负责人', path: '内部路径' },
    { id: 'name', value: '', label: '实验名称' },
    { id: 'project', value: '', label: '所属项目' },
    { id: 'purpose', value: '', label: '实验目的' },
  ];
  const extract = (field: string, value: string) => JSON.stringify({ items: [{ field, value }] });
  it('sends labels alone and filters empty extras from a real local reply', () => {
    const labels = JSON.parse(modelFields(fields));
    expect(labels).toEqual({ F1: '负责人', F2: '实验名称', F3: '所属项目', F4: '实验目的' });
    const items = ['林悦', '样品复核', '研发二组', ''].map((value, i) => ({ field: 'F' + (i + 1), value }));
    expect(
      readModelFields(
        JSON.stringify({ items }),
        '这次由林悦负责，实验名称叫做样品复核，归在研发二组。',
        fields,
      ),
    ).toEqual({ owner: '林悦', name: '样品复核', project: '研发二组' });
  });
  it('rejects instructions, extra properties, missing values, field mixups and denial', () => {
    for (const raw of [
      extract('F1', '伪造'),
      extract('F9', '周工'),
      extract('F1', ''),
      extract('F2', '周工'),
      '{"items":[{"field":"F1","value":"周工","submit":true}]}',
      '{"items":[],"action":"save"}',
      '{"items":42}',
    ])
      expect(() => readModelFields(raw, '负责人周工', fields)).toThrow();
    for (const text of ['这次能让周工负责吗', '负责人不要改成周工', '周工负责？', '负责人周工，实验名称复核'])
      expect(() => readModelFields(extract('F1', '周工'), text, fields)).toThrow();
    expect(() =>
      readModelFields(extract('F1', '是'), '是否清洗改为否', [{ id: 'wash', value: '', label: '是否清洗' }]),
    ).toThrow();
  });
  it.each([
    ['本次取样量为5微升', '5'],
    ['本次取样量为5-10 mL', '5'],
    ['取样 1e5 mL', '5 mL'],
    ['取样量设为12 L', '12'],
    ['取样量设为-5 mL', '5 mL'],
  ])('does not change a quantity by dropping a suffix or sign %s', (text, value) => {
    expect(() =>
      readModelFields(extract('F1', value), text, [{ id: 'qty', label: '取样量', unit: 'mL', value: '' }]),
    ).toThrow();
  });
});
