import { lazy, Suspense, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Box,
  Check,
  ChevronRight,
  Lock,
  Network,
  PackageCheck,
  Radar,
  ShieldCheck,
  Unlink2,
} from 'lucide-react';
import { MoleculeView } from '../components/MoleculeView';
import { InspectMolecule } from '../spatial/InspectMolecule';
import {
  routeProfileKey,
  scopes,
  type Atlas,
  type Mode,
  type PortfolioChemistryIntel,
  type Result,
  type Rules,
  type Substance,
} from './engine';

const Thumbnail = lazy(() => import('../spatial/Thumbnail'));

function Structure({ smiles }: { smiles: string }) {
  return (
    <Suspense fallback={<MoleculeView width={174} height={100} smiles={smiles} suppressChiralText />}>
      <Thumbnail smiles={smiles} />
    </Suspense>
  );
}

const layouts = [
  [],
  [[0.82, 0.5]],
  [
    [0.165, 0.24],
    [0.835, 0.76],
  ],
  [
    [0.165, 0.235],
    [0.835, 0.5],
    [0.165, 0.765],
  ],
  [
    [0.165, 0.235],
    [0.835, 0.235],
    [0.165, 0.765],
    [0.835, 0.765],
  ],
];
const smallLayouts = [
  [],
  [[0.5, 0.156]],
  [
    [0.5, 0.156],
    [0.5, 0.844],
  ],
  [
    [0.245, 0.156],
    [0.755, 0.156],
    [0.5, 0.844],
  ],
  [
    [0.245, 0.156],
    [0.755, 0.156],
    [0.245, 0.844],
    [0.755, 0.844],
  ],
];

type MapProps = {
  atlas: Atlas;
  focus?: Substance;
  current?: Mode;
  result: Result;
  rules: Rules;
  intel?: PortfolioChemistryIntel | null;
  target: string;
  setFocus: (key: string) => void;
  setTarget: (id: string) => void;
  setMode: (mode: Mode | null) => void;
};

interface MeasuredPorts {
  width: number;
  height: number;
  left: Record<string, { x: number; y: number }>;
  right: Record<string, { x: number; y: number }>;
}

