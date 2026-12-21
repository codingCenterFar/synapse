import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as T from 'three';
import { createLab, type LabInteraction, type LabPose } from './scene';
import { instruments, palette, type Station } from './stations';

// Use real Three geometry, matrices, perspective projection and raycasting.
// Only the GPU draw call and native DOM events are replaced for these tests.
const frame = vi.hoisted(() => ({
  scene: null as T.Scene | null,
  camera: null as T.PerspectiveCamera | null,
}));
vi.mock('three', async (original) => ({
  ...(await original<typeof T>()),
  WebGLRenderer: class {
    setPixelRatio() {}
    setSize() {}
    render(scene: T.Scene, camera: T.PerspectiveCamera) {
      scene.updateMatrixWorld(true);
      camera.updateMatrixWorld(true);
      frame.scene = scene;
      frame.camera = camera;
    }
    dispose() {}
  },
}));

const codeList = [
  'ACT-CPP-Parameters',
  'ACT-SLP-Filter',
  'ACT-SLP-Drying',
  'ACT-FRP-LiquidInput',
  'ACT-FRP-SolidInput',
  'ACT-FRP-GeneralReact',
  'ACT-SLP-Quenching',
  'ACT-SLP-Extract',
  'ACT-REP-TASK',
];
const catalog: Station[] = [
  ...codeList.map((code, i) => ({ id: 'known-' + i, code, name: code })),
  ...[2, 3, 4, 5, 6, 7, 8, 99].map((platformId) => ({
    id: 'p-' + platformId,
    code: 'unknown',
    name: '扩展操作',
    platformId,
  })),
].map((item, i) => ({ ...item, ordinal: i + 1 }));
const labels: string[] = [];
let queued: FrameRequestCallback | undefined;
beforeEach(() => {
  queued = undefined;
  labels.length = 0;
  const gradient = () => ({ addColorStop() {} });
  const context = {
    createLinearGradient: gradient,
    createRadialGradient: gradient,
    fillRect() {},
    strokeRect() {},
    beginPath() {},
    stroke() {},
    lineTo() {},
    fillText(value: string) {
      labels.push(value);
    },
  };
  vi.stubGlobal('document', {
    createElement: () => ({ getContext: () => context }),
    hidden: false,
    addEventListener() {},
    removeEventListener() {},
  });
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('devicePixelRatio', 2);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    queued = cb;
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', () => {
    queued = undefined;
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  frame.scene = null;
  frame.camera = null;
});

function open(stations: Station[], width: number, height: number, pose?: LabPose) {
  const selected = vi.fn(),
    hit = vi.fn(),
    project = vi.fn(),
    manual = vi.fn<(kind: LabInteraction) => void>();
  const canvas = {
    clientWidth: width,
    clientHeight: height,
    isConnected: true,
    getContext: () => ({}),
    style: {},
    focus() {},
    setPointerCapture() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width, height }),
    addEventListener() {},
    removeEventListener() {},
  } as unknown as HTMLCanvasElement;
  const controls = createLab(canvas, stations, [], selected, vi.fn(), { manual, pose, hit, project });
  const draw = () => {
    const next = queued;
    queued = undefined;
    expect(next).toBeDefined();
    next!(performance.now());
  };
  draw();
  return { canvas, controls, draw, manual, selected, hit, project };
}

function projectedSize(only?: string) {
  let max = 0;
  frame.scene!.traverseVisible((mesh) => {
    if (!(mesh instanceof T.Mesh) || !mesh.userData.station || !mesh.geometry.boundingBox) return;
    // The transparent floor cards intentionally feather beyond the station.
    if (mesh.geometry instanceof T.PlaneGeometry && mesh.material.transparent) return;
    if (only && mesh.userData.station !== only) return;
    const box = mesh.geometry.boundingBox;
    for (let i = 0; i < 8; i++) {
      const p = new T.Vector3(
        i & 1 ? box.max.x : box.min.x,
        i & 2 ? box.max.y : box.min.y,
        i & 4 ? box.max.z : box.min.z,
      );
      p.applyMatrix4(mesh.matrixWorld).project(frame.camera!);
      max = Math.max(max, Math.abs(p.x), Math.abs(p.y));
    }
  });
  return max;
}

