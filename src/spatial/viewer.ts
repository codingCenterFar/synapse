import { atomName, separation, type SpatialModel } from './model';
import { pickAtom, rotate, type ProjectedAtom } from './projection';
import { createRenderer, type Pose } from './renderer';

export function connectViewer(
  el: HTMLElement,
  model: SpatialModel,
  pose: Pose,
  onSelect: (index: number) => void,
  fail: () => void,
) {
  const canvas = el.querySelector('canvas')!;
  const overlay = el.querySelector<SVGSVGElement>('svg.atom-overlay')!;
  const axes = el.querySelectorAll<SVGLineElement>('.axis-arm');
  const renderer = createRenderer(canvas, model);
  const media = matchMedia('(prefers-reduced-motion: reduce)');
  let points: ProjectedAtom[] = [];
  let picked: number[] = [];
  let hover: number | null = null,
    highlight: string | null = null;
  let velocityX = 0,
    velocityY = 0,
    sampled = 0,
    goalZoom = pose.zoom;
  const readout = el.querySelector<HTMLElement>('.atom-hover');
  const previousCamera = () => ({ camera: pose.camera, zoom: pose.zoom });
  let motion: { start: number; from: ReturnType<typeof previousCamera>; x: number; y: number } | undefined;
  let spinning = false;
  let reveal = !media.matches;
  let firstPaint = 0;
  let frame = 0,
    last = 0,
    previousFill = pose.fill,
    targetFill = pose.fill,
    previousSkin = pose.skin ?? 0,
    targetSkin = pose.skin ?? 0,
    changedAt = 0;
  let destroyed = false;
  const svg = (name: string, attrs: Record<string, string | number>) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', name);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    overlay.appendChild(node);
    return node;
  };
  const markers = (width: number, height: number) => {
    overlay.replaceChildren();
    for (const p of points) {
      if (p.index === hover || model.atoms[p.index].element === highlight) {
        svg('circle', { cx: p.x, cy: height - p.y, r: p.radius + 5, class: 'atom-lit' });
      }
    }
    if (readout) {
      const atom = points.find((p) => p.index === hover);
      readout.hidden = !atom;
      if (atom) {
        readout.style.left = Math.max(48, Math.min(width - 48, atom.x)) + 'px';
        readout.style.top = Math.max(0, height - atom.y - atom.radius - 40) + 'px';
        readout.textContent = atomName(model.atoms[atom.index], atom.index);
      }
    }
    const visible = picked.map((i) => points.find((p) => p.index === i)).filter((p): p is ProjectedAtom => !!p);
    if (visible.length === 2) {
      const [p, q] = visible;
      svg('line', { x1: p.x, y1: height - p.y, x2: q.x, y2: height - q.y, class: 'axis-measure' });
    }
    const labels: number[][] = [];
    visible.forEach((p, i) => {
      const y = height - p.y;
      const tone = i ? 'atom-second' : 'atom-first';
      svg('circle', { cx: p.x, cy: y, r: p.radius + 4, class: tone });
      if (width < 210 || p.x < 0 || p.x > width || y < 0 || y > height) return;
      const atom = model.atoms[p.index];
      const label = atomName(atom, p.index);
      const half = Math.max(22, label.length * 3.6 + 5);
      let best: { x: number; y: number; cost: number } | undefined;
      for (const extra of [36, 62, 89]) {
        for (const angle of [-0.63, 0.63, 0, -1.35, 1.35, 2.4, -2.4, Math.PI]) {
          const tx = p.x + (p.x > width / 2 ? 1 : -1) * Math.cos(angle) * (p.radius + extra);
          const ty = y + Math.sin(angle) * (p.radius + extra);
          if (tx < half + 4 || tx > width - half - 4 || ty < 15 || ty > height - 15) continue;
          const hits = points.filter(
            (o) =>
              Math.hypot(Math.max(0, Math.abs(tx - o.x) - half), Math.max(0, Math.abs(height - ty - o.y) - 12)) <
              o.radius + 2,
          );
          const cost =
            extra +
            hits.length * 100 +
            (labels.some(([x, y]) => Math.abs(x - tx) < half * 2 && Math.abs(y - ty) < 26) ? 1000 : 0);
          if (!best || best.cost > cost) best = { x: tx, y: ty, cost };
        }
      }
      if (!best || best.cost >= 1000) return;
      const dx = best.x - p.x,
        dy = best.y - y,
        f = (p.radius + 4) / Math.hypot(dx, dy);
      svg('line', { x1: p.x + dx * f, y1: y + dy * f, x2: best.x, y2: best.y, class: tone });
      svg('rect', { x: best.x - half, y: best.y - 11, width: 2 * half, height: 22, rx: 6, class: tone });
      svg('text', { x: best.x, y: best.y + 4, 'text-anchor': 'middle' }).textContent = label;
      labels.push([best.x, best.y]);
    });
    axes.forEach((axis, i) => {
      axis.setAttribute('x2', String(22 + pose.camera[0][i] * 17));
      axis.setAttribute('y2', String(22 - pose.camera[1][i] * 17));
    });
  };

  function draw(now: number) {
    frame = 0;
    const w = el.clientWidth,
      h = el.clientHeight;
    if (destroyed || !w || !h || document.hidden) {
      last = 0;
      return;
    }
    const dt = last ? Math.min(50, Math.max(1, now - last)) : 16;
    if (media.matches) {
      velocityX = velocityY = 0;
    }
    if (motion) {
      const t = media.matches ? 1 : Math.min(1, Math.max(0, (now - motion.start) / 320));
      const s = 1 - (1 - t) ** 3;
      pose.camera = rotate(motion.from.camera, s * motion.x, s * motion.y);
      if (t === 1) motion = undefined;
    } else if (spinning) pose.camera = rotate(pose.camera, dt * 0.00049, 0);
    else if (Math.hypot(velocityX, velocityY) > 0.00005) {
      pose.camera = rotate(pose.camera, dt * velocityX, dt * velocityY);
      velocityX *= Math.exp(-dt / 140);
      velocityY *= Math.exp(-dt / 140);
    }
    if (media.matches || Math.abs(goalZoom - pose.zoom) < 0.001) pose.zoom = goalZoom;
    else pose.zoom += (goalZoom - pose.zoom) * (1 - Math.exp(-dt / 82));
    last = now;
    const progress = media.matches ? 1 : Math.min(1, Math.max(0, (now - changedAt) / 260));
    pose.fill = previousFill + (targetFill - previousFill) * progress * progress * (3 - 2 * progress);
    pose.skin = previousSkin + (targetSkin - previousSkin) * progress * progress * (3 - 2 * progress);
    const ratio = Math.min(
      3,
      Math.max(2, window.devicePixelRatio),
      4096 / Math.max(w, h),
      Math.sqrt(8000000 / (w * h)),
    );
    if (!firstPaint) firstPaint = now;
    const remaining = Math.max(0, 1 - (now - firstPaint) / 620);
    if (!remaining || media.matches || picked.length || spinning) reveal = false;
    const scene = reveal
      ? { ...pose, camera: rotate(pose.camera, -0.34 * remaining ** 3, 0.13 * remaining ** 3) }
      : pose;
    try {
      points = renderer.draw(scene, w, h, ratio);
    } catch {
      fail();
      return;
    }
    if (picked.length || overlay.childNodes.length || axes.length) markers(w, h);
    if (
      reveal ||
      spinning ||
      motion ||
      Math.hypot(velocityX, velocityY) > 0.00005 ||
      pose.zoom !== goalZoom ||
      progress < 1
    )
      request();
  }
  function request() {
    if (!destroyed && !frame) frame = requestAnimationFrame(draw);
  }
  const resize = new ResizeObserver(request);
  resize.observe(el);
  const onLoss = (e: Event) => {
    e.preventDefault();
    if (!destroyed) fail();
  };
  canvas.addEventListener('webglcontextlost', onLoss);
  document.addEventListener('visibilitychange', request);
  const fingers = new Map<number, { x: number; y: number; vx?: number; vy?: number }>();
  let moved = false;
  function freeze() {
    velocityX = velocityY = 0;
    motion = undefined;
    reveal = false;
  }
  function setHover(index: number | null) {
    if (hover === index) return;
    hover = index;
    canvas.style.cursor = index === null ? 'grab' : 'crosshair';
    request();
  }
  canvas.onpointerdown = (e) => {
    if (e.button !== 0) return;
    freeze();
    setHover(null);
    sampled = performance.now();
    canvas.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved = fingers.size > 1;
  };
  const zoom = (factor: number) => {
    reveal = false;
    goalZoom = Math.max(0.45, Math.min(3.25, goalZoom * factor));
    request();
  };
  canvas.onpointermove = (e) => {
    const p = fingers.get(e.pointerId);
    if (!p) {
      if (!spinning && !motion && e.pointerType !== 'touch') {
        const rect = canvas.getBoundingClientRect();
        setHover(pickAtom(points, e.clientX - rect.left, rect.bottom - e.clientY));
      }
      return;
    }
    const x = e.clientX,
      y = e.clientY,
      dx = x - p.x,
      dy = y - p.y;
    if (!moved && Math.hypot(dx, dy) < 4) return;
    moved = true;
    const other = [...fingers.values()].find((v) => v !== p);
    if (other) {
      const prev = Math.hypot(p.x - other.x, p.y - other.y);
      if (prev > 1) zoom(Math.hypot(x - other.x, y - other.y) / prev);
    } else {
      pose.camera = rotate(pose.camera, dx * 0.009, -dy * 0.009);
      const now = performance.now(),
        elapsed = Math.max(12, now - sampled);
      sampled = now;
      if (!media.matches) {
        const cap = (x: number) => Math.min(0.004, Math.max(-0.004, (x * 0.009) / elapsed));
        p.vx = cap(dx);
        p.vy = cap(-dy);
      }
    }
    fingers.set(e.pointerId, { x, y, vx: other ? 0 : p.vx, vy: other ? 0 : p.vy });
    request();
  };
  canvas.onpointerup = (e) => {
    const p = fingers.get(e.pointerId);
    if (!fingers.delete(e.pointerId)) return;
    if (moved) {
      if (!fingers.size && performance.now() - sampled < 60) {
        velocityX = p?.vx ?? 0;
        velocityY = p?.vy ?? 0;
        request();
      }
      return;
    }
    const rect = canvas.getBoundingClientRect();
    const index = pickAtom(points, e.clientX - rect.left, rect.bottom - e.clientY);
    if (index !== null) onSelect(index);
  };
  canvas.onpointerleave = () => setHover(null);
  canvas.onlostpointercapture = (e) => {
    fingers.delete(e.pointerId);
  };
  canvas.onwheel = (e) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    zoom(Math.exp(-e.deltaY * 0.004));
  };
  request();
  return {
    turn(x: number, y: number) {
      freeze();
      setHover(null);
      motion = { x, y, start: performance.now(), from: previousCamera() };
      request();
    },
    refresh: () => {
      freeze();
      goalZoom = pose.zoom;
      request();
    },
    zoom,
    sync(fill: number, play: boolean, selection: number[], skin: number, element: string | null) {
      if (targetFill !== fill || targetSkin !== skin) {
        previousSkin = pose.skin ?? 0;
        targetSkin = skin;
        previousFill = pose.fill;
        targetFill = fill;
        changedAt = performance.now();
      }
      if (play) {
        freeze();
        setHover(null);
      }
      highlight = element;
      picked = selection;
      spinning = play;
      request();
    },
    async exportImage() {
      // Render anew at native UHD. No interpolation of the current display bitmap.
      reveal = false;
      const w = 3840,
        h = 2160;
      const output = document.createElement('canvas');
      output.width = w;
      output.height = h;
      const ctx = output.getContext('2d');
      if (!ctx) throw new Error('PNG canvas unavailable');
      try {
        renderer.draw({ ...pose, zoom: 1, fill: targetFill, skin: targetSkin }, w, h, 1);
        ctx.drawImage(canvas, 0, 0);
      } finally {
        request();
      }
      const blob = await new Promise<Blob | null>((resolve) => output.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('PNG encoding failed');
      return blob;
    },
    dispose() {
      destroyed = true;
      cancelAnimationFrame(frame);
      pose.fill = targetFill;
      pose.skin = targetSkin;
      resize.disconnect();
      document.removeEventListener('visibilitychange', request);
      canvas.removeEventListener('webglcontextlost', onLoss);
      canvas.onpointerdown =
        canvas.onpointerleave =
        canvas.onpointerup =
        canvas.onpointermove =
        canvas.onlostpointercapture =
        canvas.onwheel =
          null;
      renderer.dispose();
      // React StrictMode can immediately remount on the same canvas.
      queueMicrotask(() => {
        if (!canvas.isConnected) canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
      });
    },
  };
}

export function measuredDistance(model: SpatialModel, picked: number[]) {
  const [a, b] = picked;
  return picked.length === 2 ? separation(model.atoms[a].xyz, model.atoms[b].xyz).toFixed(2) + ' Å' : '';
}
