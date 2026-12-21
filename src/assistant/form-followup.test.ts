import { describe, expect, it } from 'vitest';
import { builtinTemplate } from '../workflow/catalog';
import { emptyExperiment } from '../workflow/experiment';
import type { Scope, SpacePage, ToolPage } from './bridge';
import { formPage, formSession, matchesForm, reviewForm } from './form-plan';
import { included, previewAnswer, questionAboutForm, stageInstruction } from './form-followup';

function setup() {
  const record = emptyExperiment(builtinTemplate('user'));
  const node = record.document.nodes.find((n) => n.data.operationCode === 'ACT-CPP-Parameters')!;
  const page: Extract<ToolPage, { view: 'workflow' }> = {
    view: 'workflow',
    name: '测试',
    document: record.document,
    selected: node.id,
    step: 2,
    stocks: record.stocks,
    form: { gallery: false, metadata: record.metadata, submit: () => null },
    locate: () => {},
    gotoStep: () => {},
    apply: () => null,
    back: () => {},
  };
  const space: SpacePage = {
    view: 'space',
    name: '过柱',
    level: 'equipment',
    formPage: page,
    operationId: node.id,
    document: record.document,
    apply: () => {},
  };
  const scope: Scope = { view: 'space', page: space, name: '过柱', key: '', hint: '' };
  const session = formSession(scope, '进样量改为17 mL，进样流速改为14 mL/min')!;
  return { scope, page, space, session, node };
}

describe('equipment preview continuity', () => {
  it('only accepts a writable close-up for exactly the same document and operation', () => {
    const { space, page, session, node } = setup();
    expect(matchesForm(session, page)).toBe(true);
    expect(formPage(space)).toBe(page);
    expect(session.node).toBe(node);
    for (const edit of [
      { level: 'lab' as const },
      { document: { ...page.document } },
      { operationId: 'not-the-same' },
      { projectId: 'catalog:not-editable' },
      { formPage: undefined },
      { formPage: { ...page, step: 3 } },
      { formPage: { ...page, form: { ...page.form!, gallery: true } } },
    ]) {
      const next = { ...space, ...edit };
      expect(formPage(next)).toBeUndefined();
      expect(matchesForm(session, next)).toBe(false);
    }
    expect(matchesForm(session, { ...page, stocks: {} })).toBe(false);
    expect(
      matchesForm(session, { ...page, form: { ...page.form!, metadata: { ...page.form!.metadata } } }),
    ).toBe(false);
  });
  it('keeps exclusions and pending text while a spoken follow-up merges specific values', () => {
    const { session, node } = setup();
    const original = structuredClone(node);
    const first = stageInstruction(session);
    const pending = { ...first, proposal: { ...first.proposal!, excluded: ['speed'] }, text: '尚未发送' };
    const second = stageInstruction({ ...session, instruction: '进样量改为19 mL' }, pending);
    expect(second.text).toBe('尚未发送');
    expect(included(second.proposal!)).toEqual({ dosage: '19 mL' });
    const summary = previewAnswer(session, reviewForm(session, included(second.proposal!)));
    expect(summary.rows).toEqual([['进样量', '15 mL → 19 mL']]);
    expect(summary.text).toContain('一次撤销');
    expect(node).toEqual(original);
    const failed = stageInstruction({ ...session, instruction: '进样量改为19 L' }, second);
    expect(failed.issue).toContain('单位');
    expect(failed.proposal).toBe(second.proposal);
    expect(failed.text).toContain('尚未发送');
  });
  it('routes review questions locally and keeps unrelated navigation available', () => {
    const { session } = setup();
    for (const q of ['这些修改会影响什么？', '原值是多少', '进样量改成了多少？', '确认后会覆盖设备吗？'])
      expect(questionAboutForm(q, session)).toBe(true);
    expect(questionAboutForm('返回科研空间', session)).toBe(false);
  });
});
