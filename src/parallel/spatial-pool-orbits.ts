import * as T from 'three';
import { actorColors } from './spatial-council';
import { assignmentPaths, type PoolProjection, type Path } from './spatial-pool';

// The upper orbit and the research deck use the same camera. The eight
// reusable crystals are shared between reserve models and new assignments.
export function poolOrbits(scene: T.Scene, reduced: MediaQueryList) {
  const team = new T.Group();
  scene.add(team);
  const core = new T.OctahedronGeometry(1);
  const halo = new T.TorusGeometry(1.24, 0.055, 6, 36);
  const inbound = new T.CubicBezierCurve3(),
    receipt = new T.CubicBezierCurve3(),
    outbound = new T.CubicBezierCurve3();
  const slots = Array.from({ length: 8 }, () => {
    const mat = new T.MeshStandardMaterial({
      metalness: 0.45,
      roughness: 0.25,
      flatShading: true,
      emissiveIntensity: 0.31,
    });
    const ring = new T.MeshBasicMaterial();
    const crystal = new T.Mesh(core, mat),
      rim = new T.Mesh(halo, ring);
    const group = new T.Group();
    group.add(crystal, rim);
    team.add(group);
    function color(tone: T.ColorRepresentation) {
      mat.color.set(tone);
      mat.emissive.set(tone);
      ring.color.set(tone);
    }
    return { group, mat, ring, rim, crystal, color };
  });
  const signal = new T.Mesh(new T.SphereGeometry(2.9, 10, 8), new T.MeshBasicMaterial());
  team.add(signal);
  let projection: PoolProjection;
  let started = 0;
  let leaving: { id: string; at: number; deliver: boolean } | undefined;
  let joining: { actor: number; at: number; curve: T.CubicBezierCurve3 }[] = [];
  function update(p: PoolProjection) {
    const { width, height, reviewer, returned, nodes } = p;
    const now = performance.now();
    function curve(arc: T.CubicBezierCurve3, points: Path) {
      [arc.v0, arc.v1, arc.v2, arc.v3].forEach((v, i) =>
        v.set(points[i].x - width * 0.5, height * 0.5 - points[i].y, [24, 35, -80, 12][i]),
      );
      return arc;
    }
    if (projection?.forming !== p.forming || projection?.width !== width || projection?.height !== height) {
      joining = assignmentPaths(projection, p).map(({ actor, points }) => ({
        actor,
        at: now + actor * 64,
        curve: curve(new T.CubicBezierCurve3(), points),
      }));
    }
    const previous = projection?.reviewer;
    if (previous?.id !== reviewer?.id) {
      started = now;
      leaving = previous && {
        id: previous.id,
        at: now,
        deliver: returned?.id === previous.id && !!p.handoff,
      };
      if (leaving) outbound.copy(inbound);
    }
    projection = p;
    curve(inbound, p.arrival);
    if (p.handoff) curve(receipt, p.handoff);
    const verification = returned?.result?.verification;
    signal.material.color.set(
      verification === 'gap' ? 0xffad4d : verification === 'conflict' ? 0xff616d : 0x28cdb6,
    );
    slots.forEach(({ group, color }, i) => {
      const node = nodes[i];
      group.visible = !!node;
      if (!node) return;
      const tone = {
        checking: 0x16dfb9,
        paused: 0xffb34f,
        waiting: 0xfac779,
        failed: 0xff616d,
        excluded: 0x8195aa,
        pinned: 0xb08bff,
        chair: 0xb08bff,
        ready: 0x5eb7ff,
        candidate: 0x5eb7ff,
      };
      color(tone[node.state]);
    });
  }
  function draw(time: number) {
    const { width, height, reviewer, returned, nodes } = projection;
    const age = reduced.matches ? Infinity : Math.max(0, time - started);
    const live = reviewer?.state === 'checking';
    const since = leaving && !reduced.matches ? Math.max(0, time - leaving.at) : Infinity;
    const deliver = leaving?.deliver && returned && leaving.id === returned.id;
    const delay = deliver ? 580 : 0;
    let moving = (!reduced.matches && live) || since < delay + 1050;
    signal.visible = (!reduced.matches && live) || !!(deliver && since < 900);
    if (signal.visible)
      (live ? inbound : receipt).getPoint(live ? (age / 1300) % 1 : since / 900, signal.position);
    nodes.forEach((node, i) => {
      const { group, rim, crystal } = slots[i];
      const active = node === reviewer;
      const retreat = leaving?.id === node.id && since < delay + 1050;
      const mix = active
        ? live
          ? T.MathUtils.smootherstep(age, 0, 860)
          : 1
        : retreat
          ? 1 - T.MathUtils.smootherstep(since, delay, delay + 1050)
          : 0;
      const pulse = moving && (active || retreat) ? Math.min(age, 1e6) / 880 : 0;
      if (mix > 0) (active ? inbound : outbound).getPoint(mix, group.position);
      else group.position.set(node.iconX - width * 0.5, height * 0.5 - node.y, 24);
      group.visible = mix > 0 || node.width >= 44;
      const radius = node.width >= 44 ? 5.8 : 0;
      group.scale.setScalar(radius + (projection.dockSize - radius) * mix);
      crystal.rotation.set(0.42, i * 0.72 + pulse * 1.85, 0.11);
      rim.rotation.set(0.83, Math.sin(pulse + i) * 0.4, 0.65);
    });
    joining.forEach(({ at, curve, actor }, i) => {
      const slot = slots[nodes.length + i];
      if (!slot) return;
      const t = reduced.matches ? 1 : T.MathUtils.smootherstep(time - at, 0, 900);
      slot.group.visible = t < 1;
      if (t === 1) return;
      moving = true;
      slot.color(actorColors[actor]);
      curve.getPoint(t, slot.group.position);
      slot.group.scale.setScalar((5 + 7 * t) * (1 - T.MathUtils.smoothstep(t, 0.8, 1)));
      slot.group.rotation.set(0.42, 6 * t, 0.2);
    });
    if (!moving) {
      joining = [];
      leaving = undefined;
    }
    return moving;
  }
  function dispose() {
    scene.remove(team);
    for (const s of slots) {
      s.mat.dispose();
      s.ring.dispose();
    }
    signal.geometry.dispose();
    signal.material.dispose();
    core.dispose();
    halo.dispose();
  }
  return { update, draw, dispose };
}
