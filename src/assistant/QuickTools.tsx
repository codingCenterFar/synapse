import { useLayoutEffect, useMemo } from 'react';
import {
  Box,
  ArrowUpRight,
  GitCompare,
  GitBranch,
  FlaskConical,
  Boxes,
  Radar,
  ScanSearch,
  Route,
  Atom,
  Orbit,
  Ruler,
  ListChecks,
  Bookmark,
  Layers,
} from 'lucide-react';
import { elementStyle } from '../spatial/model';
import { hasReview, usesReference, type Scope, type Scene } from './bridge';

export function ElementBar({ scene, onPick }: { scene: Scene; onPick: (element: string | null) => void }) {
  const items = useMemo(() => {
    const counts = new Map<string, number>();
    for (const atom of scene.model.atoms) counts.set(atom.element, (counts.get(atom.element) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [scene.model]);
  return (
    <div className="ai-elements" role="group" aria-label="在三维观察器中高亮元素">
      <span>
        <Box size={13} />
        3D
      </span>
      {items.map(([element, count]) => (
        <button
          type="button"
          key={element}
          onClick={() => onPick(scene.highlight === element ? null : element)}
          title={'在模型中高亮 ' + count + ' 个 ' + element + ' 原子'}
          aria-pressed={scene.highlight === element}
          aria-label={'在模型中高亮 ' + element}
        >
          <i style={{ backgroundColor: elementStyle(element).color }} />
          {element}
          <span>{count}</span>
        </button>
      ))}
    </div>
  );
}

type Tool = [string, string, typeof Atom];
export function quickTools(scope: Scope) {
  const p = scope.page;
  const items: Tool[] = [];
  if (scope.lens)
    return scope.lens.suggestions.map(
      (q, i): Tool => [
        scope.lens?.submit
          ? (['分支对比', '实验依据', '调整方向'][i] ?? '提问')
          : /版本/.test(q)
            ? i === 0
              ? '节点来源'
              : '回看版本'
            : (['当前差异', '关联证据', '研究分支'][i] ?? '提问'),
        q,
        [GitCompare, ScanSearch, GitBranch][i] ?? Orbit,
      ],
    );
  if (p?.view === 'space') {
    items.push(['空间导航', '当前在哪一层？', Orbit], ['研究项目', '列出研究项目', Boxes]);
    if (p.level === 'molecule' && p.atom) items.push(['选中原子', '解释选中原子', Atom]);
    if (p.smiles) items.push(['当前分子', '解读当前分子', Atom]);
    if (p.result?.routes.length) items.push(['候选路线', '比较当前候选路线', GitCompare]);
    if (p.operations?.length || p.document?.nodes.length) items.push(['操作定位', '列出实验操作', Box]);
    if (p.operationId) items.push(['设备特写', '聚焦当前设备', ScanSearch]);
    if (p.routeId) items.push(['证据缺口', '哪些反应缺少依据？', ListChecks]);
    if (p.level !== 'overview') items.push(['返回上一层', '返回上一层', Layers]);
    return items;
  }
  if (p?.view === 'editor') {
    items.push(['结构摘要', '解读当前分子', Atom]);
    if (scope.scene) {
      items.push(
        ['构象测距', scope.measurement ? '解读所选原子和测距' : '如何测距？', Ruler],
        ['三维视图', scope.scene.fill ? '换成球棍模型' : '切换到填充示意', Orbit],
      );
    }
    items.push(['路线规划', '找出最短路线，带我建实验草稿', Route]);
    if (p.localModel) items.push(['推理来源', '当前推理来源是什么？', ScanSearch]);
  }
  if (p?.view === 'routes') {
    if (scope.node) items.push(['分子节点', '这个节点有什么作用？', Atom]);
    if (!p.stress && usesReference(p.result))
      items.push(['参考库命中率', '当前预览路线的参考库命中率是多少？', ScanSearch]);
    items.push(
      ['比较候选', '比较这些候选', GitCompare],
      ['路线筛选', '哪条路线最短？', GitBranch],
      ['实验交接', p.selected ? '根据已采用路线创建实验' : '采用当前预览路线', FlaskConical],
      ['前体分析', '哪些前体最关键？', ScanSearch],
    );
  }
  if (p?.view === 'workflow') {
    items.push(
      ['智能填表', '帮我填写当前表单', ListChecks],
      ['实验溯源', '当前实验关联了哪条路线？', Bookmark],
      ['草稿检查', '检查流程和缺失参数', ListChecks],
      ['物料核对', '哪些物料还要核对？', Boxes],
    );
    if (hasReview(p.document)) items.push(['三维评审', '在三维评审中选择节点', Box]);
    else if (p.document.nodes.some((n) => n.data.kind === 'operation'))
      items.push(['三维实验台', '在三维实验台选择操作', Box]);
    if (!p.document.nodes.length && p.document.route?.provenance?.source !== 'api')
      items.push(['流程模板', '载入纯化参考流程', Layers]);
  }
  if (p?.view === 'strategy') {
    items.push(['结果解读', '解释当前推演', Radar], ['依赖分析', '哪些前体最关键？', ScanSearch]);
    if (p.focus)
      items.push(['限制外购', '如果它不能外购呢？', Boxes], ['排除前体', '全程排除它呢？', GitBranch]);
  }
  items.push(['使用指南', '从分子到实验怎么走？', Route]);
  return items;
}

export function ToolList({
  items,
  onChoose,
  index,
}: {
  items: Tool[];
  onChoose: (q: string) => void;
  index: number;
}) {
  useLayoutEffect(() => {
    document.getElementById('ai-skill-' + index)?.scrollIntoView({ block: 'nearest' });
  }, [index]);
  return (
    <div className="ai-tools" id="ai-tool-list" aria-label="快捷提问" role="listbox">
      {items.map(([name, q, Icon], i) => (
        <button
          key={name}
          type="button"
          role="option"
          id={'ai-skill-' + i}
          aria-selected={index === i}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => onChoose(q)}
        >
          <Icon size={16} />
          <strong>{name}</strong>
          <span>{q}</span>
          <ArrowUpRight size={13} />
        </button>
      ))}
    </div>
  );
}

// Mobile browsers may resize only the visual viewport while the keyboard is open.
export function useKeyboardViewport(active: boolean, panel: HTMLElement | null) {
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    if (!active || !panel || !viewport) return;
    const resize = () => {
      if (viewport.scale !== 1) return;
      const inset = window.innerWidth <= 510 || viewport.height < 520 ? 0 : 14;
      panel.style.top = viewport.offsetTop + inset + 'px';
      panel.style.height = Math.max(180, viewport.height - inset * 2) + 'px';
      panel.style.bottom = 'auto';
      panel.dataset.short = String(viewport.height < 535);
    };
    resize();
    viewport.addEventListener('resize', resize);
    viewport.addEventListener('scroll', resize);
    return () => {
      viewport.removeEventListener('resize', resize);
      viewport.removeEventListener('scroll', resize);
      panel.style.removeProperty('top');
      panel.style.removeProperty('height');
      panel.style.removeProperty('bottom');
      delete panel.dataset.short;
    };
  }, [active, panel]);
}
