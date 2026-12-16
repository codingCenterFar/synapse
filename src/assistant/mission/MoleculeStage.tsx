import { useEffect, useRef, useState, useLayoutEffect } from 'react';
import { Orbit, Focus, Minus, Plus, RotateCcw, Shell, Layers, Pause } from 'lucide-react';
import { connectViewer, measuredDistance } from '../../spatial/viewer';
import { initialCamera } from '../../spatial/projection';
import { elementStyle, atomName, type SpatialModel } from '../../spatial/model';
import { MoleculeView } from '../../components/MoleculeView';
import '../../spatial/spatial.css';
import '../../spatial/optics.css';

export interface Lens {
  picked: number[];
  element: string | null;
  style: 'skin' | 'ball' | 'fill';
  spin: boolean;
}
export function initialLens(element?: string): Lens {
  return {
    picked: [],
    element: element ?? null,
    style: 'skin',
    spin: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  };
}
export function measurement(model: SpatialModel | undefined, lens: Lens) {
  if (!model || !lens.picked.length || lens.picked.some((i) => !model.atoms[i])) return '';
  return [lens.picked.map((i) => atomName(model.atoms[i], i)).join(' ↔ '), measuredDistance(model, lens.picked)]
    .filter(Boolean)
    .join(' · ');
}
interface Props {
  model?: SpatialModel;
  error: string | null;
  smiles: string;
  name: string;
  paused: boolean;
  lens: Lens;
  onLens: (lens: Lens) => void;
}

function Reticle() {
  return (
    <svg aria-hidden="true" className="ms-reticle" viewBox="0 0 600 600" fill="none">
      <circle cx="300" cy="300" r="271" stroke="currentColor" strokeDasharray="1 6" />
      <circle cx="300" cy="300" r="232" stroke="currentColor" opacity=".38" />
      <g className="ms-dial">
        {Array.from({ length: 96 }, (_, i) => (
          <path
            key={i}
            transform={'rotate(' + i * 3.75 + ' 300 300)'}
            d={'M300 41v' + (i % 8 ? 5 : 13)}
            stroke="currentColor"
            opacity={i % 8 ? 0.5 : 1}
          />
        ))}
        <circle
          cx="300"
          cy="300"
          r="270"
          stroke="var(--ms-glow)"
          strokeWidth="1.5"
          strokeDasharray="45 330 4 47 99 327 9 839"
        />
        <circle cx="300" cy="30" r="3" fill="var(--ms-glow)" />
      </g>
    </svg>
  );
}