export function DependencyMap({
  atlas,
  focus,
  current,
  result,
  rules,
  intel,
  target,
  setFocus,
  setTarget,
  setMode,
}: MapProps) {
  const [viewMode, setViewMode] = useState<'global' | 'focus'>('global');
  const [hovered, setHovered] = useState<{ kind: 'sub' | 'target'; id: string } | null>(null);

  const mapHostRef = useRef<HTMLDivElement>(null);
  const leftScrollRef = useRef<HTMLDivElement>(null);
  const rightScrollRef = useRef<HTMLDivElement>(null);
  const subRefs = useRef(new Map<string, HTMLButtonElement>());
  const targetRefs = useRef(new Map<string, HTMLButtonElement>());
  const [ports, setPorts] = useState<MeasuredPorts>({ width: 0, height: 0, left: {}, right: {} });

  const conditionByKey = useMemo(
    () => new Map(rules.conditions.map((c) => [c.key, c.mode])),
    [rules.conditions],
  );

  // Select top 7 highest-leverage precursors so every card fits comfortably without clipping
  const topSubstances = useMemo(() => {
    const activePlanKeys = new Set<string>();
    for (const c of result.plan?.routes ?? []) {
      for (const k of c.starting) activePlanKeys.add(k);
    }
    const sorted = [...atlas.substances].sort((a, b) => {
      const ca = conditionByKey.has(a.key) ? 1 : 0;
      const cb = conditionByKey.has(b.key) ? 1 : 0;
      const fa = focus?.key === a.key ? 1 : 0;
      const fb = focus?.key === b.key ? 1 : 0;
      const pa = activePlanKeys.has(a.key) ? 1 : 0;
      const pb = activePlanKeys.has(b.key) ? 1 : 0;
      return (
        cb - ca ||
        b.targets - a.targets ||
        pb - pa ||
        b.uses - a.uses ||
        fb - fa ||
        b.essential - a.essential
      );
    });
    const picked = sorted.slice(0, 7);
    if (focus && !picked.some((s) => s.key === focus.key)) {
      picked[picked.length - 1] = focus;
    }
    return picked;
  }, [atlas.substances, conditionByKey, focus, result.plan]);

  const planRouteByTarget = useMemo(() => {
    const map = new Map<string, Result['groups'][number]['options'][number]>();
    for (const c of result.plan?.routes ?? []) map.set(c.target, c);
    return map;
  }, [result.plan]);

  // Measure exact rendered socket positions so every Bezier fiber snaps pixel-perfectly to its card port
  const measurePorts = useCallback(() => {
    const host = mapHostRef.current;
    if (!host) return;
    const hr = host.getBoundingClientRect();
    if (hr.width < 10 || hr.height < 10) return;

    const left: Record<string, { x: number; y: number }> = {};
    for (const s of topSubstances) {
      const el = subRefs.current.get(s.key);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      left[s.key] = {
        x: Math.round((r.right - hr.left) * 10) / 10,
        y: Math.round((r.top + r.height / 2 - hr.top) * 10) / 10,
      };
    }

    const right: Record<string, { x: number; y: number }> = {};
    for (const g of result.groups) {
      const el = targetRefs.current.get(g.target.id);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      right[g.target.id] = {
        x: Math.round((r.left - hr.left) * 10) / 10,
        y: Math.round((r.top + r.height / 2 - hr.top) * 10) / 10,
      };
    }

    setPorts({ width: hr.width, height: hr.height, left, right });
  }, [topSubstances, result.groups]);

  useLayoutEffect(() => {
    if (viewMode !== 'global') return;
    measurePorts();
    const raf = requestAnimationFrame(measurePorts);
    const host = mapHostRef.current;
    const ro = host && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measurePorts) : null;
    if (ro && host) ro.observe(host);
    const lEl = leftScrollRef.current;
    const rEl = rightScrollRef.current;
    lEl?.addEventListener('scroll', measurePorts, { passive: true });
    rEl?.addEventListener('scroll', measurePorts, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
      lEl?.removeEventListener('scroll', measurePorts);
      rEl?.removeEventListener('scroll', measurePorts);
    };
  }, [viewMode, measurePorts]);

  const nodes = result.groups.map((group) => {
    const uses = focus ? group.options.filter((c) => c.uses.has(focus.key)).length : 0;
    const asInput = focus ? group.options.filter((c) => c.starting.has(focus.key)).length : 0;
    const blocked = group.passing.length === 0;
    const reduced = group.passing.length < group.options.length;
    const hit = current === 'buy' ? asInput : current === 'exclude' ? uses : 0;
    const color = blocked ? 'blocked' : reduced ? 'reduced' : 'normal';
    return { group, uses, asInput, hit, color };
  });

  const focusStockVerified =
    focus && intel && intel.stockCatalogSize > 0 ? intel.stockVerifiedKeys.has(focus.key) : null;

  // Build pixel-accurate optical fiber geometries + port highlights
  const globalEdges = useMemo(() => {
    if (ports.width < 10 || ports.height < 10) return [];
    const items: {
      id: string;
      subKey: string;
      targetId: string;
      d: string;
      p1: { x: number; y: number };
      p2: { x: number; y: number };
      tone: 'excluded' | 'buy' | 'stocked' | 'winning' | 'hub' | 'normal';
      highlighted: boolean;
      dimmed: boolean;
      pulse: boolean;
    }[] = [];

    const hasHover = Boolean(hovered);
    for (const s of topSubstances) {
      const p1 = ports.left[s.key];
      if (!p1) continue;
      const cond = conditionByKey.get(s.key);
      const isFocusSub = focus?.key === s.key;

      for (const g of result.groups) {
        const touches = g.options.some((c) => c.uses.has(s.key));
        if (!touches) continue;
        const p2 = ports.right[g.target.id];
        if (!p2 || p2.x <= p1.x + 8) continue;

        const winning = planRouteByTarget.get(g.target.id);
        const inWinning = Boolean(winning && winning.uses.has(s.key));
        const dx = Math.max(32, (p2.x - p1.x) * 0.46);
        const d = `M ${p1.x} ${p1.y} C ${p1.x + dx} ${p1.y}, ${p2.x - dx} ${p2.y}, ${p2.x} ${p2.y}`;

        const tone: (typeof items)[number]['tone'] =
          cond === 'exclude'
            ? 'excluded'
            : cond === 'buy'
              ? 'buy'
              : cond === 'stock'
                ? 'stocked'
                : inWinning
                  ? 'winning'
                  : s.targets >= 2
                    ? 'hub'
                    : 'normal';

        const isHoverMatch =
          hovered?.kind === 'sub'
            ? hovered.id === s.key
            : hovered?.kind === 'target'
              ? hovered.id === g.target.id
              : false;

        const highlighted = hasHover ? isHoverMatch : isFocusSub || Boolean(cond);
        const dimmed = hasHover
          ? !isHoverMatch
          : Boolean(focus) && !isFocusSub && !inWinning && !cond;
        const pulse =
          isHoverMatch ||
          (!hasHover && (isFocusSub || cond === 'stock' || (inWinning && s.targets >= 2)));

        items.push({
          id: `${s.key}->${g.target.id}`,
          subKey: s.key,
          targetId: g.target.id,
          d,
          p1,
          p2,
          tone,
          highlighted,
          dimmed,
          pulse,
        });
      }
    }

    // Paint dimmed edges first and highlighted/pulsing edges on top
    return items.sort(
      (a, b) =>
        Number(a.highlighted) - Number(b.highlighted) || Number(b.dimmed) - Number(a.dimmed),
    );
  }, [ports, topSubstances, result.groups, conditionByKey, focus, planRouteByTarget, hovered]);

  const key = JSON.stringify([focus?.key, current, rules.limit, rules.conditions, rules.pins]);
  const size = nodes.length;
  const cx = size === 1 ? 0.27 : 0.5;
  const cy = size === 1 ? 0.685 : 0.5;

  return (
    <div className="sim-map-panel">
      <div className="sim-map-head">
        <div className="sim-map-title-group">
          <span className="sim-live" />
          <strong>
            {viewMode === 'global' ? '全局多前体 ↔ 多目标耦合网络' : '单分子聚焦冲击图'}
          </strong>
          <div className="sim-segment sim-map-switch" role="tablist" aria-label="依赖图视角">
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'global'}
              aria-pressed={viewMode === 'global'}
              onClick={() => setViewMode('global')}
            >
              <Network size={12} />
              全局总览
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'focus'}
              aria-pressed={viewMode === 'focus'}
              onClick={() => setViewMode('focus')}
            >
              <Radar size={12} />
              单分子冲击
            </button>
          </div>
        </div>
        <div className="sim-map-key">
          <span>匹配 / 胜出流</span>
          <span>部分排除</span>
          <span>无候选</span>
        </div>
      </div>

      {viewMode === 'global' ? (
        <div
          className="sim-global-map"
          ref={mapHostRef}
          role="region"
          aria-label="多前体到多目标全局供应耦合总览"
        >
          {/* Pixel-accurate full-stage SVG optical fiber layer */}
          {ports.width > 0 && ports.height > 0 && (
            <svg
              className="sim-global-svg-overlay"
              viewBox={`0 0 ${ports.width} ${ports.height}`}
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              {globalEdges.map((edge) => (
                <g
                  key={edge.id}
                  className={[
                    'sim-g-fiber',
                    `tone-${edge.tone}`,
                    edge.highlighted && 'is-focus',
                    edge.dimmed && 'is-dim',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                >
                  {!edge.dimmed && <path d={edge.d} className="sim-g-edge-halo" />}
                  <path d={edge.d} className="sim-g-edge" />
                  {edge.pulse && !edge.dimmed && (
                    <path d={edge.d} pathLength={1} className="sim-g-edge-pulse" />
                  )}
                  <circle cx={edge.p1.x} cy={edge.p1.y} r={edge.highlighted ? 3.4 : 2.3} className="sim-g-port-dot" />
                  <circle cx={edge.p2.x} cy={edge.p2.y} r={edge.highlighted ? 3.4 : 2.3} className="sim-g-port-dot" />
                </g>
              ))}
            </svg>
          )}

          <div className="sim-global-col left">
            <div className="sim-global-col-head">
              <span>高频 / 共用前体（{topSubstances.length}/{atlas.substances.length}）</span>
              <small>悬停聚光 · 点击策略</small>
            </div>
            <div className="sim-global-rows" ref={leftScrollRef}>
              {topSubstances.map((s) => {
                const cond = conditionByKey.get(s.key);
                const isSelected = focus?.key === s.key;
                const isHovered = hovered?.kind === 'sub' && hovered.id === s.key;
                const inStock =
                  intel && intel.stockCatalogSize > 0
                    ? intel.stockVerifiedKeys.has(s.key)
                    : null;
                return (
                  <button
                    key={s.key}
                    ref={(el) => {
                      if (el) subRefs.current.set(s.key, el);
                      else subRefs.current.delete(s.key);
                    }}
                    type="button"
                    className={[
                      'sim-g-sub',
                      isSelected && 'is-focus',
                      isHovered && 'is-hover',
                      s.targets >= 2 && 'is-shared',
                      cond && `mode-${cond}`,
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    aria-pressed={isSelected}
                    title={`${s.name}（${s.smiles}）· 涉及 ${s.targets} 目标 / ${s.uses} 条路线`}
                    onMouseEnter={() => setHovered({ kind: 'sub', id: s.key })}
                    onMouseLeave={() => setHovered((cur) => (cur?.id === s.key ? null : cur))}
                    onClick={() => setFocus(s.key)}
                    onDoubleClick={() => {
                      setFocus(s.key);
                      setViewMode('focus');
                    }}
                  >
                    <span className="sim-g-sub-thumb" aria-hidden="true">
                      <MoleculeView smiles={s.smiles} width={44} height={28} suppressChiralText />
                    </span>
                    <div className="sim-g-sub-main">
                      <strong>{s.name}</strong>
                      <small>
                        {s.targets >= 2 ? `共用 ${s.targets} 目标` : `${s.uses} 条路线`}
                        {s.essential > 0 ? ` · ${s.essential} 必经` : ''}
                      </small>
                    </div>
                    <div className="sim-g-sub-tags">
                      {cond ? (
                        <em className={`sim-g-badge mode-${cond}`}>{scopes[cond]}</em>
                      ) : inStock !== null ? (
                        <em className={`sim-g-badge ${inStock ? 'stock-ok' : 'stock-miss'}`}>
                          {inStock ? '标准库' : '非标'}
                        </em>
                      ) : null}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="sim-global-channel" aria-hidden="true">
            <span className="sim-channel-axis" />
          </div>

          <div className="sim-global-col right">
            <div className="sim-global-col-head">
              <span>研究目标（{result.groups.length}）</span>
              <small>点击查看候选明细</small>
            </div>
            <div className="sim-global-targets" ref={rightScrollRef}>
              {nodes.map(({ group, color }) => {
                const t = group.target;
                const winning = planRouteByTarget.get(t.id);
                const displayCandidate = winning ?? group.passing[0];
                const prof =
                  displayCandidate && intel
                    ? intel.routeProfiles[routeProfileKey(t.id, displayCandidate.route.id)]
                    : null;
                const lock = rules.pins.some((p) => p.target === t.id);
                const active = target === t.id;
                const isHovered = hovered?.kind === 'target' && hovered.id === t.id;
                return (
                  <button
                    key={t.id}
                    ref={(el) => {
                      if (el) targetRefs.current.set(t.id, el);
                      else targetRefs.current.delete(t.id);
                    }}
                    type="button"
                    className={`sim-g-target ${color} ${active ? 'is-active' : ''} ${isHovered ? 'is-hover' : ''}`}
                    aria-pressed={active}
                    onMouseEnter={() => setHovered({ kind: 'target', id: t.id })}
                    onMouseLeave={() => setHovered((cur) => (cur?.id === t.id ? null : cur))}
                    onClick={() => setTarget(t.id)}
                  >
                    <div className="sim-g-target-top">
                      <span className="sim-g-target-name">
                        {lock && <Lock size={12} />}
                        <strong>{t.name}</strong>
                      </span>
                      <span className="sim-g-target-ratio">
                        {group.passing.length}/{group.options.length}
                      </span>
                    </div>
                    <div className="sim-g-target-body">
                      <span className="sim-g-thumb">
                        <Structure smiles={t.smiles} />
                      </span>
                      <div className="sim-g-target-meta">
                        <span
                          className="sim-g-route-name"
                          title={displayCandidate?.route.name ?? '当前无匹配候选'}
                        >
                          {winning
                            ? winning.route.name
                            : displayCandidate
                              ? `${displayCandidate.route.name}（待他项解阻）`
                              : '当前无匹配候选'}
                        </span>
                        <div className="sim-g-cmc-chips">
                          {displayCandidate && <em>{displayCandidate.route.steps} 步</em>}
                          {prof && prof.hardBottlenecks > 0 ? (
                            <em className="risk-hot" title={prof.riskDetails.join('；')}>
                              <AlertTriangle size={10} />
                              {prof.riskTags[0] ?? `${prof.hardBottlenecks} 瓶颈`}
                            </em>
                          ) : prof && prof.patentCoverage > 0 ? (
                            <em className="risk-ok">
                              <ShieldCheck size={10} />
                              专利 {prof.patentCoverage}%
                            </em>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : (
        <div className={'sim-map sim-map-' + size}>
          <div className="sim-rings" aria-hidden="true">
            <svg viewBox="0 0 440 440" fill="none">
              <circle cx="220" cy="220" r="205" stroke="currentColor" strokeDasharray="1 8" />
              <circle cx="220" cy="220" r="163" stroke="currentColor" opacity=".55" />
              <circle cx="220" cy="220" r="186" stroke="currentColor" strokeDasharray="21 125" strokeWidth="2" />
              {Array.from({ length: 72 }, (_, i) => (
                <path
                  key={i}
                  transform={`rotate(${i * 5} 220 220)`}
                  d={i % 6 ? 'M220 44v5' : 'M220 36v14'}
                  stroke="currentColor"
                />
              ))}
            </svg>
          </div>
          <div className="sim-hub" data-condition={current ?? 'clear'}>
            {focus ? (
              <>
                <div className="sim-hub-model" key={focus.key}>
                  <Structure smiles={focus.smiles} />
                </div>
                <strong title={focus.name}>{focus.name}</strong>
                <small>
                  {focus.uses} 条涉及 · {focus.starts} 条用作起点
                </small>
                {focusStockVerified !== null && (
                  <span className={`sim-hub-stock ${focusStockVerified ? 'hit' : 'miss'}`}>
                    {focusStockVerified ? 'PaRoutes 标准库命中' : '未命中 PaRoutes 库'}
                  </span>
                )}
                <InspectMolecule name={focus.name} smiles={focus.smiles} label="放大观察" />
              </>
            ) : (
              <>
                <Box size={38} />
                <strong>没有可分析的前体</strong>
              </>
            )}
          </div>
          {[false, true].map((mobile) => (
            <svg
              aria-hidden="true"
              className={'sim-arcs ' + (mobile ? 'compact' : 'wide')}
              key={String(mobile) + key}
              viewBox="0 0 1000 600"
              preserveAspectRatio="none"
            >
              {nodes.map(({ uses, group, hit }, i) => {
                const [x, y] = (mobile ? smallLayouts : layouts)[size][i];
                const u = mobile ? 500 : cx * 1000,
                  v = mobile ? cy * 600 : 300;
                const d = mobile
                  ? `M${u} ${v} C ${u} ${600 * y + (y < 0.5 ? 45 : -45)}, ${x * 1000} ${v}, ${x * 1000} ${600 * y}`
                  : `M${u} ${v} C ${(1000 * x + u) * 0.5} ${v}, ${(1000 * x + u) * 0.5} ${y * 600}, ${x * 1000} ${y * 600}`;
                return uses ? (
                  <g key={group.target.id} className={hit ? 'hit' : current === 'stock' ? 'stocked' : 'depends'}>
                    <path d={d} className="sim-link-halo" />
                    <path d={d} className="sim-link" pathLength="1" />
                    <path d={d} className="sim-trace" pathLength="1" />
                  </g>
                ) : null;
              })}
            </svg>
          ))}
          {nodes.map(({ group, uses, asInput, color }, i) => {
            const [x, y] = layouts[size][i],
              [mx, my] = smallLayouts[size][i];
            const t = group.target;
            const status = group.passing.length + ' / ' + group.options.length;
            const lock = rules.pins.some((p) => p.target === t.id);
            return (
              <button
                type="button"
                key={t.id}
                className={'sim-satellite ' + color}
                style={
                  {
                    '--ax': x * 100 + '%',
                    '--ay': y * 100 + '%',
                    '--mx': mx * 100 + '%',
                    '--my': my * 100 + '%',
                  } as React.CSSProperties
                }
                aria-label={'查看目标 ' + t.name}
                aria-pressed={target === t.id}
                onClick={() => setTarget(t.id)}
              >
                <span className="sim-sat-name">
                  {lock && <Lock size={13} />}
                  <b title={t.name}>{t.name}</b>
                  <ChevronRight size={14} />
                </span>
                <span className="sim-sat-body">
                  <span className="sim-sat-model">
                    <Structure smiles={t.smiles} />
                  </span>
                  <span>
                    <strong>{status}</strong>
                    <small>候选匹配</small>
                  </span>
                </span>
                <span className="sim-sat-track">
                  <i
                    style={{ transform: 'scaleX(' + group.passing.length / Math.max(1, group.options.length) + ')' }}
                  />
                </span>
                <span className="sim-sat-caption">
                  {uses ? (
                    '涉及 ' + uses + ' 条 · 起点 ' + asInput + ' 条'
                  ) : (
                    <>
                      <Unlink2 size={11} />
                      无此依赖
                    </>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {focus && (
        <div className="sim-control">
          <div className="sim-control-name">
            <strong title={focus.name}>{focus.name}</strong>
            <span>
              {focusStockVerified === true
                ? 'PaRoutes 命中 · 供应策略'
                : focusStockVerified === false
                  ? '非标前体 · 供应策略'
                  : '供应与限制策略'}
            </span>
          </div>
          <div className="sim-segment" role="group" aria-label="供应与限制方式">
            {([null, 'stock', 'buy', 'exclude'] as const).map((mode) => (
              <button
                type="button"
                key={mode ?? 'clear'}
                data-mode={mode ?? 'clear'}
                aria-pressed={(current ?? null) === mode}
                onClick={() => setMode(mode)}
              >
                {(current ?? null) === mode ? (
                  <Check size={13} />
                ) : mode === 'stock' ? (
                  <PackageCheck size={13} />
                ) : null}
                {mode ? scopes[mode] : '不限制'}
              </button>
            ))}
          </div>
          <p>
            {current === 'exclude'
              ? '该结构作为起始原料或中间体出现时，整条路线排除。'
              : current === 'buy'
                ? '仅排除以该结构为起始原料的路线，允许其作为自制中间体出现。'
                : current === 'stock'
                  ? '标记为实验室内已备货原料：组合优选时自动优先复用该结构，降低新采购 SKU。'
                  : viewMode === 'global'
                    ? '亮青色光束表示当前胜出组合的活跃供应路径；悬停任意节点即时聚光，双击前体切入单分子冲击视图。'
                    : '点击目标查看候选明细；可随时切回「全局总览」查看全部跨目标物料网络。'}
          </p>
        </div>
      )}
    </div>
  );
}
