import type { LensTools } from '../research-lens/launch';
import { useLayoutEffect } from 'react';
import { create } from 'zustand';
import type { View } from '../components/StudioHeader';
import type { InferenceOptions, InferenceResult, SynthesisNode, SynthesisRoute } from '../types';
import type { WorkflowDocument, WorkflowNode } from '../workflow/types';
import type { ExperimentMetadata, ExperimentRecord, ReviewedEdit } from '../workflow/experiment';
import type { ManualStockEntry } from '../workflow/materials';
import type { EvidenceBundle } from '../evidence/types';
import type { Atlas, Rules, Result } from '../scenarios/engine';

import type { SpatialModel } from '../spatial/model';
import { intranetRouteEnabled } from '../services/network';
import { bundledLocation, type ResearchSource } from './providers';

export type SceneCommand =
  | { type: 'highlight'; element: string | null }
  | { type: 'measure'; indices: [number, number] }
  | { type: 'style'; fill: boolean };
export type Scene = {
  smiles: string;
  model: SpatialModel;
  measurement: string;
  highlight: string | null;
  fill: boolean;
  apply: (cmd: SceneCommand) => void;
};

export const spaceLevels = {
  overview: '研究全景',
  molecule: '分子结构',
  routes: '合成路线',
  lab: '实验全景',
  equipment: '设备特写',
  evidence: '研究证据',
} as const;
export type SpaceLevel = keyof typeof spaceLevels;
export type SpaceCommand =
  | { type: 'level'; level: SpaceLevel }
  | { type: 'back' | 'reset' | 'focus' | 'split' | 'merge' | 'editDraft' }
  | { type: 'project' | 'route' | 'operation' | 'reaction' | 'molecule'; id: string };
export interface SpacePage {
  view: 'space';
  /** Explicitly supplied only for a writable equipment close-up. */
  formPage?: Extract<ToolPage, { view: 'workflow' }>;
  name: string;
  level: SpaceLevel;
  availableLevels?: readonly SpaceLevel[];
  projectId?: string;
  projects?: readonly { id: string; name: string }[];
  /** Zero-based spatial index. Only the visible label uses one-based numbering. */
  atom?: { index: number; element: string };
  smiles?: string;
  formula?: string;
  batchId?: string;
  result?: InferenceResult;
  routeId?: string;
  adoptedRouteId?: string;
  document?: WorkflowDocument;
  operations?: readonly WorkflowNode[];
  nodeId?: string;
  operationId?: string;
  reactionId?: string;
  bundle?: EvidenceBundle;
  split?: boolean;
  apply: (cmd: SpaceCommand) => void | string | null | Promise<void | string | null>;
}

/** A mission points at its retained records, never the most recent other draft. */
export interface SpaceTarget {
  batchId: string;
  resultId: string;
  routeId: string;
  draftId?: string;
}
export const useSpaceTarget = create<{ target?: SpaceTarget; clear: (target: SpaceTarget) => void }>(
  (set) => ({
    clear: (target) => set((state) => (state.target === target ? { target: undefined } : state)),
  }),
);

export function spaceOperations(page: SpacePage) {
  return page.operations ?? page.document?.nodes.filter((n) => n.data.kind === 'operation') ?? [];
}

export const catalogPreview = (id?: string) => !!id?.startsWith('catalog:');
export function projectCounts(page: SpacePage) {
  const rows = page.projects ?? [];
  const previews = rows.filter((row) => catalogPreview(row.id)).length;
  return { real: rows.length - previews, previews };
}

export type ToolPage =
  | SpacePage
  | {
      view: 'editor';
      name: string;
      smiles: string;
      raw: string;
      formula?: string;
      atoms?: number;
      bonds?: number;
      products: number;
      mode: 'draw' | 'smiles';
      options: InferenceOptions;
      ready: boolean;
      demo: boolean;
      localModel?: boolean;
      routePreference?: ResearchSource;
      start: () => Promise<void>;
    }
  | {
      view: 'routes';
      name: string;
      batch: string;
      result: InferenceResult;
      preview?: SynthesisRoute;
      selected?: string | null;
      comparison: string[];
      stress: boolean;
      ordered: SynthesisRoute[];
      listing?: {
        items: SynthesisRoute[];
        page: number;
        pages: number;
        total: number;
        query: string;
        filter: string;
        sort: string;
      };
      previewRoute: (id: string) => void;
      compare: (ids: string[]) => void;
      explore?: () => void;
      adopt: (id: string) => void;
      create: () => Promise<string | null>;
    }
  | {
      view: 'workflow';
      name: string;
      document: WorkflowDocument;
      step: number;
      selected?: string | null;
      stocks: Record<string, ManualStockEntry>;
      scene?: boolean;
      form?: {
        metadata: ExperimentMetadata;
        gallery: boolean;
        submit: (expected: ExperimentRecord, edit: ReviewedEdit) => string | null;
      };
      showLab?: (node?: string) => void;
      gotoStep: (n: 1 | 2 | 3) => void;
      locate: (id: string, field?: string) => void;
      apply: () => string | null;
      back: () => void;
    }
  | {
      view: 'strategy';
      name: string;
      atlas: Atlas;
      rules: Rules;
      result: Result;
      focus?: string;
      target: string;
      apply: (next: Rules, focus?: string) => void;
      scan: () => void;
    };