describe('lab instrumentation', () => {
  it('resolves a part from overview without hiding the other stations until focus', () => {
    const [first, second] = catalog;
    const { canvas, controls, draw, selected, hit, project } = open([first, second], 800, 400);
    const anchor = {
      part: '上部接头',
      at: [0.18, 2.26, 0.24] as [number, number, number],
      cap: true,
      side: 'right' as const,
    };
    const state = { selected: first.id, closeup: false, exploded: true, anchors: [anchor] };
    controls.update(state);
    draw();
    const station = frame.scene!.children.find((n) => n.userData.station === first.id)!;
    const neighbor = frame.scene!.children.find((n) => n.userData.station === second.id)!;
    const unit = station.children.find((n) => n instanceof T.Group)!;
    const cap = unit.children.find((n) => n instanceof T.Group)!;
    const point = new T.Vector3(...anchor.at).applyMatrix4(cap.matrixWorld).project(frame.camera!);
    const down = {
      button: 0,
      pointerId: 1,
      pointerType: 'mouse',
      clientX: (point.x + 1) * 400,
      clientY: (1 - point.y) * 200,
    };
    canvas.onpointerdown!({ ...down, type: 'pointerdown' } as PointerEvent);
    canvas.onpointerup!({ ...down, type: 'pointerup' } as PointerEvent);
    expect(hit).toHaveBeenCalledWith('上部接头');
    expect(selected).not.toHaveBeenCalled();
    expect(project).not.toHaveBeenCalled();
    expect(neighbor.visible).toBe(true);
    controls.update({ ...state, closeup: true });
    draw();
    expect(neighbor.visible).toBe(false);
    expect(project.mock.calls[0][0][0].visible).toBe(true);
    controls.update(state);
    draw();
    expect(neighbor.visible).toBe(true);
    controls.dispose();
  });
  it('keeps the existing nine designs and gives each fallback platform a separate silhouette, color and badge', () => {
    const rig = instruments();
    const shapes = new Set<string>(),
      tones = new Set<number>();
    for (const station of catalog) {
      const pod = rig.make(station);
      const shape: string[] = [];
      pod.root.traverse((obj) => expect(obj.userData.station).toBe(station.id));
      pod.unit.traverse((obj) => {
        if (obj instanceof T.Mesh) shape.push(obj.geometry.uuid);
      });
      expect(pod.cap.children.length).toBeGreaterThan(1);
      expect(shape.length).toBeGreaterThan(8);
      shapes.add(shape.join(','));
      tones.add(palette(station.code, station.platformId));
    }
    expect(shapes.size).toBe(catalog.length);
    expect(tones.size).toBe(catalog.length);
    expect(labels).toEqual(catalog.map((x) => String(x.ordinal).padStart(2, '0')));
    rig.dispose();
  });

  it.each([
    [1, 1080, 365],
    [2, 470, 550],
    [3, 741, 460],
    [4, 320, 198],
    [5, 900, 288],
    [6, 372, 476],
  ])('frames %i stations within %i × %i after camera and layer changes', (count, width, height) => {
    const items = catalog.slice(-count);
    const { controls, draw } = open(items, width, height);
    for (const exploded of [false, true]) {
      for (const angle of ['default', 'front', 'top', 'left', 'right'] as const) {
        controls.angle(angle);
        controls.update({ selected: '', closeup: false, exploded });
        draw();
        expect(projectedSize()).toBeLessThan(1);
        expect(projectedSize()).toBeGreaterThan(0.65);
      }
      controls.update({ selected: items[0].id, closeup: true, exploded });
      draw();
      expect(projectedSize(items[0].id)).toBeLessThan(1);
    }
    controls.dispose();
  });

  it('keeps the center of the second station selectable in the exploded top view', () => {
    const { controls, draw, canvas, selected } = open(catalog.slice(0, 6), 780, 440);
    controls.angle('top');
    controls.update({ selected: '', exploded: true, closeup: false });
    draw();
    const touch = { button: 0, pointerId: 1, pointerType: 'mouse', clientX: 390, clientY: 440 * 0.28 };
    canvas.onpointerdown!({ ...touch, type: 'pointerdown' } as PointerEvent);
    canvas.onpointerup!({ ...touch, type: 'pointerup' } as PointerEvent);
    expect(selected).toHaveBeenCalledWith(catalog[1].id);
    controls.dispose();
  });

  it('signals manual controls, rejects a tap after a pinch, restores a cross-page pose and disposes handlers', () => {
    const { canvas, controls, draw, manual, selected } = open([catalog[1]], 600, 460);
    const pointer = (type: string, pointerId: number, clientX: number) =>
      ({ type, pointerId, clientX, clientY: 230, button: 0, pointerType: 'touch' }) as PointerEvent;
    canvas.onpointerdown!(pointer('pointerdown', 1, 300));
    canvas.onpointerup!(pointer('pointerup', 1, 300));
    expect(selected).toHaveBeenCalledWith(catalog[1].id);
    selected.mockClear();
    canvas.onpointerdown!(pointer('pointerdown', 1, 200));
    canvas.onpointerdown!(pointer('pointerdown', 2, 400));
    canvas.onpointermove!(pointer('pointermove', 2, 500));
    canvas.onpointerup!(pointer('pointerup', 2, 500));
    canvas.onpointerup!(pointer('pointerup', 1, 200));
    expect(selected).not.toHaveBeenCalled();
    expect(controls.pose().zoom).toBeCloseTo(1.5);
    canvas.onpointerdown!(pointer('pointerdown', 3, 200));
    canvas.onpointermove!(pointer('pointermove', 3, 266));
    canvas.onpointercancel!(pointer('pointercancel', 3, 266));
    expect(manual).toHaveBeenCalledWith('orbit');
    canvas.onkeydown!({ key: 'ArrowLeft', preventDefault() {}, stopPropagation() {} } as KeyboardEvent);
    canvas.onwheel!({ ctrlKey: false, deltaY: 40, preventDefault() {} } as WheelEvent);
    expect(manual).toHaveBeenCalledWith('left');
    expect(manual).toHaveBeenCalledWith('out');
    draw();
    const pose = controls.pose();
    controls.dispose();
    expect(canvas.onpointerdown).toBeNull();
    expect(canvas.onwheel).toBeNull();
    const second = open(catalog.slice(-4), 500, 240, pose);
    expect(second.controls.pose()).toEqual(pose);
    second.controls.dispose();
  });
});
