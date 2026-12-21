import { flushSync } from 'react-dom';
import { openLens } from '../research-lens/launch';
import type { View } from '../components/StudioHeader';
import type { Action } from './logic';
import type { Scope } from './bridge';
import type { Rules } from '../scenarios/engine';
import { isReview, names, reviewsRoute } from './bridge';
import { useWorkspace } from '../store/useWorkspace';
import { showLibrary } from '../enterprise/launch';
import { spaceCanApply } from './space';

export type OpenScenario = (id: string, rules?: Rules, focus?: string) => void;
type Done = { note: string; next?: View; ask?: string; hide?: boolean };

export async function dispatchAction(
  cmd: Action,
  expected: string,
  scope: Scope,
  navigate: (view: View) => void,
  explore: OpenScenario,
): Promise<Done> {
  if (scope.key !== expected) throw new Error('所引用的对象或条件已变化，请重新提问。');
  const p = scope.page;
  if (cmd.kind === 'lens' && scope.lens) {
    const lens = scope.lens;
    // Publish the new, local A/B selection before answering about its impact.
    // No timer should lock the next question while the scene animates.
    if (cmd.change.type === 'compare') {
      const note = flushSync(() => lens.execute(cmd.change));
      return { note, next: 'space', ask: '切换路线会影响哪些实验与文献？' };
    }
    return { note: lens.execute(cmd.change) };
  }
  if (cmd.kind === 'inspect' && !scope.lens && !scope.loading) {
    const source = p?.view === 'workflow' ? p.document.route : undefined;
    const batchId =
      p?.view === 'routes' ? p.batch : p?.view === 'space' ? p.batchId : source?.provenance?.batchId;
    const draftId = p?.view === 'workflow' || p?.view === 'space' ? p.document?.id : undefined;
    const adopted =
      p?.view === 'routes' ? p.selected : p?.view === 'space' ? p.adoptedRouteId : source?.routeId;
    const shown = p?.view === 'routes' ? p.preview?.id : p?.view === 'space' ? p.routeId : undefined;
    openLens({
      batchId,
      draftId,
      baseId: adopted || shown,
      candidateId: adopted && shown !== adopted ? shown : undefined,
      timeline: cmd.timeline,
      mode: cmd.mode,
    });
    return { note: cmd.label };
  }
  if (cmd.kind === 'space' && p?.view === 'space') {
    if (!spaceCanApply(p, cmd.change)) throw Error('当前空间没有对应对象，请重新选择。');
    const problem = await p.apply(cmd.change);
    if (problem) throw Error(problem);
    return { note: '科研空间 · ' + cmd.label };
  }
  if (
    cmd.kind === 'enterprise' &&
    (p?.view === 'workflow' || (p?.view === 'routes' && p.selected && !p.stress))
  ) {
    showLibrary(p.view, cmd.experimentId);
    return { note: '已打开企业实验库，确认后将新建本地草稿。', hide: true };
  }
  if (cmd.kind === 'navigate') {
    navigate(cmd.to);
    return { note: '已切换至' + names[cmd.to], next: cmd.to };
  }
  if (p?.view === 'editor' && cmd.kind === 'scene' && scope.scene) {
    scope.scene.apply(cmd.change);
    return { note: '已在三维观察器中' + cmd.label };
  }
  if (p?.view === 'editor' && cmd.kind === 'infer' && p.ready) {
    await p.start();
    const state = useWorkspace.getState();
    if (state.error) throw new Error(state.error);
    if (p.products > 1) return { note: '请在页面上选择产物后提交。', hide: true };
    if (state.step !== 'results' || !state.result) throw new Error('推理没有完成。');
    return {
      note:
        '已返回 ' +
        state.result.routes.length +
        ' 条候选' +
        (state.result.source === 'api' ? '，预测尚未验证。' : ''),
      next: 'routes',
      ask: cmd.then ?? '列出本次候选路线',
    };
  }
  if (p?.view === 'routes' && !p.stress) {
    const current = useWorkspace.getState();
    if (
      current.activeBatchId !== p.batch ||
      current.result !== p.result ||
      current.selectedRouteId !== p.selected
    )
      throw new Error('推理批次或采用记录已经变化。');
    const contains = (id: string) => p.ordered.some((c) => c.id === id);
    if (cmd.kind === 'preview' && contains(cmd.route)) {
      p.previewRoute(cmd.route);
      return { note: '已切换预览，未更改采用记录。' };
    }
    if (cmd.kind === 'compare' && cmd.routes.length === 2 && cmd.routes.every(contains)) {
      p.compare(cmd.routes);
      return { note: '已打开两条路线的比较表。', hide: true };
    }
    if (cmd.kind === 'adopt' && contains(cmd.route)) {
      p.previewRoute(cmd.route);
      p.adopt(cmd.route);
      if (useWorkspace.getState().selectedRouteId !== cmd.route)
        throw new Error('采用未完成，请核对当前批次。');
      return {
        note:
          '已采用「' +
          p.ordered.find((r) => r.id === cmd.route)!.name +
          '」' +
          (useWorkspace.getState().historyMessage ? '，请查看页面存储提示。' : ''),
        next: 'routes',
        ask: '根据已采用路线创建实验',
      };
    }
    if (cmd.kind === 'draft' && p.selected) {
      const problem = await p.create();
      if (problem) throw new Error(problem);
      const review = reviewsRoute(
        p.result,
        p.ordered.find((r) => r.id === p.selected),
      );
      return {
        note: review ? '已创建独立路线评审草稿，反应关系待核对。' : '已创建独立实验草稿',
        next: 'workflow',
        ask: '当前实验关联了哪条路线？',
      };
    }
    if (cmd.kind === 'scenario') {
      explore(p.batch, cmd.rules, cmd.focus);
      return { note: '已切换到本批次推演', next: 'strategy', ask: '解释当前推演' };
    }
  }
  if (p?.view === 'workflow') {
    if (cmd.kind === 'lab' && p.showLab) {
      const op = p.document.nodes.find((n) => n.id === cmd.node && n.data.kind === 'operation');
      if (cmd.node && !op) throw new Error('操作已变化，请重新选择。');
      p.showLab(op?.id);
      return op
        ? {
            note: (isReview(op) ? '三维评审已选中「' : '三维实验台已选中「') + op.data.operationName + '」',
            next: 'workflow',
            ask: isReview(op) ? '说明所选评审节点' : '说明所选操作',
          }
        : { note: '已切换到流程图。' };
    }
    if (cmd.kind === 'template') {
      const problem = p.apply();
      if (problem) throw new Error(problem);
      return { note: '已载入纯化参考流程', next: 'workflow', ask: '检查流程和缺失参数' };
    }
    if (cmd.kind === 'step') {
      p.gotoStep(cmd.step);
      return {
        note: '已切换到' + cmd.label,
        next: 'workflow',
        ask: cmd.step === 3 ? '核对物料和库存' : undefined,
      };
    }
    if (cmd.kind === 'locate' && p.document.nodes.some((n) => n.id === cmd.node)) {
      p.locate(cmd.node, cmd.field);
      return { note: '已定位到操作面板。', hide: true };
    }
    if (cmd.kind === 'source') {
      const source = p.document.route;
      if (
        !source?.provenance ||
        !useWorkspace
          .getState()
          .history.some(
            (b) =>
              b.id === source.provenance!.batchId &&
              b.result?.id === source.provenance!.resultId &&
              b.result.routes.some((r) => r.id === source.routeId),
          )
      )
        throw new Error('原始批次不在当前浏览器中，仍可查看实验来源摘要。');
      p.back();
      return { note: '已打开来源批次。', next: 'routes' };
    }
  }
  if (p?.view === 'strategy') {
    if (cmd.kind === 'scenario' && cmd.rules) {
      p.apply(cmd.rules, cmd.focus);
      return { note: '已应用到推演，可在条件栏撤销。', next: 'strategy', ask: '解释当前推演' };
    }
    if (cmd.kind === 'scan') {
      p.scan();
      return { note: '已打开单点依赖扫描。', hide: true };
    }
  }
  throw new Error('当前页面不支持这项操作，请刷新上下文后重试。');
}