export type Scope = {
  lens?: LensTools;
  view: View;
  name: string;
  key: string;
  hint: string;
  page?: ToolPage;
  node?: SynthesisNode;
  scene?: Scene;
  measurement?: string;
  loading?: boolean;
};
export const names: Record<View, string> = {
  space: '科研空间',
  editor: '分子设计',
  routes: '路线探索',
  workflow: '实验编排',
  strategy: '研究推演',
};

// Keep the lazy workflow catalog out of the initial editor bundle.
export const isReview = (node?: WorkflowNode) => node?.data.operationCode === 'REVIEW-REACTION';
export const hasReview = (doc: WorkflowDocument) => doc.nodes.some(isReview);
export const editorSource = (p: Extract<ToolPage, { view: 'editor' }>) =>
  p.demo
    ? '内置演示'
    : p.localModel
      ? bundledLocation() + '逆合成模型'
      : intranetRouteEnabled()
        ? '内网路线服务'
        : '已配置的逆合成接口';
export const usesReference = (result: Pick<InferenceResult, 'routes' | 'model' | 'source'>) =>
  result.source === 'api' && (!!result.model?.stock || result.routes.some((route) => !!route.model));
export const reviewsRoute = (result: InferenceResult, route?: SynthesisRoute) =>
  result.source === 'api' && !!(result.model?.stock || route?.model);
export const coverageLabel = (route: SynthesisRoute) =>
  route.availability + '%' + (route.model ? '（' + route.model.matched + '/' + route.model.total + '）' : '');
export const predictionNote = '模型预测未经实验验证，评分仅用于排序。';
export const coverageNote = '参考库命中率按起始结构统计，实际库存未知。';

interface Bridge {
  lens?:LensTools;
  open: boolean;
  launch: number;
  seed?: string;
  formLaunch?: boolean;
  showForm: () => void;
  submitted?: { text: string; key: string };
  pages: Partial<Record<View, ToolPage>>;
  selection?: { route: SynthesisRoute; node: SynthesisNode };
  scene?: Scene;
  show: (seed?: string) => void;
  ask: (text: string) => void;
  hide: () => void;
}

export const useAssistant = create<Bridge>((set, get) => ({
  open: false,
  launch: 0,
  pages: {},
  show: (seed) => set((s) => ({ open: true, launch: s.launch + 1, seed, submitted: undefined, formLaunch: false })),
  showForm: () => set((s) => ({ open: true, launch: s.launch + 1, formLaunch: true, seed: undefined, submitted: undefined })),
  ask: (text) => {
    const scope = scopeFor('space', false, get());
    if (!text.trim() || (!scope.page && !scope.lens)) return get().show(text);
    set((s) => ({
      open: true,
      launch: s.launch + 1,
      seed: undefined,
      formLaunch: false,
      submitted: { text: text.trim(), key: scope.key },
    }));
  },
  hide: () => set({ open: false, formLaunch: false, seed: undefined, submitted: undefined }),
}));

// Each workspace publishes a read-only view of its actual state and a short
// list of explicit UI capabilities. Nothing is fetched or serialized here.
export function useAssistantPage(page: ToolPage, active = true) {
  useLayoutEffect(() => {
    if (!active) return;
    useAssistant.setState((s) => ({ pages: { ...s.pages, [page.view]: page } }));
    return () => {
      const live = useAssistant.getState();
      if (live.pages[page.view] === page)
        useAssistant.setState({ pages: { ...live.pages, [page.view]: undefined } });
    };
  }, [page, active]);
}
export function useRouteSelection(route: SynthesisRoute, node: SynthesisNode | undefined, enabled: boolean) {
  useLayoutEffect(() => {
    if (!enabled || !node) return;
    const selection = { route, node };
    useAssistant.setState({ selection });
    return () => {
      if (useAssistant.getState().selection === selection) useAssistant.setState({ selection: undefined });
    };
  }, [route, node, enabled]);
}
export function useSpatialTools(scene: Scene | undefined) {
  useLayoutEffect(() => {
    if (!scene) return;
    useAssistant.setState({ scene });
    return () => {
      if (useAssistant.getState().scene === scene) useAssistant.setState({ scene: undefined });
    };
  }, [scene]);
}

// A recalculated conformer can have different coordinates for the same SMILES.
const modelIds = new WeakMap<SpatialModel, number>();
let revision = 0;
export function modelId(model: SpatialModel) {
  if (!modelIds.has(model)) modelIds.set(model, ++revision);
  return modelIds.get(model);
}

