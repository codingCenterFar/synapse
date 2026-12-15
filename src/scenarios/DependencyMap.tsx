import { lazy, Suspense } from 'react';
import { Box, Check, ChevronRight, Lock, Unlink2 } from 'lucide-react';
import { MoleculeView } from '../components/MoleculeView';
import { InspectMolecule } from '../spatial/InspectMolecule';
import { scopes, type Result, type Substance, type Mode, type Rules } from './engine';
const Thumbnail = lazy(() => import('../spatial/Thumbnail'));

function Structure({ smiles }: { smiles: string }) {
  return (
    <Suspense fallback={<MoleculeView width={174} height={100} smiles={smiles} />}>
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
  focus?: Substance;
  current?: Mode;
  result: Result;
  rules: Rules;
  target: string;
  setTarget: (id: string) => void;
  setMode: (mode: Mode | null) => void;
};

export function DependencyMap({ focus, current, result, rules, target, setTarget, setMode }: MapProps) {
  const nodes = result.groups.map((group) => {
    const uses = focus ? group.options.filter((c) => c.uses.has(focus.key)).length : 0;
    const asInput = focus ? group.options.filter((c) => c.starting.has(focus.key)).length : 0;
    const blocked = group.passing.length === 0;
    const reduced = group.passing.length < group.options.length;
    const hit = current === 'buy' ? asInput : current === 'exclude' ? uses : 0;
    const color = blocked ? 'blocked' : reduced ? 'reduced' : 'normal';
    return { group, uses, asInput, hit, color };
  });
  const key = JSON.stringify([focus?.key, current, rules.limit, rules.conditions, rules.pins]);
  const size = nodes.length;
  const cx = size === 1 ? 0.27 : 0.5;
  const cy = size === 1 ? 0.685 : 0.5;
  return (
    <div className="sim-map-panel">
      <div className="sim-map-head">
        <div>
          <span className="sim-live" />
          跨目标依赖图
        </div>
        <div className="sim-map-key">
          <span>匹配</span>
          <span>部分排除</span>
          <span>无候选</span>
        </div>
      </div>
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
                <g key={group.target.id} className={hit ? 'hit' : 'depends'}>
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
      {focus && (
        <div className="sim-control">
          <div className="sim-control-name">
            <strong title={focus.name}>{focus.name}</strong>
            <span>限制方式</span>
          </div>
          <div className="sim-segment" role="group" aria-label="限制方式">
            {([null, 'buy', 'exclude'] as const).map((mode) => (
              <button
                type="button"
                key={mode ?? 'clear'}
                data-mode={mode ?? 'clear'}
                aria-pressed={(current ?? null) === mode}
                onClick={() => setMode(mode)}
              >
                {(current ?? null) === mode && <Check size={14} />}
                {mode ? scopes[mode] : '不限制'}
              </button>
            ))}
          </div>
          <p>
            {current === 'exclude'
              ? '该结构作为起始原料或中间体出现时，整条路线排除。'
              : current === 'buy'
                ? '只排除以该结构为起始原料的路线，允许它作为中间体出现。'
                : '点击目标查看候选。连线表示涉及所选结构，不表示反应过程。'}
          </p>
        </div>
      )}
    </div>
  );
}
