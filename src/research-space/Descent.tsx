import { ArrowDown, ArrowUp } from 'lucide-react';
import { forwardRef, useImperativeHandle, useRef } from 'react';
import type { Gate } from './wheel';

export type LensCue = { show: (info?: Gate) => void };

// A mouse-transparent readout beside the pointer, independent of the WebGL
// frame rate. Only the indicator changes while the lens waits for a pause.
export const Descent = forwardRef<LensCue>(function Descent(_, ref) {
  const box = useRef<HTMLDivElement>(null);
  const arc = useRef<SVGCircleElement>(null);
  const title = useRef<HTMLElement>(null);
  const prompt = useRef<HTMLSpanElement>(null);
  useImperativeHandle(
    ref,
    () => ({
      show(info) {
        const el = box.current;
        const parent = el?.parentElement;
        if (!el || !parent) return;
        parent.dataset.gate = info?.state ?? 'idle';
        el.hidden = !info;
        if (!info) {
          delete parent.dataset.direction;
          return;
        }
        parent.dataset.direction = info.direction;
        const { state, label, direction, progress, x, y } = info;
        if (arc.current) arc.current.style.strokeDashoffset = String(100 - 100 * progress);
        const action =
          state === 'braking' ? '停一下' : direction === 'in' ? '再放大一次进入' : '再缩小一次返回';
        if (prompt.current && prompt.current.textContent !== action) prompt.current.textContent = action;
        if (title.current && title.current.textContent !== label) title.current.textContent = label;
        const rect = parent.getBoundingClientRect();
        const dy = y - rect.top,
          dx = x - rect.left;
        const gap = rect.width > 920 ? 52 : 22;
        const left = dx + el.offsetWidth + gap + 8 < rect.width ? dx + gap : dx - gap - el.offsetWidth;
        const top = dy < 92 ? dy + 22 : dy - el.offsetHeight - 18;
        el.style.transform =
          'translate3d(' +
          Math.round(Math.max(6, left)) +
          'px,' +
          Math.round(Math.min(rect.height - el.offsetHeight - 8, top)) +
          'px,0)';
      },
    }),
    [],
  );
  return (
    <div className="rs-lens" ref={box} hidden role="status" aria-live="polite" aria-atomic="true">
      <div className="rs-lens-meter" aria-hidden="true">
        <svg viewBox="0 0 32 32">
          <circle cx="16" cy="16" r="14" />
          <circle
            ref={arc}
            cx="16"
            cy="16"
            r="14"
            pathLength="100"
            strokeDasharray="100"
            transform="rotate(-90 16 16)"
          />
        </svg>
        <ArrowUp />
        <ArrowDown />
      </div>
      <div>
        <strong ref={title} />
        <span ref={prompt} />
      </div>
    </div>
  );
});