const keyOf = (...parts: unknown[]) => JSON.stringify(parts);
export function scopeFor(view: View, loading: boolean, b: Bridge): Scope {
  if(b.lens) return {view:'space',lens:b.lens,key:b.lens.key,name:b.lens.title,hint:b.lens.hint};
  const page = b.pages[view];
  if (!page || (loading && page.view !== 'space')) {
    const name = loading ? '正在推理' : view === 'routes' ? '还没有候选路线' : '工作区准备中';
    return { view, name, key: keyOf(view, name), hint: names[view], loading };
  }
  const { name } = page;
  switch (page.view) {
    case 'space': {
      const route = page.result?.routes.find((r) => r.id === page.routeId);
      const stations = spaceOperations(page);
      const index = stations.findIndex((n) => n.id === page.operationId);
      const station = index >= 0 ? stations[index] : undefined;
      const step = route?.reactions.find((r) => r.id === page.reactionId);
      const node = route?.nodes.find((n) => n.id === page.nodeId);
      const project = page.projects?.find((n) => n.id === page.projectId);
      const caption = {
        overview: project ? (catalogPreview(project.id) ? '设备预览 · ' : '') + project.name : '',
        molecule: page.atom
          ? page.atom.element + ' · ' + (page.atom.index + 1)
          : (node?.name ?? page.formula),
        routes: route?.name,
        lab: station?.data.operationName ?? page.document?.name,
        equipment: station
          ? String(index + 1).padStart(2, '0') + ' ' + station.data.operationName
          : undefined,
        evidence: step?.name ?? station?.data.operationName,
      }[page.level];
      return {
        view,
        name,
        page,
        node,
        loading,
        hint: [spaceLevels[page.level], caption, loading ? '推理进行中' : ''].filter(Boolean).join(' · '),
        key: keyOf(
          view,
          name,
          page.level,
          page.availableLevels,
          page.projectId,
          page.smiles,
          page.atom?.element,
          page.atom?.index,
          page.batchId,
          page.result?.id,
          page.result?.source,
          page.routeId,
          page.adoptedRouteId,
          page.document?.id,
          page.document?.updatedAt,
          page.nodeId,
          page.operationId,
          page.reactionId,
          page.split,
          page.projects?.map((p) => [p.id, p.name]),
          page.result?.routes.map((r) => r.id),
          stations.map((n) => [n.id, n.data.reactionId]),
          page.bundle && [
            page.bundle.resultId,
            page.bundle.routeId,
            page.bundle.steps.map((s) => [s.reactionId, s.retrievedAt, s.state]),
          ],
        ),
      };
    }
    case 'editor': {
      const scene = page.smiles === b.scene?.smiles ? b.scene : undefined;
      const measurement = scene?.measurement;
      return {
        view,
        name,
        page,
        scene,
        measurement,
        key: keyOf(
          view,
          page.raw,
          page.options,
          page.mode,
          page.ready,
          page.demo,
          page.localModel,
          page.routePreference,
          measurement || '',
        ),
        hint: [page.formula, measurement || (page.mode === 'draw' ? '绘图画布' : 'SMILES')]
          .filter(Boolean)
          .join(' · '),
      };
    }
    case 'routes': {
      const node = b.selection?.route === page.preview ? b.selection?.node : undefined;
      const list = page.listing;
      const visible = list && [list.query, list.filter, list.sort, list.page, list.items.map((r) => r.id)];
      return {
        view,
        name,
        page,
        node,
        key: keyOf(
          view,
          page.batch,
          page.result.id,
          page.result.source,
          page.result.model?.stock,
          page.preview?.id,
          page.selected,
          page.stress,
          page.comparison,
          node?.id,
          page.ordered.map((r) => r.id),
          visible,
        ),
        hint: page.stress ? '压力测试' : (node?.name ?? page.preview?.name ?? '候选列表'),
      };
    }
    case 'workflow': {
      const doc = page.document;
      const selected = doc.nodes.find((n) => n.id === page.selected);
      return {
        view,
        name,
        page,
        key: keyOf(
          view,
          doc.id,
          doc.updatedAt,
          Object.entries(page.stocks).map(([k, v]) => [k, v.updatedAt, v.unit, v.available]),
          page.step,
          page.scene,
          page.selected,
          doc.route?.provenance?.batchId,
          doc.route?.routeId,
        ),
        hint:
          page.step === 3
            ? '物料核对'
            : page.step === 1
              ? '基本信息'
              : page.scene
                ? (isReview(selected) || (selected?.data.kind !== 'operation' && hasReview(doc))
                    ? '三维评审 · '
                    : '三维实验台 · ') + (selected?.data.operationName ?? '操作')
                : selected?.data.operationName || doc.route?.routeName || '流程与参数',
      };
    }
    case 'strategy':
      return {
        view,
        name,
        page,
        key: keyOf(
          view,
          page.atlas.groups.map((g) => [g.target.id, g.target.resultId]),
          page.rules,
          page.focus,
          page.target,
        ),
        hint: page.atlas.groups.length + ' 个目标 · ' + page.result.combinations + ' 种组合',
      };
  }
}
