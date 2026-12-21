import * as T from 'three';
import { voteLights } from './spatial-vote-lights';
import type { BallotView } from './spatial-ballot';
import {
  actorColors,
  signalPaths,
  type Signal,
  type ConferenceLayout,
  type ConferenceActivity,
} from './spatial-council';
import type { studioSurfaces } from '../research-space/instrument-surfaces';
type Palette = ReturnType<typeof studioSurfaces>['palette'];

// These devices share a camera, material environment and depth buffer with the
// chemistry scene. They are interface objects, never atoms or reaction links.
export function councilOrbits(scene: T.Scene, palette: Palette, reduced: MediaQueryList) {
  const group = new T.Group();
  scene.add(group);
  const surfaces = new Set<T.Material>();
  const geometries = new Set<T.BufferGeometry>();
  const surface = <M extends T.Material>(m: M) => {
    surfaces.add(m);
    return m;
  };
  const own = <G extends T.BufferGeometry>(g: G) => {
    geometries.add(g);
    return g;
  };
  const solid = (parent: T.Group, g: T.BufferGeometry, m: T.Material) => {
    const mesh = new T.Mesh(own(g), m);
    parent.add(mesh);
    return mesh;
  };
  const accents = actorColors.map((color) => new T.Color(color));
  const signals = {
    match: accents[2],
    gap: accents[1],
    conflict: new T.Color('#fb6b6e'),
    queued: new T.Color('#8198b0'),
    running: accents[2],
  };
  const white = new T.Color(0xffffff);
  const rim = own(new T.TorusGeometry(0.415, 0.013, 8, 80));
  const halo = own(new T.TorusGeometry(0.52, 0.009, 8, 80));
  const core = own(new T.SphereGeometry(0.17, 28, 18));
  const bead = own(new T.SphereGeometry(1, 14, 12));
  const platform = own(new T.CylinderGeometry(0.46, 0.41, 0.092, 64));
  const satellite = own(new T.SphereGeometry(0.046, 16, 10));
  const shapes = [
    new T.IcosahedronGeometry(0.342),
    new T.OctahedronGeometry(0.36),
    new T.DodecahedronGeometry(0.333),
    new T.BoxGeometry(0.48, 0.48, 0.48),
  ];
  const stations = shapes.map((geo, i) => {
    const station = new T.Group();
    const shell = new T.Group(),
      floor = new T.Group(),
      frame = new T.Group();
    station.add(shell, floor, frame);
    const color = accents[i];
    const light = surface(new T.MeshBasicMaterial({ color }));
    const pigment = surface(
      new T.MeshStandardMaterial({
        color,
        metalness: 0.55,
        roughness: 0.16,
        emissive: color,
        emissiveIntensity: 0.23,
        envMapIntensity: 1.9,
        vertexColors: true,
        flatShading: true,
        transparent: true,
        opacity: 0.89,
        depthWrite: false,
      }),
    );
    const cage = surface(
      new T.LineBasicMaterial({
        color: color.clone().lerp(new T.Color(0xffffff), 0.72),
        transparent: true,
        opacity: 0.8,
      }),
    );
    // Keep each facet optically distinct even under a uniform environment.
    const normals = geo.getAttribute('normal');
    const facets = new Float32Array(normals.count * 3);
    for (let v = 0; v < normals.count; v++) {
      const value =
        0.3 + 0.65 * (0.5 + normals.getY(v) * 0.32 + normals.getX(v) * 0.27 + normals.getZ(v) * 0.2);
      facets.set([value, value, value], v * 3);
    }
    geo.setAttribute('color', new T.BufferAttribute(facets, 3));
    solid(shell, geo, pigment);
    shell.add(new T.LineSegments(own(new T.EdgesGeometry(geo)), cage));
    solid(shell, core, light);
    const frameMesh = solid(frame, rim, palette.chrome);
    frameMesh.rotation.x = 0.97;
    frame.rotation.z = [0.53, -0.67, 0.76, -0.74][i];
    const band = solid(frame, halo, light);
    band.rotation.x = -1.22;
    const marker = solid(frame, satellite, palette.ceramic);
    marker.position.set(0.52, 0, 0);
    floor.position.y = -0.45;
    floor.rotation.x = 0.245;
    solid(floor, platform, palette.graphite);
    const collar = solid(floor, rim, palette.silver);
    collar.rotation.x = Math.PI / 2;
    collar.position.y = -0.02;
    collar.scale.setScalar(1.066);
    const iris = solid(floor, rim, light);
    iris.rotation.x = Math.PI / 2;
    iris.position.y = 0.05;
    iris.scale.setScalar(0.59);
    const edge = solid(floor, rim, light);
    edge.rotation.x = Math.PI / 2;
    edge.position.y = 0.048;
    const scan = surface(
      new T.MeshBasicMaterial({ color, transparent: true, depthWrite: false, opacity: 0.6 }),
    );
    const wave = solid(floor, halo, scan);
    wave.rotation.x = Math.PI / 2;
    station.visible = false;
    group.add(station);
    return { station, shell, frame, pigment, light, cage, wave, scan, mix: 0, start: 0 };
  });
  const streams = Array.from({ length: 3 }, () => {
    const stroke = surface(new T.MeshBasicMaterial({ transparent: true, opacity: 0.83, depthWrite: false }));
    const glint = surface(new T.MeshBasicMaterial({ color: 0xffffff }));
    const glow = surface(new T.MeshBasicMaterial({ transparent: true, opacity: 0.26, depthWrite: false }));
    const orb = solid(group, bead, glint);
    const aura = solid(group, bead, glow);
    orb.visible = aura.visible = false;
    const arc = new T.CubicBezierCurve3();
    return {
      arc,
      stroke,
      glint,
      orb,
      glow,
      aura,
      line: undefined as T.Mesh<T.TubeGeometry> | undefined,
      enabled: false,
    };
  });
  let layout: ConferenceLayout | undefined;
  let focus: ConferenceActivity | undefined;
  let voting: ReturnType<typeof voteLights> | undefined;
  let board: BallotView | undefined;
  let stamp = '';
  let changed = 0;
  let initialized = false;
  function link({ slot, points }: Signal, from: number) {
    const { width, height, diameter } = layout!;
    const curve = streams[slot];
    const { arc } = curve;
    const dz = slot === 1 ? -diameter * 0.85 : slot === 2 ? -140 : -90;
    const [start, p1, p2, end] = points.map(
      ({ x, y }, i) => new T.Vector3(x - width * 0.5, height * 0.5 - y, dz + [0, 25, -45, 0][i]),
    );
    if (!curve.line || ![start, p1, p2, end].every((v, i) => v.equals([arc.v0, arc.v1, arc.v2, arc.v3][i]))) {
      arc.v0.copy(start);
      arc.v1.copy(p1);
      arc.v2.copy(p2);
      arc.v3.copy(end);
      arc.updateArcLengths();
      const g = new T.TubeGeometry(arc, 46, slot === 2 ? 0.72 : 1.15, 6, false);
      if (curve.line) {
        curve.line.geometry.dispose();
        curve.line.geometry = g;
      } else {
        curve.line = new T.Mesh(g, curve.stroke);
        group.add(curve.line);
      }
    }
    const color =
      !focus?.review || slot === 0 ? accents[from] : slot === 1 ? signals[focus.review] : accents[4];
    curve.stroke.color.copy(color);
    curve.glow.color.copy(color);
    curve.glint.color.copy(color).lerp(white, 0.65);
    curve.enabled = true;
  }
  function update(l: ConferenceLayout, next: ConferenceActivity, ballot?: BallotView) {
    const time = performance.now();
    if (next.stamp !== stamp || !initialized) {
      stamp = next.stamp;
      changed = time;
    }
    layout = l;
    focus = next;
    const { table, width, height } = l;
    stations.forEach((slot, i) => {
      const seat = table.seats[i];
      if (!seat) {
        slot.station.visible = false;
        return;
      }
      if (!slot.station.visible) slot.start = time + i * 84;
      slot.station.visible = true;
      slot.station.position.set(seat.x - width * 0.5, height * 0.5 - seat.y, 40 + seat.y * 0.1);
    });
    streams.forEach((s) => {
      s.enabled = false;
    });
    board = ballot;
    if (board?.phase) voting ??= voteLights(group, reduced);
    voting?.update(l, board, next.selectedIndex);
    if (!board?.phase) for (const path of signalPaths(l, next)) link(path, next.source);
    initialized = true;
  }
  function draw(time: number, ease: number) {
    if (!layout || !focus) return false;
    const { source, peer, selectedIndex, speaking, review } = focus;
    const seats = layout.table.seats;
    const motion = !reduced.matches && speaking;
    let moving = voting?.draw(time) || motion;
    stations.forEach((s, i) => {
      const seat = seats[i];
      if (!seat) return;
      const age = reduced.matches ? 1 : T.MathUtils.clamp((time - s.start) / 590, 0, 1);
      const scale = age * age * (3 - 2 * age);
      const evaluating =
        board?.phase === 'voting' || (board?.phase === 'assessing' && board.seats[i]?.assessing);
      const target = board?.phase
        ? evaluating || i === selectedIndex
          ? 1
          : board.seats[i]?.branch
            ? 0.45
            : 0
        : i === source
          ? 1
          : i === peer
            ? 0.65
            : i === selectedIndex
              ? 0.48
              : 0;
      s.mix += (target - s.mix) * ease;
      if (Math.abs(s.mix - target) > 0.002 || age < 1) moving = true;
      const active = (motion && i === source) || (!reduced.matches && evaluating);
      const drift = active ? Math.sin(time * 0.004) : 0;
      s.shell.position.y = 0.035 + drift * 0.041;
      s.shell.rotation.set(0.36 + 0.15 * i, 0.62 + i * 0.49 + scale * 1.9 + s.mix, drift * 0.25 - 0.18);
      s.frame.rotation.y = (1 - scale) * 3.14 + s.mix * 0.59 + drift * 0.23;
      s.frame.position.y = s.shell.position.y;
      s.pigment.emissiveIntensity = 0.11 + s.mix * 0.2;
      s.light.color.copy(accents[i]).multiplyScalar(1 + s.mix * 0.72);
      s.cage.opacity = 0.4 + s.mix * 0.43;
      s.wave.scale.setScalar(1.08 + (active ? ((time * 0.0008) % 1) * 0.42 : s.mix * 0.11));
      s.scan.color.copy(review && i === source ? signals[review] : accents[i]);
      s.scan.opacity = active ? (1 - ((time * 0.0008) % 1)) * 0.91 : 0.2 + 0.55 * s.mix;
      s.station.scale.setScalar(seat.size * scale * (0.91 + 0.095 * s.mix));
    });
    for (const [slot, s] of streams.entries()) {
      if (s.line) s.line.visible = s.enabled;
      const checking = review === 'running' && slot === 1;
      const flow = s.enabled && !reduced.matches && review !== 'queued' && (motion || time - changed < 1520);
      s.aura.visible = s.orb.visible = flow;
      if (!s.enabled) continue;
      const t = (time - changed) / (checking ? 945 : 1520);
      const progress = reduced.matches || review === 'queued' ? 1 : T.MathUtils.clamp(t * 3, 0, 1);
      s.line?.geometry.setDrawRange(0, Math.round(progress * 46) * 6 * 6);
      s.stroke.opacity = review === 'queued' ? 0.4 : speaking ? 0.88 : 0.59;
      if (flow) {
        const k = Math.max(0, t) % 1;
        s.arc.getPointAt(k, s.orb.position);
        s.aura.position.copy(s.orb.position);
        s.orb.scale.setScalar(checking ? 3.9 : 2.8);
        s.aura.scale.setScalar(checking ? 8.5 : 6);
        moving = true;
      }
    }
    return moving;
  }
  function dispose() {
    voting?.dispose();
    streams.forEach((s) => s.line?.geometry.dispose());
    surfaces.forEach((m) => m.dispose());
    geometries.forEach((g) => g.dispose());
    scene.remove(group);
  }
  return { update, draw, dispose };
}
