import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { Descent, type LensCue } from './Descent';
import type { Aim, Direction, Destination } from './wheel';
import { MoleculeView } from '../components/MoleculeView';
import { useConformer } from '../spatial/preview';
import { Apparatus } from '../components/PlatformSpace';
import type { Exhibit } from './layout';
import { openWorld, type World, type CameraFrame } from './world';

function Model({
  smiles,
  engine,
  front,
  failed,
}: {
  smiles: string;
  engine: World;
  front: boolean;
  failed: (s: string) => void;
}) {
  const { model, error } = useConformer(smiles, !front);
  useEffect(() => {
    if (model) engine.load(smiles, model);
    if (error) failed(smiles);
  }, [engine, smiles, model, error]);
  return null;
}
interface Props {
  exhibit: Exhibit;
  engine: MutableRefObject<World | undefined>;
  back: MutableRefObject<boolean | CameraFrame>;
  pick: (id: string, enter: boolean, atom?: number) => void;
  zoomDisplay: MutableRefObject<HTMLSpanElement | null>;
  onSpin: (v: boolean) => void;
  destination: (direction: Direction, hit?: Aim) => Destination | undefined;
  onAnchor: (text: string) => void;
  tags?: ReadonlyMap<string, { detail: string; changed: boolean }>;
}
export function Viewport(props: Props) {
  const { engine, exhibit, back } = props;
  const canvas = useRef<HTMLCanvasElement>(null);
  const probe = useRef<HTMLSpanElement>(null);
  const anchors = useRef<(HTMLButtonElement | null)[]>([]);
  const pins = useRef(new Map<string, HTMLButtonElement>());
  const [unavailable, setUnavailable] = useState(false);
  const cue = useRef<LensCue>(null);
  const [loaded, setLoaded] = useState<World>();
  const [bad, setBad] = useState<string[]>([]);
  const latest = useRef(props);
  latest.current = props;
  function inspect(index: number, name: string) {
    if (latest.current.exhibit.part !== name) engine.current?.inspect(index);
    latest.current.onAnchor(name);
  }
  useEffect(() => loaded?.refresh(), [loaded, props.tags]);
  useEffect(() => {
    const host = canvas.current;
    if (!host) return;
    let scene: World | undefined;
    try {
      scene = openWorld(host, {
        destination: (direction, hit) => latest.current.destination(direction, hit),
        gate: (info) => cue.current?.show(info),
        choose: (...args) => latest.current.pick(...args),
        inspect,
        optics(zoom, motion, progress) {
          const el = host.parentElement;
          if (!el) return;
          const factor = zoom.toFixed(2);
          if (el.dataset.zoom !== factor) {
            el.dataset.zoom = factor;
            const meter = latest.current.zoomDisplay.current;
            if (meter) meter.textContent = factor + '×';
          }
          if (el.dataset.motion !== motion) el.dataset.motion = motion;
          const section = el.closest<HTMLElement>('.research-space');
          if (section && section.dataset.motion !== motion) section.dataset.motion = motion;
          if (section && motion !== 'idle') section.style.setProperty('--rs-progress', String(progress));
        },
        probe(text, x, y) {
          const el = probe.current;
          if (!el) return;
          el.hidden =
            !text ||
            y < 25 ||
            y > (host.parentElement?.clientHeight ?? 0) ||
            x < 12 ||
            x > host.clientWidth - 12;
          if (el.hidden) return;
          if (el.textContent !== text) el.textContent = text;
          const tx = Math.max(8, Math.min(host.clientWidth - el.offsetWidth - 8, x + 24));
          el.style.transform = 'translate3d(' + tx + 'px,' + Math.max(4, y - 59) + 'px,0)';
        },
        spinning: (v) => latest.current.onSpin(v),
        fail: () => setUnavailable(true),
        pin(id, x, y, a) {
          const el = pins.current.get(id);
          if (!el) return;
          const pinX = Math.max(
            el.offsetWidth / 2 + 5,
            Math.min(host.clientWidth - el.offsetWidth / 2 - 5, x),
          );
          el.style.transform =
            'translate3d(' + Math.round(pinX) + 'px,' + Math.round(y) + 'px,0) translateX(-50%)';
          el.style.visibility = a ? 'visible' : 'hidden';
        },
        label(index, text, x, y) {
          const el = anchors.current[index];
          if (!el) return;
          el.hidden = !text;
          if (!text) return;
          const span = host.clientWidth;
          const tag = latest.current.tags?.get(text);
          const active = latest.current.exhibit.part === text;
          if (x < 6 || x > span - 6 || y < 8 || y > (host.parentElement?.clientHeight ?? 0) - 8) {
            el.hidden = true;
            return;
          }
          for (const other of anchors.current.slice(0, index)) {
            if (
              other &&
              !other.hidden &&
              Math.abs(Number(other.dataset.y) - y) < (tag ? 52 : 34) &&
              Math.abs(Number(other.dataset.x) - x) < 136
            ) {
              if (!active) {
                el.hidden = true;
                return;
              }
              other.hidden = true;
            }
          }
          el.dataset.y = String(y);
          el.dataset.x = String(x);
          const left = x < span * 0.5;
          const gap = Math.max(18, Math.min(span * 0.05, 76, Math.max(x, span - x) - 119));
          el.style.setProperty('--rs-link', Math.round(gap) + 'px');
          el.dataset.side = (left && x > gap + 118) || x > span - gap - 118 ? 'left' : 'right';
          el.setAttribute('aria-pressed', String(active));
          el.setAttribute('aria-label', text);
          el.dataset.changed = String(!!tag?.changed);
          const name = el.firstElementChild!,
            detail = el.lastElementChild!;
          if (name.textContent !== text) name.textContent = text;
          if (detail.textContent !== (tag?.detail || '')) detail.textContent = tag?.detail || '';
          el.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0)';
        },
      });
      engine.current = scene;
      setLoaded(scene);
    } catch (e) {
      console.warn('科研空间三维视图不可用', e);
      setUnavailable(true);
    }
    return () => {
      engine.current = undefined;
      scene?.dispose();
    };
  }, [engine]);
  useEffect(() => {
    if (!loaded || unavailable) return;
    try {
      loaded.update(exhibit, back.current);
      back.current = false;
    } catch (e) {
      console.warn(e);
      setUnavailable(true);
    }
  }, [loaded, exhibit, unavailable]);
  const single = exhibit.items.length === 1;
  const chosen = exhibit.items.find((it) => it.id === exhibit.selected);
  const structures = [...new Set(exhibit.items.flatMap((it) => (it.smiles ? [it.smiles] : [])))];
  const fallback = unavailable || !!(single && chosen?.smiles && bad.includes(chosen.smiles));
  return (
    <div
      className="rs-viewport"
      data-gate="idle"
      data-renderer={fallback ? 'fallback' : loaded ? 'ready' : 'loading'}
    >
      <canvas
        ref={canvas}
        tabIndex={fallback ? -1 : 0}
        hidden={fallback}
        aria-label="科研空间三维场景，对准对象滚轮放大，到边界停一下再放大进入，缩小后停一下再缩小返回。双指仅缩放，拖动旋转，按住 Shift 拖动平移，双击或按回车深入，Esc 返回"
        role="img"
      />
      {loaded &&
        !unavailable &&
        structures.map((s) => (
          <Model
            key={s}
            engine={loaded}
            smiles={s}
            front={chosen?.smiles === s}
            failed={(s) => setBad((before) => (before.includes(s) ? before : [...before, s]))}
          />
        ))}
      {fallback ? (
        <div className="rs-flat">
          <small>当前显示二维示意 · 可继续探索</small>
          {exhibit.items.map((it) => (
            <button key={it.id} onClick={() => props.pick(it.id, true)}>
              {it.smiles ? (
                <MoleculeView smiles={it.smiles} width={180} height={108} />
              ) : (
                <Apparatus code={it.code || ''} />
              )}
              <b>{it.title}</b>
            </button>
          ))}
        </div>
      ) : (
        <>
          <Descent ref={cue} />
          <span ref={probe} hidden className="rs-probe" />
          {!single &&
            exhibit.items.map((it) => (
              <button
                type="button"
                key={it.id}
                ref={(el) => {
                  if (el) pins.current.set(it.id, el);
                  else pins.current.delete(it.id);
                }}
                className="rs-pin"
                aria-pressed={it.id === exhibit.selected}
                aria-label={'定位 ' + it.index + ' ' + it.title}
                onClick={() => props.pick(it.id, it.id === exhibit.selected)}
                title={it.caption}
              >
                <b>{String(it.index).padStart(2, '0')}</b>
                <span>{it.title}</span>
                {it.id.startsWith('catalog:') && <small>图鉴</small>}
                {it.smiles && bad.includes(it.smiles) && <small>二维</small>}
              </button>
            ))}
          {[0, 1, 2].map((i) => (
            <button
              type="button"
              key={i}
              className="rs-anchor"
              hidden
              ref={(el) => {
                anchors.current[i] = el;
              }}
              onClick={(e) => {
                inspect(i, e.currentTarget.getAttribute('aria-label') ?? '');
              }}
            >
              <span />
              <small />
            </button>
          ))}
        </>
      )}
    </div>
  );
}
