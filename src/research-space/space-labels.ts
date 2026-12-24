import type { SpaceLevel } from '../assistant/bridge';
import type { Panel } from './Panels';
import type { resolve } from './navigation';

export type SpaceResolved = ReturnType<typeof resolve>;

export const SPACE_LEVEL_ORDER: SpaceLevel[] = [
  'overview',
  'molecule',
  'routes',
  'lab',
  'equipment',
  'evidence',
];

export const SPACE_ENGLISH_TITLE: Record<SpaceLevel, string> = {
  overview: 'RESEARCH ATLAS',
  molecule: 'MOLECULAR STRUCTURE',
  routes: 'SYNTHESIS PATHWAYS',
  lab: 'EXPERIMENT MAP',
  equipment: 'INSTRUMENT VIEW',
  evidence: 'EVIDENCE',
};

export const padTwo = (n: number) => String(n).padStart(2, '0');

export function nextActionLabel(level: SpaceLevel, s: SpaceResolved, branch: boolean, review: boolean): string {
  switch (level) {
    case 'overview':
      return s.project?.kind === 'target' ? '探索分子' : s.fromLibrary ? '打开仪器图鉴' : '进入实验';
    case 'molecule':
      return branch ? '从此分子继续' : s.route ? '展开路线' : '推理路线';
    case 'routes':
      return s.doc ? '进入实验' : s.reaction && s.result?.source === 'api' ? '查看证据' : '关联实验';
    case 'lab':
      return s.op ? (review ? '聚焦结构' : '聚焦设备') : '编辑实验';
    case 'equipment':
      return '查看依据';
    case 'evidence':
      return '查阅来源';
  }
}

export function secondaryLabel(level: SpaceLevel): string {
  switch (level) {
    case 'overview':
      return '研究目录';
    case 'molecule':
      return '更换目标';
    case 'routes':
      return '路线与反应';
    case 'lab':
      return '操作列表';
    case 'equipment':
      return '操作参数';
    case 'evidence':
      return '证据详情';
  }
}

export function secondaryPanelFor(level: SpaceLevel): Panel {
  switch (level) {
    case 'overview':
      return 'projects';
    case 'molecule':
      return 'target';
    case 'routes':
      return 'routes';
    case 'lab':
      return 'projects';
    case 'equipment':
      return 'parameters';
    case 'evidence':
      return 'evidence';
  }
}

export function searchPlaceholderFor(level: SpaceLevel): string {
  switch (level) {
    case 'overview':
      return '有哪些研究项目？';
    case 'equipment':
      return '说明当前设备';
    case 'routes':
      return '比较候选路线';
    case 'evidence':
      return '哪些反应缺少依据？';
    case 'lab':
      return '列出实验操作';
    case 'molecule':
      return '解读当前分子';
  }
}