export default function MoleculeStage({ model, error, smiles, name, lens, onLens, paused }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const viewer = useRef<ReturnType<typeof connectViewer>>();
  const current = useRef({ onLens, lens });
  current.current = { onLens, lens };
  const [failed, setFailed] = useState(false);
  const [reset, resetView] = useState(0);
  const unavailable = failed || !!error;
  const reading = measurement(model, lens);
  useLayoutEffect(() => {
    const el = host.current;
    if (!model || !el || unavailable) return;
    const config = { camera: initialCamera(model), zoom: 1, fill: 0, showH: true, skin: 1 };
    try {
      viewer.current = connectViewer(
        el,
        model,
        config,
        (i) => {
          const { onLens, lens } = current.current;
          const picked = lens.picked.length === 1 ? (lens.picked[0] === i ? [] : [...lens.picked, i]) : [i];
          onLens({ ...lens, spin: false, element: null, picked });
        },
        () => setFailed(true),
      );
    } catch {
      setFailed(true);
    }
    return () => {
      viewer.current?.dispose();
      viewer.current = undefined;
    };
  }, [model, reset, unavailable]);
  useLayoutEffect(() => {
    viewer.current?.sync(
      Number(lens.style === 'fill'),
      lens.spin && !paused,
      lens.picked,
      Number(lens.style === 'skin'),
      lens.element,
    );
  }, [model, reset, lens, paused]);
  useEffect(() => {
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    const stop = () => {
      if (media.matches) current.current.onLens({ ...current.current.lens, spin: false });
    };
    media.addEventListener('change', stop);
    return () => media.removeEventListener('change', stop);
  }, []);
  const counts = new Map<string, number>();
  for (const a of model?.atoms ?? []) counts.set(a.element, 1 + (counts.get(a.element) ?? 0));
  return (
    <div className="ms-molecule">
      <Reticle />
      {unavailable ? (
        <div className="ms-fallback">
          <MoleculeView smiles={smiles} width={460} height={290} />
          <span>三维暂不可用 · 二维结构</span>
        </div>
      ) : !model ? (
        <div className="ms-loading" role="status">
          正在计算构象…
        </div>
      ) : (
        <>
          <div ref={host} className="ms-orbit spatial-orbit">
            <canvas
              role="img"
              aria-label={name + '三维构象，可旋转或选择原子'}
              tabIndex={0}
              onPointerDown={() => {
                if (lens.spin) onLens({ ...lens, spin: false });
              }}
              onKeyDown={(e) => {
                const keys: Record<string, () => void> = {
                  ArrowLeft: () => viewer.current?.turn(-0.28, 0),
                  ArrowRight: () => viewer.current?.turn(0.28, 0),
                  ArrowDown: () => viewer.current?.turn(0, -0.23),
                  ArrowUp: () => viewer.current?.turn(0, 0.23),
                  Home: () => resetView((n) => n + 1),
                };
                if (Object.hasOwn(keys, e.key)) {
                  e.preventDefault();
                  onLens({ ...lens, spin: false });
                  keys[e.key]();
                }
              }}
            />
            <svg className="atom-overlay" width="100%" height="100%" aria-hidden="true" />
            <span className="atom-hover" hidden />
          </div>
          <div className="ms-camera">
            <button
              title={lens.spin ? '停止自转' : '自动旋转'}
              aria-label={lens.spin ? '停止自转' : '自动旋转'}
              disabled={paused}
              aria-pressed={lens.spin && !paused}
              onClick={() => onLens({ ...lens, spin: !lens.spin })}
            >
              {lens.spin && !paused ? <Pause /> : <Orbit />}
            </button>
            <button title="放大" aria-label="放大" onClick={() => viewer.current?.zoom(1.17)}>
              <Plus />
            </button>
            <button title="缩小" aria-label="缩小" onClick={() => viewer.current?.zoom(1 / 1.17)}>
              <Minus />
            </button>
            <button
              title="重置视角"
              aria-label="重置视角"
              onClick={() => {
                resetView((n) => n + 1);
                onLens({ ...initialLens(), spin: false });
              }}
            >
              <RotateCcw />
            </button>
            <button
              title="显示几何轮廓"
              aria-label="显示几何轮廓"
              aria-pressed={lens.style === 'skin'}
              onClick={() => onLens({ ...lens, style: lens.style === 'skin' ? 'ball' : 'skin' })}
            >
              <Shell />
            </button>
            <button
              title="填充示意"
              aria-label="填充示意"
              aria-pressed={lens.style === 'fill'}
              onClick={() => onLens({ ...lens, style: lens.style === 'fill' ? 'ball' : 'fill' })}
            >
              <Layers />
            </button>
          </div>
          <div className="ms-atoms">
            {[...counts.entries()]
              .sort((a, b) => b[1] - a[1])
              .map(([e, n]) => (
                <button
                  key={e}
                  title={'高亮 ' + e}
                  aria-label={'高亮 ' + e}
                  aria-pressed={lens.element === e}
                  onClick={() => onLens({ ...lens, picked: [], element: lens.element === e ? null : e })}
                >
                  <i style={{ backgroundColor: elementStyle(e).color }} />
                  {e} <b>{n}</b>
                </button>
              ))}
          </div>
          <div className="ms-reading">
            <Focus size={14} />
            {reading ||
              (model.ambiguous ? '立体构型未指定 · 展示一种可能构象' : '计算构象 · 拖动旋转，点选两个原子测距')}
            {reading && <button onClick={() => onLens({ ...lens, picked: [] })}>清除</button>}
          </div>
        </>
      )}
    </div>
  );
}
