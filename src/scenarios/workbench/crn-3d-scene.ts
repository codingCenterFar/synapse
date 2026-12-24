/**
 * Scientific 3D Bipartite Chemical Reaction Network (CRN) Stage.
 *
 * Coordinate & Visual Principles (Restraint-first, zero decorative clutter):
 *   - X-axis (Left -X -> Right +X): Exact bipartite synthesis step rank.
 *     Every reaction satisfies max(x_inputs) < x_reaction < x_product (strict causal monotonicity).
 *   - Y-axis: Stoichiometric branch / multi-target vertical separation.
 *   - Z-axis: Parallel candidate route depth planes, converging into z -> 0 at shared Hub
 *     intermediates and Target molecules so competing routes never cross in 3D space.
 *   - Molecules: Pure PBR 3D ball-and-stick conformers (`moleculeKit`) scaled proportionally
 *     to physical atom count (`cbrt(N)`), framed only by razor-thin camera-facing optical
 *     reticles (24-tick instrument graduations on topological Hubs, concentric hairlines on Targets,
 *     uncluttered bare conformers for standard precursors).
 *   - Reactions (Bipartite Hyperedges): Compact directional catalytic chevron vertices aligned
 *     along the local reaction vector, joined by C1-smooth bifurcating tapered GLSL light-conductors.
 */
import * as T from 'three';
import { studioSurfaces } from '../../research-space/instrument-surfaces';
import { moleculeKit } from '../../research-space/molecules';
import type { SpatialModel } from '../../spatial/model';
import type { CrnGraph, CrnMolecule, PlanBResult } from './crn';

export type Crn3DCameraPreset = 'oblique' | 'front' | 'top';

export interface ProjectedCrnMarker {
  id: string;
  kind: 'molecule' | 'reaction';
  x: number;
  y: number;
  visible: boolean;
  depth: number;
}

export interface Crn3DTopology {
  crn: CrnGraph;
  visibleMoleculeIds: Set<string>;
  visibleReactionIds: Set<string>;
}

export interface Crn3DHighlights {
  planB: PlanBResult | null;
  failedReactionId: string | null;
  pickedReactionIds: Set<string>;
  selectedReactionId: string | null;
  selectedMoleculeId: string | null;
  spotlightHubId: string | null;
}

export interface Crn3DCallbacks {
  onProject: (markers: ProjectedCrnMarker[]) => void;
  onHover: (target: { kind: 'molecule' | 'reaction'; id: string } | null) => void;
  onSelectMolecule: (molId: string | null) => void;
  onSelectReaction: (rxnId: string | null) => void;
  onContextReaction: (rxnId: string) => void;
  onFailed: () => void;
}

export interface Crn3DController {
  setTopology: (topo: Crn3DTopology) => void;
  setHighlights: (hl: Crn3DHighlights) => void;
  setConformer: (molId: string, model: SpatialModel | undefined) => void;
  setAutoSpin: (enabled: boolean) => void;
  setTheme: (dark: boolean) => void;
  setCameraPreset: (preset: Crn3DCameraPreset) => void;
  focusNode: (id: string) => void;
  triggerPulseAt: (id: string, colorHex?: number) => void;
  resetCamera: () => void;
  zoomBy: (factor: number) => void;
  dispose: () => void;
}

export interface Crn3DLayoutResult {
  molPos: Map<string, T.Vector3>;
  rxnPos: Map<string, T.Vector3>;
  molDepth: Map<string, number>;
  rxnDepth: Map<string, number>;
  rankXs: number[];
  bounds: {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    minZ: number;
    maxZ: number;
  };
}

const TAU = Math.PI * 2;
const HALF_STEP_X = 2.65;

const PALETTE_DARK = {
  target: 0x9180ff,
  targetInner: 0x56e4d2,
  hub: 0xefb04e,
  feedstock: 0x6f96c2,
  rxnNormal: 0x5cb6e6,
  rxnShared: 0xe6ae52,
  planB: 0x2ce6cf,
  failed: 0xff5a82,
  picked: 0xa18eff,
  spotlight: 0x48efe0,
} as const;

const PALETTE_LIGHT = {
  target: 0x5d44e2,
  targetInner: 0x0d9b8a,
  hub: 0xc97b10,
  feedstock: 0x3b6c9e,
  rxnNormal: 0x1d72b8,
  rxnShared: 0xc67910,
  planB: 0x0b9682,
  failed: 0xd92958,
  picked: 0x6546e6,
  spotlight: 0x0b8f9e,
} as const;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function disposeObjectTree(group: T.Object3D) {
  group.traverse((obj) => {
    const mesh = obj as T.Mesh;
    if (mesh.geometry && !mesh.userData.sharedGeo) {
      mesh.geometry.dispose();
    }
    if (mesh.material && !mesh.userData.sharedMat) {
      if (Array.isArray(mesh.material)) mesh.material.forEach((m) => m.dispose());
      else mesh.material.dispose();
    }
  });
  group.clear();
}

/**
 * Computes exact 3D bipartite DAG coordinates:
 * - X: strict reverse topological rank from sink/target products (Left reactants -> Right products).
 * - Y & Z: downstream-consumer barycenter + route-plane depth bias + collision-free slice relaxation.
 */
export function computeScientificCrn3DLayout(
  crn: CrnGraph,
  molIds: string[],
  rxnIds: string[],
): Crn3DLayoutResult {
  const molSet = new Set(molIds.filter((id) => Boolean(crn.molecules[id])));
  const rxnSet = new Set(rxnIds.filter((id) => Boolean(crn.reactions[id])));

  const molPos = new Map<string, T.Vector3>();
  const rxnPos = new Map<string, T.Vector3>();
  const molDepth = new Map<string, number>();
  const rxnDepth = new Map<string, number>();

  if (molSet.size === 0) {
    return {
      molPos,
      rxnPos,
      molDepth,
      rxnDepth,
      rankXs: [0],
      bounds: { minX: -2, maxX: 2, minY: -2, maxY: 2, minZ: -2, maxZ: 2 },
    };
  }

  // 1. Build visible bipartite adjacency (inp -> rxn -> out)
  const molOutRxns = new Map<string, string[]>();
  const molInRxns = new Map<string, string[]>();
  for (const mid of molSet) {
    molOutRxns.set(mid, []);
    molInRxns.set(mid, []);
    molDepth.set(mid, 0);
  }
  for (const rid of rxnSet) {
    const r = crn.reactions[rid];
    if (!r) continue;
    rxnDepth.set(rid, 1);
    if (molSet.has(r.outputId)) {
      molInRxns.get(r.outputId)!.push(rid);
    }
    for (const inp of r.inputIds) {
      if (molSet.has(inp)) {
        molOutRxns.get(inp)!.push(rid);
      }
    }
  }

  // 2. Relax reverse bipartite depth from sinks (depth 0 = rightmost product plane)
  // Cap iterations to prevent infinite loop if an edited cyclic graph is ever passed.
  const maxPasses = molSet.size + rxnSet.size + 2;
  for (let pass = 0; pass < maxPasses; pass++) {
    let changed = false;
    for (const rid of rxnSet) {
      const r = crn.reactions[rid];
      if (!r) continue;
      const outD = molSet.has(r.outputId) ? (molDepth.get(r.outputId) ?? 0) : 0;
      const wantRxnD = outD + 1;
      if ((rxnDepth.get(rid) ?? 0) < wantRxnD) {
        rxnDepth.set(rid, wantRxnD);
        changed = true;
      }
      const curRxnD = rxnDepth.get(rid) ?? 1;
      const wantInpD = curRxnD + 1;
      for (const inp of r.inputIds) {
        if (!molSet.has(inp)) continue;
        if ((molDepth.get(inp) ?? 0) < wantInpD) {
          molDepth.set(inp, wantInpD);
          changed = true;
        }
      }
    }
    if (!changed) break;
  }

  // Pull isolated or pure-feedstock nodes gently toward their immediate consumer if slack > 2
  // ONLY when they have a single consumer, keeping diagrams compact without violating monotonicity!
  for (const mid of molSet) {
    const outs = molOutRxns.get(mid) ?? [];
    const ins = molInRxns.get(mid) ?? [];
    if (ins.length === 0 && outs.length === 1) {
      const rD = rxnDepth.get(outs[0]) ?? 1;
      molDepth.set(mid, rD + 1);
    }
  }

  let maxDepth = 0;
  for (const d of molDepth.values()) maxDepth = Math.max(maxDepth, d);
  for (const d of rxnDepth.values()) maxDepth = Math.max(maxDepth, d);

  const xForDepth = (d: number) => (maxDepth * 0.5 - d) * HALF_STEP_X;

  // 3. Connected components (undirected) so multi-target layouts group shared-hub targets together
  const compId = new Map<string, number>();
  const compSizes: number[] = [];
  let cIdx = 0;
  for (const mid of molSet) {
    if (compId.has(`m:${mid}`)) continue;
    const queue = [`m:${mid}`];
    compId.set(`m:${mid}`, cIdx);
    let size = 0;
    while (queue.length) {
      const cur = queue.shift()!;
      size++;
      if (cur.startsWith('m:')) {
        const id = cur.slice(2);
        const neighbors = [...(molOutRxns.get(id) ?? []), ...(molInRxns.get(id) ?? [])];
        for (const rid of neighbors) {
          const key = `r:${rid}`;
          if (!compId.has(key)) {
            compId.set(key, cIdx);
            queue.push(key);
          }
        }
      } else {
        const r = crn.reactions[cur.slice(2)];
        if (!r) continue;
        const mNeighbors = [r.outputId, ...r.inputIds].filter((id) => molSet.has(id));
        for (const id of mNeighbors) {
          const key = `m:${id}`;
          if (!compId.has(key)) {
            compId.set(key, cIdx);
            queue.push(key);
          }
        }
      }
    }
    compSizes.push(size);
    cIdx++;
  }

  // 4. Route index bias in [-1, +1] for parallel candidate route Z-plane separation
  const routeIndexByTarget = new Map<string, Map<string, number>>();
  for (const rid of rxnSet) {
    const r = crn.reactions[rid];
    if (!r) continue;
    for (const ref of r.routeRefs) {
      let map = routeIndexByTarget.get(ref.targetId);
      if (!map) {
        map = new Map();
        routeIndexByTarget.set(ref.targetId, map);
      }
      if (!map.has(ref.routeId)) {
        map.set(ref.routeId, map.size);
      }
    }
  }

  const rxnRouteBias = new Map<string, number>();
  for (const rid of rxnSet) {
    const r = crn.reactions[rid];
    if (!r || !r.routeRefs.length) {
      rxnRouteBias.set(rid, 0);
      continue;
    }
    let sum = 0;
    let count = 0;
    for (const ref of r.routeRefs) {
      const map = routeIndexByTarget.get(ref.targetId);
      if (!map || map.size <= 1) continue;
      const idx = map.get(ref.routeId) ?? 0;
      const mid = (map.size - 1) * 0.5;
      sum += (idx - mid) / Math.max(0.5, mid);
      count++;
    }
    rxnRouteBias.set(rid, count > 0 ? sum / count : 0);
  }

  // 5. Group nodes by bipartite depth d = 0 .. maxDepth
  interface SliceItem {
    key: string;
    kind: 'molecule' | 'reaction';
    id: string;
    depth: number;
    y: number;
    z: number;
  }

  const byDepth = new Map<number, SliceItem[]>();
  for (let d = 0; d <= maxDepth; d++) byDepth.set(d, []);

  for (const mid of molSet) {
    const d = molDepth.get(mid) ?? 0;
    byDepth.get(d)!.push({ key: `m:${mid}`, kind: 'molecule', id: mid, depth: d, y: 0, z: 0 });
  }
  for (const rid of rxnSet) {
    const d = rxnDepth.get(rid) ?? 1;
    byDepth.get(d)!.push({ key: `r:${rid}`, kind: 'reaction', id: rid, depth: d, y: 0, z: 0 });
  }

  const yzMap = new Map<string, { y: number; z: number }>();

  // 5a. Place d = 0 sinks (Target Product Plane)
  const sinks = byDepth.get(0) ?? [];
  sinks.sort((a, b) => {
    const ca = compSizes[compId.get(a.key) ?? 0] ?? 0;
    const cb = compSizes[compId.get(b.key) ?? 0] ?? 0;
    return (
      cb - ca ||
      (compId.get(a.key) ?? 0) - (compId.get(b.key) ?? 0) ||
      a.id.localeCompare(b.id)
    );
  });

  const singleSinkMode = sinks.length <= 1;
  if (sinks.length === 1) {
    sinks[0].y = 0;
    sinks[0].z = 0;
    yzMap.set(sinks[0].key, { y: 0, z: 0 });
  } else if (sinks.length === 2) {
    sinks[0].y = 2.15;
    sinks[0].z = 1.45;
    sinks[1].y = -2.15;
    sinks[1].z = -1.45;
    yzMap.set(sinks[0].key, { y: sinks[0].y, z: sinks[0].z });
    yzMap.set(sinks[1].key, { y: sinks[1].y, z: sinks[1].z });
  } else {
    const ry = Math.max(2.9, sinks.length * 0.88);
    const rz = Math.max(2.55, sinks.length * 0.76);
    sinks.forEach((s, idx) => {
      // Golden-offset phase ensures no two sinks share either Y or Z projection
      const theta = -0.38 + (idx / sinks.length) * TAU;
      const isolated = (compSizes[compId.get(s.key) ?? 0] ?? 0) <= 7 && compSizes[0] > 8;
      const boost = isolated ? 1.16 : 1.0;
      s.y = Math.cos(theta) * ry * boost;
      s.z = Math.sin(theta) * rz * boost;
      yzMap.set(s.key, { y: s.y, z: s.z });
    });
  }

  // Collect all directed edges (upstream depth > downstream depth) for pass-through clearance
  const allDirectedEdges: { upKey: string; downKey: string; upDepth: number; downDepth: number }[] = [];
  for (const rid of rxnSet) {
    const r = crn.reactions[rid];
    if (!r) continue;
    const rd = rxnDepth.get(rid) ?? 1;
    if (molSet.has(r.outputId)) {
      allDirectedEdges.push({
        upKey: `r:${rid}`,
        downKey: `m:${r.outputId}`,
        upDepth: rd,
        downDepth: molDepth.get(r.outputId) ?? 0,
      });
    }
    for (const inp of r.inputIds) {
      if (!molSet.has(inp)) continue;
      allDirectedEdges.push({
        upKey: `m:${inp}`,
        downKey: `r:${rid}`,
        upDepth: molDepth.get(inp) ?? rd + 1,
        downDepth: rd,
      });
    }
  }

  // 5b. Right-to-Left barycentric propagation (d = 1 .. maxDepth) + intra-slice relaxation
  for (let d = 1; d <= maxDepth; d++) {
    const items = byDepth.get(d) ?? [];
    if (!items.length) continue;

    // Group siblings that share the exact same single downstream consumer for clean symmetric fan-out
    const siblingGroups = new Map<string, SliceItem[]>();

    for (const item of items) {
      const consumers: string[] = [];
      if (item.kind === 'reaction') {
        const outId = crn.reactions[item.id]?.outputId;
        if (outId && molSet.has(outId)) consumers.push(`m:${outId}`);
      } else {
        for (const rid of molOutRxns.get(item.id) ?? []) {
          if ((rxnDepth.get(rid) ?? 0) < d) consumers.push(`r:${rid}`);
        }
      }

      if (consumers.length > 0) {
        let sy = 0;
        let sz = 0;
        for (const ck of consumers) {
          const p = yzMap.get(ck) ?? { y: 0, z: 0 };
          sy += p.y;
          sz += p.z;
        }
        item.y = sy / consumers.length;
        item.z = sz / consumers.length;
      }

      if (item.kind === 'reaction') {
        const bias = rxnRouteBias.get(item.id) ?? 0;
        item.z += bias * (singleSinkMode ? 2.25 : 1.35);
      } else {
        // Molecule inherits average route bias of its incident reactions
        const inc = [...(molOutRxns.get(item.id) ?? []), ...(molInRxns.get(item.id) ?? [])];
        if (inc.length > 0) {
          const avgBias =
            inc.reduce((acc, rid) => acc + (rxnRouteBias.get(rid) ?? 0), 0) / inc.length;
          const m = crn.molecules[item.id];
          const damp = m?.isHub ? 0.35 : 0.85;
          item.z += avgBias * (singleSinkMode ? 2.1 : 1.15) * damp;
        }
      }

      const groupSig = consumers.length === 1 ? consumers[0] : `multi:${item.key}`;
      const grp = siblingGroups.get(groupSig) ?? [];
      grp.push(item);
      siblingGroups.set(groupSig, grp);
    }

    // Symmetric stoichiometric fan-out among siblings feeding the same single consumer
    for (const [sig, grp] of siblingGroups) {
      if (sig.startsWith('multi:') || grp.length <= 1) continue;
      grp.sort((a, b) => {
        if (a.kind === 'molecule' && b.kind === 'molecule') {
          const ma = crn.molecules[a.id];
          const mb = crn.molecules[b.id];
          // Heavy carbon backbone above/center, small co-reagents cleanly fanned
          return (
            Number(Boolean(mb?.isHub)) - Number(Boolean(ma?.isHub)) ||
            (mb?.smiles.length ?? 0) - (ma?.smiles.length ?? 0) ||
            a.id.localeCompare(b.id)
          );
        }
        return (rxnRouteBias.get(a.id) ?? 0) - (rxnRouteBias.get(b.id) ?? 0) || a.id.localeCompare(b.id);
      });

      const mid = (grp.length - 1) * 0.5;
      grp.forEach((item, idx) => {
        const offset = idx - mid;
        if (item.kind === 'molecule') {
          // Reactants merging into 1 reaction split cleanly in Y (classic Y-fork) + subtle 3D Z relief
          item.y += -offset * 2.02;
          item.z += offset * (singleSinkMode ? 0.72 : 0.55);
        } else {
          // Alternative reactions producing 1 product fan prominently in Z (parallel route planes) + Y
          item.y += offset * 1.55;
          item.z += offset * (singleSinkMode ? 1.45 : 1.15);
        }
      });
    }

    // Intra-slice 2D (Y, Z) minimum-distance relaxation so no two nodes in slice d collide
    const minDist = d % 2 === 0 ? 2.85 : 2.38;
    for (let iter = 0; iter < 42; iter++) {
      for (let i = 0; i < items.length; i++) {
        for (let j = i + 1; j < items.length; j++) {
          const a = items[i];
          const b = items[j];
          let dy = b.y - a.y;
          let dz = b.z - a.z;
          let dist = Math.hypot(dy, dz);
          if (dist < minDist) {
            if (dist < 1e-4) {
              const angle = (i * 1.7 + j * 2.3) % TAU;
              dy = Math.cos(angle) * 0.01;
              dz = Math.sin(angle) * 0.01;
              dist = 0.01;
            }
            const push = (minDist - dist) * 0.52;
            const ny = dy / dist;
            const nz = dz / dist;
            a.y -= ny * push;
            a.z -= nz * push;
            b.y += ny * push;
            b.z += nz * push;
          }
        }
      }

      // Gently nudge nodes away from already-routed downstream anchor lines if needed
      for (const e of allDirectedEdges) {
        if (!(e.upDepth > d && e.downDepth < d)) continue;
        const downYZ = yzMap.get(e.downKey);
        if (!downYZ) continue;
        for (const item of items) {
          const dy = item.y - downYZ.y;
          const dz = item.z - downYZ.z;
          const dist = Math.hypot(dy, dz);
          if (dist < 1.35) {
            const push = (1.35 - dist) * 0.25;
            if (dist < 1e-3) {
              item.y += 0.35;
            } else {
              item.y += (dy / dist) * push;
              item.z += (dz / dist) * push;
            }
          }
        }
      }
    }

    for (const item of items) {
      yzMap.set(item.key, { y: item.y, z: item.z });
    }
  }

  // 6. Center Y and Z centroids around 0 for balanced optical framing
  let sumY = 0;
  let sumZ = 0;
  let totalNodes = 0;
  for (const p of yzMap.values()) {
    sumY += p.y;
    sumZ += p.z;
    totalNodes++;
  }
  const cy = totalNodes > 0 ? sumY / totalNodes : 0;
  const cz = totalNodes > 0 ? sumZ / totalNodes : 0;

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  const recordBounds = (v: T.Vector3) => {
    minX = Math.min(minX, v.x);
    maxX = Math.max(maxX, v.x);
    minY = Math.min(minY, v.y);
    maxY = Math.max(maxY, v.y);
    minZ = Math.min(minZ, v.z);
    maxZ = Math.max(maxZ, v.z);
  };

  for (const mid of molSet) {
    const d = molDepth.get(mid) ?? 0;
    const yz = yzMap.get(`m:${mid}`) ?? { y: 0, z: 0 };
    const v = new T.Vector3(xForDepth(d), yz.y - cy, yz.z - cz);
    molPos.set(mid, v);
    recordBounds(v);
  }

  for (const rid of rxnSet) {
    const d = rxnDepth.get(rid) ?? 1;
    const yz = yzMap.get(`r:${rid}`) ?? { y: 0, z: 0 };
    const v = new T.Vector3(xForDepth(d), yz.y - cy, yz.z - cz);
    rxnPos.set(rid, v);
    recordBounds(v);
  }

  const rankXs: number[] = [];
  for (let d = maxDepth; d >= 0; d -= 2) {
    rankXs.push(xForDepth(d));
  }

  if (!Number.isFinite(minX)) {
    minX = -2;
    maxX = 2;
    minY = -2;
    maxY = 2;
    minZ = -2;
    maxZ = 2;
  }

  return {
    molPos,
    rxnPos,
    molDepth,
    rxnDepth,
    rankXs,
    bounds: { minX, maxX, minY, maxY, minZ, maxZ },
  };
}

/**
 * Custom tapered optical light-conductor fiber (adapted from `src/frontier/tree-scene.ts`),
 * extended with fragment-level dashed rendering for broken/failed reaction steps.
 */
interface ReactionFiber {
  tube: T.Mesh;
  u: {
    ink: { value: T.Color };
    signal: { value: number };
    strength: { value: number };
    dashed: { value: number };
    night: { value: number };
  };
  phaseOffset: number;
  active: boolean;
  dispose: () => void;
}

function createReactionFiber(
  curve: T.Curve<T.Vector3>,
  baseRadius: number,
  taperReverse: boolean,
  phaseOffset: number,
  isDark: boolean,
): ReactionFiber {
  const sides = 8;
  const segments = 40;
  const geo = new T.BufferGeometry();
  const coord = new Float32Array((segments + 1) * sides * 3);
  const uv: number[] = [];
  const indices: number[] = [];

  const pts = Array.from({ length: segments + 1 }, (_, i) => curve.getPoint(i / segments));
  const dir = new T.Vector3();
  const up = new T.Vector3();
  const side = new T.Vector3();
  const refUp = new T.Vector3(0, 1, 0);
  const altUp = new T.Vector3(0, 0, 1);

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const c = pts[i];
    dir.subVectors(pts[Math.min(i + 1, segments)], pts[Math.max(i - 1, 0)]).normalize();
    if (Math.abs(dir.dot(refUp)) > 0.92) {
      up.crossVectors(dir, altUp).normalize();
    } else {
      up.crossVectors(dir, refUp).normalize();
    }
    side.crossVectors(up, dir).normalize();

    const taper = taperReverse ? 0.74 + 0.38 * (1 - t) ** 2 : 0.78 + 0.34 * t ** 1.6;
    const r = baseRadius * taper;

    for (let j = 0; j < sides; j++) {
      const ang = (j * TAU) / sides;
      const cx = Math.sin(ang) * r;
      const cy = Math.cos(ang) * r;
      const base = (i * sides + j) * 3;
      coord[base] = c.x + cx * up.x + cy * side.x;
      coord[base + 1] = c.y + cx * up.y + cy * side.y;
      coord[base + 2] = c.z + cx * up.z + cy * side.z;

      uv.push(t, j / sides);
      if (i < segments) {
        const a = i * sides + j;
        const b = i * sides + ((j + 1) % sides);
        indices.push(a, a + sides, b, b, a + sides, b + sides);
      }
    }
  }

  geo.setAttribute('position', new T.Float32BufferAttribute(coord, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  geo.setIndex(indices);

  const u = {
    ink: { value: new T.Color(PALETTE_DARK.rxnNormal) },
    signal: { value: -1 },
    strength: { value: 0.78 },
    dashed: { value: 0 },
    night: { value: isDark ? 1 : 0 },
  };

  const mat = new T.ShaderMaterial({
    side: T.DoubleSide,
    transparent: true,
    depthWrite: false,
    uniforms: u,
    vertexShader: `
      varying vec2 q;
      void main() {
        q = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec2 q;
      uniform vec3 ink;
      uniform float signal;
      uniform float strength;
      uniform float dashed;
      uniform float night;
      void main() {
        if (dashed > 0.5 && fract(q.x * 11.0) > 0.58) discard;
        float stem = 0.5 + 0.5 * cos((q.y + 0.01) * 12.566371);
        float gloss = pow(stem, 3.0);
        float wave = signal < -0.5 ? 0.0 : smoothstep(0.0, 1.0, 1.0 - abs(q.x - signal) * 8.5);
        vec3 nightColor = mix(ink, vec3(1.0), 0.36 * gloss + 0.52 * wave);
        vec3 dayColor = mix(ink * 0.88, min(vec3(1.0), ink * 1.45 + 0.18), 0.25 * gloss + 0.58 * wave);
        vec3 color = mix(dayColor, nightColor, night);
        float baseAlpha = night > 0.5
          ? (0.16 + 0.48 * stem + 0.22 * gloss) * strength + wave * 0.68
          : (0.34 + 0.52 * stem + 0.16 * gloss) * strength + wave * 0.42;
        gl_FragColor = vec4(color, min(0.96, baseAlpha));
        #include <encodings_fragment>
      }
    `,
  });

  const tube = new T.Mesh(geo, mat);
  return {
    tube,
    u,
    phaseOffset,
    active: true,
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}

function buildGraduationLines(radius: number, count: number): T.BufferGeometry {
  const positions = new Float32Array(count * 6);
  for (let i = 0; i < count; i++) {
    const a = (i / count) * TAU;
    const inner = radius + 0.035;
    const outer = radius + (i % 6 === 0 ? 0.115 : 0.072);
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const o = i * 6;
    positions[o] = ca * inner;
    positions[o + 1] = sa * inner;
    positions[o + 2] = 0;
    positions[o + 3] = ca * outer;
    positions[o + 4] = sa * outer;
    positions[o + 5] = 0;
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  return geo;
}

const PRESET_ANGLES: Record<Crn3DCameraPreset, { yaw: number; pitch: number }> = {
  // Subtle front-oblique angle: preserves strict Left (-X) -> Right (+X) flow while separating Z route planes
  oblique: { yaw: -0.30, pitch: 0.24 },
  // Textbook X-Y reaction scheme elevation
  front: { yaw: 0.0, pitch: 0.03 },
  // X-Z parallel route-plane plan view
  top: { yaw: 0.0, pitch: 1.36 },
};

export function mountCrn3DStage(
  canvas: HTMLCanvasElement,
  callbacksRef: { current: Crn3DCallbacks },
): Crn3DController {
  let renderer: T.WebGLRenderer;
  try {
    renderer = new T.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance',
    });
  } catch {
    callbacksRef.current.onFailed();
    return {
      setTopology() {},
      setHighlights() {},
      setConformer() {},
      setAutoSpin() {},
      setTheme() {},
      setCameraPreset() {},
      focusNode() {},
      triggerPulseAt() {},
      resetCamera() {},
      zoomBy() {},
      dispose() {},
    };
  }

  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;

  const scene = new T.Scene();
  // 32° telephoto FOV minimizes perspective distortion across parallel synthesis columns
  const camera = new T.PerspectiveCamera(32, 1, 0.25, 220);

  const studio = studioSurfaces(renderer, scene);
  const kit = moleculeKit();

  let darkTheme = document.documentElement.dataset.theme !== 'light';

  const datumGroup = new T.Group();
  const graphGroup = new T.Group();
  const fxGroup = new T.Group();
  scene.add(datumGroup, graphGroup, fxGroup);

  // Shared precision geometries (disposed once on stage teardown)
  const sharedHairlineRingGeo = new T.TorusGeometry(1, 0.014, 8, 96);
  const sharedFineRingGeo = new T.TorusGeometry(1, 0.009, 6, 88);
  const sharedPlaceholderGeo = new T.SphereGeometry(0.16, 18, 14);
  const sharedMolHitGeo = new T.SphereGeometry(1, 16, 12);
  const sharedRxnNoseGeo = new T.ConeGeometry(0.145, 0.30, 6);
  sharedRxnNoseGeo.rotateX(Math.PI * 0.5); // Point nose along +Z so lookAt(dir) orients tip forward
  sharedRxnNoseGeo.translate(0, 0, 0.05);
  const sharedRxnTailGeo = new T.ConeGeometry(0.145, 0.14, 6);
  sharedRxnTailGeo.rotateX(-Math.PI * 0.5);
  sharedRxnTailGeo.translate(0, 0, -0.17);
  const sharedRxnCollarGeo = new T.TorusGeometry(0.185, 0.012, 8, 36);
  const sharedRxnHitGeo = new T.SphereGeometry(0.46, 14, 10);
  const sharedFloorDotGeo = new T.CircleGeometry(0.055, 16);
  sharedFloorDotGeo.rotateX(-Math.PI * 0.5);
  const sharedPulseRingGeo = new T.RingGeometry(0.48, 0.55, 56);

  const sharedInvisibleHitMat = new T.MeshBasicMaterial({
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });

  interface MolEntry {
    id: string;
    molecule: CrnMolecule;
    group: T.Group;
    modelHolder: T.Group;
    reticleGroup: T.Group;
    primaryRing: T.Mesh;
    primaryRingMat: T.MeshBasicMaterial;
    secondaryRing?: T.Mesh;
    secondaryRingMat?: T.MeshBasicMaterial;
    ticksMat?: T.LineBasicMaterial;
    hitMesh: T.Mesh;
    pos: T.Vector3;
    visualRadius: number;
    curScale: number;
    targetScale: number;
  }

  interface RxnEntry {
    id: string;
    inputIds: string[];
    outputId: string;
    sharedCount: number;
    group: T.Group;
    noseMat: T.MeshStandardMaterial;
    collarMat: T.MeshBasicMaterial;
    hitMesh: T.Mesh;
    fibers: ReactionFiber[];
    pos: T.Vector3;
    curScale: number;
    targetScale: number;
  }

  interface PulseWave {
    mesh: T.Mesh;
    mat: T.MeshBasicMaterial;
    age: number;
  }

  const molEntries = new Map<string, MolEntry>();
  const rxnEntries = new Map<string, RxnEntry>();
  const activeFibers: ReactionFiber[] = [];
  const pulses: PulseWave[] = [];
  const conformers = new Map<string, SpatialModel>();
  const seenNodes = new Set<string>();
  let currentCrn: CrnGraph | null = null;

  let lastHighlights: Crn3DHighlights = {
    planB: null,
    failedReactionId: null,
    pickedReactionIds: new Set(),
    selectedReactionId: null,
    selectedMoleculeId: null,
    spotlightHubId: null,
  };

  let activePreset: Crn3DCameraPreset = 'oblique';
  let defaultRadius = 17.5;
  const defaultCenter = new T.Vector3(0, 0, 0);
  const camTargetGoal = new T.Vector3(0, 0, 0);
  const camTargetCur = new T.Vector3(0, 0, 0);
  const camGoal = { ...PRESET_ANGLES.oblique, radius: 17.5 };
  const camCur = { ...camGoal };

  let currentBounds = { minX: -4, maxX: 4, minY: -2.5, maxY: 2.5, minZ: -2, maxZ: 2 };
  let autoSpin = false;
  let dragMode: 'none' | 'orbit' | 'pan' = 'none';
  let moved = false;
  let pointerButton = 0;
  let dragStart = { x: 0, y: 0 };
  let hoveredPick: { kind: 'molecule' | 'reaction'; id: string } | null = null;
  let width = 0;
  let height = 0;
  let disposed = false;
  let rafId = 0;
  let hasFramedOnce = false;

  function getPalette() {
    return darkTheme ? PALETTE_DARK : PALETTE_LIGHT;
  }

  function computeFitRadius(bounds: typeof currentBounds, aspect: number): number {
    const spanX = Math.max(5.0, bounds.maxX - bounds.minX + 4.4);
    const spanY = Math.max(4.4, bounds.maxY - bounds.minY + 5.1);
    const spanZ = Math.max(2.0, bounds.maxZ - bounds.minZ + 2.5);
    const vFov = T.MathUtils.degToRad(camera.fov);
    const hFov = 2 * Math.atan(Math.tan(vFov * 0.5) * Math.max(0.65, aspect));

    // Account for oblique viewing projection of X/Z width and Y/Z height
    const effWidth = spanX * 0.96 + spanZ * 0.38;
    const effHeight = spanY * 0.98 + spanZ * 0.30;
    const distH = (effWidth * 0.5) / Math.tan(hFov * 0.5);
    const distV = (effHeight * 0.5) / Math.tan(vFov * 0.5);
    return clamp(Math.max(distH, distV) * 1.1, 9.2, 46);
  }

  function syncCanvasSize(): boolean {
    const rect = canvas.getBoundingClientRect();
    const w = Math.floor(rect.width);
    const h = Math.floor(rect.height);
    if (w < 16 || h < 16) return false;
    if (w !== width || h !== height) {
      const firstSize = width === 0;
      width = w;
      height = h;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      defaultRadius = computeFitRadius(currentBounds, camera.aspect);
      if (firstSize) {
        camGoal.radius = defaultRadius;
        camCur.radius = defaultRadius;
      }
    }
    return true;
  }

  function spawnPulse(worldPos: T.Vector3, colorHex: number) {
    const mat = new T.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.75,
      side: T.DoubleSide,
      depthWrite: false,
    });
    const mesh = new T.Mesh(sharedPulseRingGeo, mat);
    mesh.userData.sharedGeo = true;
    mesh.position.copy(worldPos);
    mesh.quaternion.copy(camera.quaternion);
    fxGroup.add(mesh);
    pulses.push({ mesh, mat, age: 0 });
  }

  function estimateDesiredRadius(smiles: string, isTarget: boolean, isHub: boolean): number {
    // Estimate heavy-atom count from SMILES before 3D conformer arrives
    const heavyApprox = Math.max(1, (smiles.match(/[BCNOPSFIbcnops]|Cl|Br/g) ?? []).length);
    const base = clamp(0.36 + 0.16 * Math.cbrt(heavyApprox * 1.75), 0.48, 0.88);
    return isTarget ? base * 1.1 : isHub ? base * 1.05 : base;
  }

  function mountConformerOnEntry(molId: string, model: SpatialModel) {
    const entry = molEntries.get(molId);
    if (!entry) return;
    disposeObjectTree(entry.modelHolder);

    const built = kit.make(model);
    let maxExtent = 0.45;
    built.root.traverse((child) => {
      const m = child as T.Mesh;
      if (m.isMesh) {
        m.userData.sharedGeo = true;
        m.userData.sharedMat = true;
        if (typeof m.userData.atom === 'number') {
          const r = m.position.length() + m.scale.x;
          if (r > maxExtent) maxExtent = r;
        }
      }
    });

    const desiredR = clamp(
      0.32 + 0.162 * Math.cbrt(Math.max(2, model.atoms.length)),
      0.46,
      0.92,
    ) * (entry.molecule.isTarget ? 1.08 : entry.molecule.isHub ? 1.04 : 1.0);

    built.root.scale.setScalar(desiredR / maxExtent);
    // Gentle fixed 3D relief angle so planar aromatic rings face the oblique viewer cleanly
    built.root.rotation.set(0.10, 0.22, 0.0);
    entry.modelHolder.add(built.root);
    entry.visualRadius = desiredR;
    entry.hitMesh.scale.setScalar(desiredR + 0.28);
  }

  function buildReferenceDatum(layout: Crn3DLayoutResult) {
    disposeObjectTree(datumGroup);
    const { bounds, rankXs, molPos } = layout;
    const yFloor = bounds.minY - 1.75;
    const zLo = Math.min(-1.6, bounds.minZ - 1.25);
    const zHi = Math.max(1.6, bounds.maxZ + 1.25);
    const xLo = bounds.minX - 1.1;
    const xHi = bounds.maxX + 1.1;

    // 1. Whisper-faint synthesis stage rank lines along Z + longitudinal rails along X
    const gridVerts: number[] = [];
    for (const rx of rankXs) {
      gridVerts.push(rx, yFloor, zLo, rx, yFloor, zHi);
    }
    gridVerts.push(xLo, yFloor, zLo, xHi, yFloor, zLo);
    gridVerts.push(xLo, yFloor, zHi, xHi, yFloor, zHi);
    if (zLo < -0.2 && zHi > 0.2) {
      gridVerts.push(xLo, yFloor, 0, xHi, yFloor, 0);
    }

    const gridGeo = new T.BufferGeometry();
    gridGeo.setAttribute('position', new T.Float32BufferAttribute(gridVerts, 3));
    const gridMat = new T.LineBasicMaterial({
      color: darkTheme ? 0x5c82ad : 0x7b98bc,
      transparent: true,
      opacity: darkTheme ? 0.14 : 0.18,
    });
    datumGroup.add(new T.LineSegments(gridGeo, gridMat));

    // 2. Delicate vertical drop hairlines from each molecule down to yFloor for unambiguous 3D depth
    const dropVerts: number[] = [];
    const dotMat = new T.MeshBasicMaterial({
      color: darkTheme ? 0x6f96c2 : 0x6d89ad,
      transparent: true,
      opacity: darkTheme ? 0.24 : 0.28,
      depthWrite: false,
    });

    let firstDot: T.Mesh | null = null;
    for (const [mid, pos] of molPos) {
      const m = currentCrn?.molecules[mid];
      const r = estimateDesiredRadius(m?.smiles ?? 'C', Boolean(m?.isTarget), Boolean(m?.isHub));
      const topY = pos.y - r - 0.18;
      if (topY > yFloor + 0.12) {
        dropVerts.push(pos.x, topY, pos.z, pos.x, yFloor, pos.z);
      }
      const dot = new T.Mesh(sharedFloorDotGeo, dotMat);
      dot.position.set(pos.x, yFloor + 0.002, pos.z);
      dot.userData.sharedGeo = true;
      dot.userData.sharedMat = true;
      if (!firstDot) firstDot = dot;
      datumGroup.add(dot);
    }
    if (firstDot) firstDot.userData.sharedMat = false;
    else dotMat.dispose();

    if (dropVerts.length > 0) {
      const dropGeo = new T.BufferGeometry();
      dropGeo.setAttribute('position', new T.Float32BufferAttribute(dropVerts, 3));
      const dropMat = new T.LineBasicMaterial({
        color: darkTheme ? 0x6a90bc : 0x7d99bd,
        transparent: true,
        opacity: darkTheme ? 0.12 : 0.16,
      });
      datumGroup.add(new T.LineSegments(dropGeo, dropMat));
    }
  }

  function applyHighlightState() {
    const {
      planB,
      failedReactionId,
      pickedReactionIds,
      selectedReactionId,
      selectedMoleculeId,
      spotlightHubId,
    } = lastHighlights;

    const planBRxnSet = new Set(planB?.escapeReactionIds ?? []);
    const planBMolSet = new Set(planB?.escapeMoleculeIds ?? []);
    const hasFailure = Boolean(failedReactionId);

    // Local 1-hop neighborhood spotlight for hover or hub focus
    let neighborhood: Set<string> | null = null;
    const focusMol =
      spotlightHubId ?? (hoveredPick?.kind === 'molecule' ? hoveredPick.id : null);
    const focusRxn = hoveredPick?.kind === 'reaction' ? hoveredPick.id : selectedReactionId;

    if (focusMol) {
      neighborhood = new Set<string>([`m:${focusMol}`]);
      for (const [rid, re] of rxnEntries) {
        if (re.inputIds.includes(focusMol) || re.outputId === focusMol) {
          neighborhood.add(`r:${rid}`);
          re.inputIds.forEach((id) => neighborhood!.add(`m:${id}`));
          neighborhood.add(`m:${re.outputId}`);
        }
      }
    } else if (focusRxn && rxnEntries.has(focusRxn)) {
      const re = rxnEntries.get(focusRxn)!;
      neighborhood = new Set<string>([`r:${focusRxn}`, `m:${re.outputId}`]);
      re.inputIds.forEach((id) => neighborhood!.add(`m:${id}`));
    }

    const pal = getPalette();
    for (const [mid, entry] of molEntries) {
      const m = entry.molecule;
      const isEscapeHub = planB?.escapeHubId === mid;
      const isPlanB = planBMolSet.has(mid);
      const isSelected = selectedMoleculeId === mid || spotlightHubId === mid;
      const isHovered = hoveredPick?.kind === 'molecule' && hoveredPick.id === mid;
      const inSpot = neighborhood ? neighborhood.has(`m:${mid}`) : false;

      const dimmed =
        (hasFailure && !isPlanB && !isEscapeHub) ||
        (Boolean(neighborhood) && !inSpot && !isSelected);

      const baseHex = isEscapeHub
        ? pal.planB
        : isPlanB && hasFailure
          ? pal.planB
          : m.isTarget
            ? pal.target
            : m.isHub
              ? pal.hub
              : pal.feedstock;

      entry.primaryRingMat.color.setHex(
        isSelected ? (darkTheme ? 0xffffff : pal.spotlight) : isHovered ? pal.spotlight : baseHex,
      );

      const restingOpacity = m.isTarget
        ? darkTheme ? 0.86 : 0.92
        : m.isHub
          ? darkTheme ? 0.82 : 0.90
          : darkTheme ? 0.16 : 0.30;
      entry.primaryRingMat.opacity = dimmed
        ? 0.08
        : isSelected || isHovered || isEscapeHub
          ? 0.96
          : inSpot
            ? Math.max(0.58, restingOpacity)
            : restingOpacity;

      if (entry.secondaryRingMat) {
        entry.secondaryRingMat.color.setHex(
          isEscapeHub ? pal.planB : m.isTarget ? pal.targetInner : baseHex,
        );
        entry.secondaryRingMat.opacity = dimmed ? 0.06 : isSelected ? 0.88 : darkTheme ? 0.52 : 0.68;
      }

      if (entry.ticksMat) {
        entry.ticksMat.color.setHex(isEscapeHub ? pal.planB : pal.hub);
        entry.ticksMat.opacity = dimmed ? 0.09 : isSelected || isHovered ? 0.88 : darkTheme ? 0.54 : 0.72;
      }

      entry.targetScale = isSelected || isHovered ? 1.12 : dimmed ? 0.92 : 1.0;
    }

    for (const [rid, entry] of rxnEntries) {
      const isFailed = failedReactionId === rid;
      const isPlanB = planBRxnSet.has(rid);
      const isPicked = pickedReactionIds.has(rid);
      const isSelected = selectedReactionId === rid;
      const isHovered = hoveredPick?.kind === 'reaction' && hoveredPick.id === rid;
      const inSpot = neighborhood ? neighborhood.has(`r:${rid}`) : false;

      const dimmed =
        (hasFailure && !isFailed && !isPlanB) ||
        (Boolean(neighborhood) && !inSpot && !isSelected && !isFailed);

      const hex = isFailed
        ? pal.failed
        : isPlanB
          ? pal.planB
          : isPicked
            ? pal.picked
            : isHovered || inSpot
              ? pal.spotlight
              : entry.sharedCount >= 2
                ? pal.rxnShared
                : pal.rxnNormal;

      entry.noseMat.color.setHex(hex);
      entry.noseMat.emissive.setHex(hex);
      entry.noseMat.emissiveIntensity = dimmed
        ? 0.06
        : isSelected || isHovered || isFailed || isPlanB
          ? 0.62
          : 0.24;
      entry.noseMat.opacity = dimmed ? 0.24 : 0.96;

      entry.collarMat.color.setHex(isSelected ? (darkTheme ? 0xffffff : pal.spotlight) : hex);
      entry.collarMat.opacity = dimmed ? 0.10 : isSelected || isHovered ? 0.95 : 0.68;

      entry.targetScale = isSelected || isHovered ? 1.24 : dimmed ? 0.88 : 1.0;

      const fiberStrength = dimmed
        ? darkTheme ? 0.13 : 0.20
        : isFailed
          ? 0.90
          : isPlanB || isPicked || isSelected || isHovered || inSpot
            ? 0.98
            : darkTheme
              ? 0.70
              : 0.90;

      for (const f of entry.fibers) {
        f.u.ink.value.setHex(hex);
        f.u.strength.value = fiberStrength;
        f.u.dashed.value = isFailed ? 1 : 0;
        f.u.night.value = darkTheme ? 1 : 0;
        f.active = !dimmed && !isFailed;
        if (!f.active) f.u.signal.value = -1;
      }
    }
  }

  function setTopology(topo: Crn3DTopology) {
    const { crn, visibleMoleculeIds, visibleReactionIds } = topo;
    currentCrn = crn;

    disposeObjectTree(graphGroup);
    molEntries.clear();
    rxnEntries.clear();
    activeFibers.length = 0;

    const molIds = [...visibleMoleculeIds].filter((id) => Boolean(crn.molecules[id]));
    const rxnIds = [...visibleReactionIds].filter((id) => Boolean(crn.reactions[id]));

    const layout = computeScientificCrn3DLayout(crn, molIds, rxnIds);
    currentBounds = layout.bounds;
    buildReferenceDatum(layout);

    // Shift look-at center slightly downward (-0.36) so molecules + bottom captions sit centered above the bottom toolbar
    defaultCenter.set(
      (layout.bounds.minX + layout.bounds.maxX) * 0.5,
      (layout.bounds.minY + layout.bounds.maxY) * 0.5 - 0.36,
      (layout.bounds.minZ + layout.bounds.maxZ) * 0.5,
    );
    defaultRadius = computeFitRadius(layout.bounds, width > 0 && height > 0 ? width / height : 1.5);

    camTargetGoal.copy(defaultCenter);
    camGoal.radius = defaultRadius;
    if (!hasFramedOnce) {
      hasFramedOnce = true;
      camTargetCur.copy(defaultCenter);
      camCur.radius = defaultRadius;
    }

    // 1. Build Molecule Nodes (Pure 3D ball-and-stick + ultra-fine camera-facing optical reticle)
    for (const mid of molIds) {
      const m = crn.molecules[mid];
      const pos = layout.molPos.get(mid);
      if (!m || !pos) continue;

      const isNew = !seenNodes.has(`m:${mid}`);
      seenNodes.add(`m:${mid}`);

      const group = new T.Group();
      group.position.copy(pos);

      const estR = estimateDesiredRadius(m.smiles, m.isTarget, m.isHub);

      // Camera-facing precision optical reticle
      const pal = getPalette();
      const reticleGroup = new T.Group();
      const baseColor = m.isTarget ? pal.target : m.isHub ? pal.hub : pal.feedstock;
      const ringRadius = estR + (m.isTarget ? 0.25 : m.isHub ? 0.22 : 0.18);

      const primaryRingMat = new T.MeshBasicMaterial({
        color: baseColor,
        transparent: true,
        opacity: m.isTarget ? 0.86 : m.isHub ? 0.82 : 0.16,
        depthWrite: false,
      });
      const primaryRing = new T.Mesh(
        m.isTarget || m.isHub ? sharedHairlineRingGeo : sharedFineRingGeo,
        primaryRingMat,
      );
      primaryRing.scale.setScalar(ringRadius);
      primaryRing.userData.sharedGeo = true;
      reticleGroup.add(primaryRing);

      let secondaryRing: T.Mesh | undefined;
      let secondaryRingMat: T.MeshBasicMaterial | undefined;
      let ticksMat: T.LineBasicMaterial | undefined;

      if (m.isTarget) {
        secondaryRingMat = new T.MeshBasicMaterial({
          color: pal.targetInner,
          transparent: true,
          opacity: 0.52,
          depthWrite: false,
        });
        secondaryRing = new T.Mesh(sharedFineRingGeo, secondaryRingMat);
        secondaryRing.scale.setScalar(ringRadius - 0.085);
        secondaryRing.userData.sharedGeo = true;
        reticleGroup.add(secondaryRing);
      } else if (m.isHub) {
        const ticksGeo = buildGraduationLines(ringRadius, 24);
        ticksMat = new T.LineBasicMaterial({
          color: pal.hub,
          transparent: true,
          opacity: 0.54,
        });
        reticleGroup.add(new T.LineSegments(ticksGeo, ticksMat));
      }

      group.add(reticleGroup);

      // 3D Conformer Holder
      const modelHolder = new T.Group();
      const placeholderMat = new T.MeshBasicMaterial({
        color: baseColor,
        transparent: true,
        opacity: 0.35,
      });
      const placeholder = new T.Mesh(sharedPlaceholderGeo, placeholderMat);
      placeholder.userData.sharedGeo = true;
      modelHolder.add(placeholder);
      group.add(modelHolder);

      // Invisible pick sphere
      const hitMesh = new T.Mesh(sharedMolHitGeo, sharedInvisibleHitMat);
      hitMesh.scale.setScalar(estR + 0.28);
      hitMesh.userData.sharedGeo = true;
      hitMesh.userData.sharedMat = true;
      hitMesh.userData.pickKind = 'molecule';
      hitMesh.userData.pickId = mid;
      group.add(hitMesh);

      const startScale = isNew ? 0.25 : 1.0;
      group.scale.setScalar(startScale);
      graphGroup.add(group);

      molEntries.set(mid, {
        id: mid,
        molecule: m,
        group,
        modelHolder,
        reticleGroup,
        primaryRing,
        primaryRingMat,
        secondaryRing,
        secondaryRingMat,
        ticksMat,
        hitMesh,
        pos,
        visualRadius: estR,
        curScale: startScale,
        targetScale: 1.0,
      });

      const cached = conformers.get(mid);
      if (cached) {
        mountConformerOnEntry(mid, cached);
      }
    }

    // 2. Build Reaction Hyperedge Chevrons & C1-Smooth Bifurcating Optical Fibers
    for (const rid of rxnIds) {
      const r = crn.reactions[rid];
      const pos = layout.rxnPos.get(rid);
      if (!r || !pos) continue;

      const isNew = !seenNodes.has(`r:${rid}`);
      seenNodes.add(`r:${rid}`);

      const outEntry = molEntries.get(r.outputId);
      const inEntries = r.inputIds
        .map((id) => molEntries.get(id))
        .filter((e): e is MolEntry => Boolean(e));

      // Reaction flow tangent vector: centroid(inputs) -> output
      const inCentroid = new T.Vector3();
      if (inEntries.length > 0) {
        for (const ie of inEntries) inCentroid.add(ie.pos);
        inCentroid.divideScalar(inEntries.length);
      } else {
        inCentroid.set(pos.x - HALF_STEP_X, pos.y, pos.z);
      }
      const outPos = outEntry ? outEntry.pos : new T.Vector3(pos.x + HALF_STEP_X, pos.y, pos.z);
      const flowDir = outPos.clone().sub(inCentroid);
      if (flowDir.lengthSq() < 1e-4) flowDir.set(1, 0, 0);
      else flowDir.normalize();

      const group = new T.Group();
      group.position.copy(pos);
      group.lookAt(pos.clone().add(flowDir));

      const pal = getPalette();
      const sharedCount = r.routeRefs.length;
      const initColor = sharedCount >= 2 ? pal.rxnShared : pal.rxnNormal;

      const noseMat = new T.MeshStandardMaterial({
        color: initColor,
        roughness: 0.24,
        metalness: 0.48,
        emissive: initColor,
        emissiveIntensity: 0.24,
        flatShading: true,
        transparent: true,
        opacity: 0.96,
      });

      const nose = new T.Mesh(sharedRxnNoseGeo, noseMat);
      nose.userData.sharedGeo = true;
      const tail = new T.Mesh(sharedRxnTailGeo, noseMat);
      tail.userData.sharedGeo = true;
      tail.userData.sharedMat = true;

      const collarMat = new T.MeshBasicMaterial({
        color: initColor,
        transparent: true,
        opacity: 0.62,
        depthWrite: false,
      });
      const collar = new T.Mesh(sharedRxnCollarGeo, collarMat);
      collar.position.z = -0.04;
      collar.userData.sharedGeo = true;

      const hitMesh = new T.Mesh(sharedRxnHitGeo, sharedInvisibleHitMat);
      hitMesh.userData.sharedGeo = true;
      hitMesh.userData.sharedMat = true;
      hitMesh.userData.pickKind = 'reaction';
      hitMesh.userData.pickId = rid;

      group.add(nose, tail, collar, hitMesh);

      const startScale = isNew ? 0.25 : 1.0;
      group.scale.setScalar(startScale);
      graphGroup.add(group);

      // Build C1-continuous bifurcating optical fibers: Reactants -> Intake Port, Exit Port -> Product
      const fibers: ReactionFiber[] = [];
      const intakePort = pos.clone().addScaledVector(flowDir, -0.22);
      const exitPort = pos.clone().addScaledVector(flowDir, 0.22);

      inEntries.forEach((ie, idx) => {
        const toRxn = intakePort.clone().sub(ie.pos);
        const dist = toRxn.length();
        if (dist < 0.25) return;
        const unit = toRxn.clone().divideScalar(dist);
        const startOffset = Math.min(dist * 0.35, ie.visualRadius + 0.16);
        const start = ie.pos.clone().addScaledVector(unit, startOffset);
        const span = Math.max(0.6, start.distanceTo(intakePort));

        // Depart smoothly toward +X, merge tangentially along flowDir into reaction intake
        const departDir = new T.Vector3(1, unit.y * 0.35, unit.z * 0.35).normalize();
        const c1 = start.clone().addScaledVector(departDir, span * 0.38);
        const c2 = intakePort.clone().addScaledVector(flowDir, -span * 0.38);

        const curve = new T.CubicBezierCurve3(start, c1, c2, intakePort);
        const f = createReactionFiber(curve, 0.032, true, (idx * 0.28) % 1, darkTheme);
        graphGroup.add(f.tube);
        fibers.push(f);
        activeFibers.push(f);
      });

      if (outEntry) {
        const toOut = outEntry.pos.clone().sub(exitPort);
        const dist = toOut.length();
        if (dist >= 0.25) {
          const unit = toOut.clone().divideScalar(dist);
          const endOffset = Math.min(dist * 0.35, outEntry.visualRadius + 0.20);
          const end = outEntry.pos.clone().addScaledVector(unit, -endOffset);
          const span = Math.max(0.6, exitPort.distanceTo(end));

          const arriveDir = new T.Vector3(1, unit.y * 0.3, unit.z * 0.3).normalize();
          const c1 = exitPort.clone().addScaledVector(flowDir, span * 0.38);
          const c2 = end.clone().addScaledVector(arriveDir, -span * 0.38);

          const curve = new T.CubicBezierCurve3(exitPort, c1, c2, end);
          const f = createReactionFiber(curve, 0.038, false, 0.52, darkTheme);
          graphGroup.add(f.tube);
          fibers.push(f);
          activeFibers.push(f);
        }
      }

      rxnEntries.set(rid, {
        id: rid,
        inputIds: r.inputIds,
        outputId: r.outputId,
        sharedCount,
        group,
        noseMat,
        collarMat,
        hitMesh,
        fibers,
        pos,
        curScale: startScale,
        targetScale: 1.0,
      });
    }

    applyHighlightState();
  }

  const raycaster = new T.Raycaster();
  const pointerNdc = new T.Vector2();

  function pickAt(clientX: number, clientY: number): { kind: 'molecule' | 'reaction'; id: string } | null {
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 16 || rect.height < 16) return null;
    pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointerNdc, camera);
    const targets: T.Object3D[] = [
      ...[...rxnEntries.values()].map((e) => e.hitMesh),
      ...[...molEntries.values()].map((e) => e.hitMesh),
    ];
    const hits = raycaster.intersectObjects(targets, false);
    if (!hits.length) return null;
    const hit = hits[0].object;
    if (hit.userData?.pickKind && hit.userData?.pickId) {
      return { kind: hit.userData.pickKind, id: hit.userData.pickId };
    }
    return null;
  }

  const camRight = new T.Vector3();
  const camUp = new T.Vector3();

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 && e.button !== 1 && e.button !== 2) return;
    pointerButton = e.button;
    dragMode = e.button === 1 || e.button === 2 || e.shiftKey ? 'pan' : 'orbit';
    moved = false;
    dragStart = { x: e.clientX, y: e.clientY };
    canvas.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: PointerEvent) => {
    if (dragMode !== 'none') {
      const dx = e.clientX - dragStart.x;
      const dy = e.clientY - dragStart.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
      dragStart = { x: e.clientX, y: e.clientY };

      if (dragMode === 'orbit') {
        camGoal.yaw -= dx * 0.0058;
        camGoal.pitch = clamp(camGoal.pitch + dy * 0.0052, -0.55, 1.44);
      } else {
        const panScale = (camCur.radius * Math.tan(T.MathUtils.degToRad(camera.fov * 0.5)) * 2) / Math.max(240, height);
        camRight.setFromMatrixColumn(camera.matrixWorld, 0);
        camUp.setFromMatrixColumn(camera.matrixWorld, 1);
        camTargetGoal.addScaledVector(camRight, -dx * panScale);
        camTargetGoal.addScaledVector(camUp, dy * panScale);
      }
      return;
    }

    const picked = pickAt(e.clientX, e.clientY);
    if (picked?.kind !== hoveredPick?.kind || picked?.id !== hoveredPick?.id) {
      hoveredPick = picked;
      canvas.style.cursor = picked ? 'pointer' : 'grab';
      applyHighlightState();
      callbacksRef.current.onHover(picked);
    }
  };

  const onPointerUp = (e: PointerEvent) => {
    if (dragMode === 'none') return;
    const finishedButton = pointerButton;
    const wasMoved = moved;
    dragMode = 'none';
    if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);

    if (!wasMoved) {
      const picked = pickAt(e.clientX, e.clientY);
      const pal = getPalette();
      if (finishedButton === 2) {
        if (picked?.kind === 'reaction') {
          const r = rxnEntries.get(picked.id);
          if (r) spawnPulse(r.pos, pal.failed);
          callbacksRef.current.onContextReaction(picked.id);
        }
        return;
      }
      if (finishedButton === 0) {
        if (picked?.kind === 'reaction') {
          const r = rxnEntries.get(picked.id);
          if (r) spawnPulse(r.pos, pal.planB);
          callbacksRef.current.onSelectReaction(picked.id);
          callbacksRef.current.onSelectMolecule(null);
        } else if (picked?.kind === 'molecule') {
          const m = molEntries.get(picked.id);
          if (m) {
            spawnPulse(
              m.pos,
              m.molecule.isTarget ? pal.target : m.molecule.isHub ? pal.hub : pal.planB,
            );
          }
          callbacksRef.current.onSelectMolecule(picked.id);
          callbacksRef.current.onSelectReaction(null);
        } else {
          callbacksRef.current.onSelectMolecule(null);
          callbacksRef.current.onSelectReaction(null);
        }
      }
    }
  };

  const onPointerLeave = () => {
    if (hoveredPick && dragMode === 'none') {
      hoveredPick = null;
      applyHighlightState();
      callbacksRef.current.onHover(null);
    }
  };

  const onContextMenu = (e: MouseEvent) => {
    e.preventDefault();
  };

  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    camGoal.radius = clamp(camGoal.radius * (1 + Math.sign(e.deltaY) * 0.08), 5.5, 52);
  };

  const onContextLost = (e: Event) => {
    e.preventDefault();
    if (!disposed) callbacksRef.current.onFailed();
  };

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointerleave', onPointerLeave);
  canvas.addEventListener('contextmenu', onContextMenu);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('webglcontextlost', onContextLost);

  const projVec = new T.Vector3();
  let lastTime = 0;
  let signalClock = 0;

  function frame(now: number) {
    if (disposed) return;
    rafId = requestAnimationFrame(frame);
    if (!syncCanvasSize()) return;

    const dt = lastTime ? Math.min(0.05, (now - lastTime) / 1000) : 0.016;
    lastTime = now;
    signalClock = (signalClock + dt * 0.34) % 1;

    if (autoSpin && dragMode === 'none' && !hoveredPick) {
      camGoal.yaw += dt * 0.075;
    }

    const damp = 1 - Math.exp(-dt * 9.5);
    camCur.yaw += (camGoal.yaw - camCur.yaw) * damp;
    camCur.pitch += (camGoal.pitch - camCur.pitch) * damp;
    camCur.radius += (camGoal.radius - camCur.radius) * damp;
    camTargetCur.lerp(camTargetGoal, damp);

    camera.position.set(
      camTargetCur.x + camCur.radius * Math.cos(camCur.pitch) * Math.sin(camCur.yaw),
      camTargetCur.y + camCur.radius * Math.sin(camCur.pitch),
      camTargetCur.z + camCur.radius * Math.cos(camCur.pitch) * Math.cos(camCur.yaw),
    );
    camera.lookAt(camTargetCur);

    const spring = 1 - Math.exp(-dt * 12);
    for (const entry of molEntries.values()) {
      entry.curScale += (entry.targetScale - entry.curScale) * spring;
      entry.group.scale.setScalar(entry.curScale);
      // Keep precision optical reticle facing the viewer cleanly from any orbit angle
      entry.reticleGroup.quaternion.copy(camera.quaternion);
    }

    for (const entry of rxnEntries.values()) {
      entry.curScale += (entry.targetScale - entry.curScale) * spring;
      entry.group.scale.setScalar(entry.curScale);
    }

    for (const f of activeFibers) {
      if (f.active) {
        f.u.signal.value = (signalClock + f.phaseOffset) % 1;
      }
    }

    for (let i = pulses.length - 1; i >= 0; i--) {
      const p = pulses[i];
      p.age += dt * 1.9;
      if (p.age >= 1) {
        fxGroup.remove(p.mesh);
        p.mat.dispose();
        pulses.splice(i, 1);
      } else {
        const ease = 1 - (1 - p.age) ** 3;
        p.mesh.quaternion.copy(camera.quaternion);
        p.mesh.scale.setScalar(0.55 + ease * 2.1);
        p.mat.opacity = 0.72 * (1 - p.age);
      }
    }

    renderer.render(scene, camera);

    // Project molecule anchors BELOW each structure and reaction anchors ABOVE each chevron
    const markers: ProjectedCrnMarker[] = [];
    for (const [id, entry] of molEntries) {
      projVec.set(entry.pos.x, entry.pos.y - entry.visualRadius - 0.24, entry.pos.z);
      projVec.project(camera);
      const x = (projVec.x * 0.5 + 0.5) * width;
      const y = (-projVec.y * 0.5 + 0.5) * height;
      const inView =
        projVec.z >= -1 && projVec.z <= 1 && x >= 18 && x <= width - 18 && y >= 14 && y <= height - 18;
      markers.push({ id, kind: 'molecule', x, y, visible: inView, depth: projVec.z });
    }
    for (const [id, entry] of rxnEntries) {
      projVec.set(entry.pos.x, entry.pos.y + 0.34, entry.pos.z);
      projVec.project(camera);
      const x = (projVec.x * 0.5 + 0.5) * width;
      const y = (-projVec.y * 0.5 + 0.5) * height;
      const inView =
        projVec.z >= -1 && projVec.z <= 1 && x >= 18 && x <= width - 18 && y >= 14 && y <= height - 18;
      markers.push({ id, kind: 'reaction', x, y, visible: inView, depth: projVec.z });
    }
    callbacksRef.current.onProject(markers);
  }

  rafId = requestAnimationFrame(frame);

  return {
    setTopology,
    setHighlights(hl) {
      lastHighlights = hl;
      applyHighlightState();
    },
    setConformer(molId, model) {
      if (!model) return;
      conformers.set(molId, model);
      mountConformerOnEntry(molId, model);
    },
    setAutoSpin(enabled) {
      autoSpin = enabled;
    },
    setTheme(dark) {
      darkTheme = dark;
      if (currentCrn) {
        const molIds = [...molEntries.keys()];
        const rxnIds = [...rxnEntries.keys()];
        buildReferenceDatum(computeScientificCrn3DLayout(currentCrn, molIds, rxnIds));
      }
      applyHighlightState();
    },
    setCameraPreset(preset) {
      activePreset = preset;
      const p = PRESET_ANGLES[preset];
      camTargetGoal.copy(defaultCenter);
      camGoal.yaw = p.yaw;
      camGoal.pitch = p.pitch;
      camGoal.radius = preset === 'top' ? defaultRadius * 1.06 : defaultRadius;
    },
    focusNode(id) {
      const pal = getPalette();
      const m = molEntries.get(id);
      const r = rxnEntries.get(id);
      if (m) {
        camTargetGoal.copy(m.pos).lerp(defaultCenter, 0.28);
        camGoal.radius = Math.max(9.5, Math.min(camGoal.radius, defaultRadius * 0.82));
        spawnPulse(m.pos, m.molecule.isTarget ? pal.target : m.molecule.isHub ? pal.hub : pal.planB);
      } else if (r) {
        camTargetGoal.copy(r.pos).lerp(defaultCenter, 0.28);
        camGoal.radius = Math.max(9.5, Math.min(camGoal.radius, defaultRadius * 0.82));
        spawnPulse(r.pos, pal.planB);
      }
    },
    triggerPulseAt(id, colorHex = PALETTE_DARK.failed) {
      const pos = molEntries.get(id)?.pos ?? rxnEntries.get(id)?.pos;
      if (pos) spawnPulse(pos, colorHex);
    },
    resetCamera() {
      const p = PRESET_ANGLES[activePreset];
      camTargetGoal.copy(defaultCenter);
      camGoal.yaw = p.yaw;
      camGoal.pitch = p.pitch;
      camGoal.radius = defaultRadius;
    },
    zoomBy(factor) {
      camGoal.radius = clamp(camGoal.radius * factor, 5.5, 52);
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(rafId);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('contextmenu', onContextMenu);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('webglcontextlost', onContextLost);

      for (const f of activeFibers) f.dispose();
      activeFibers.length = 0;
      disposeObjectTree(datumGroup);
      disposeObjectTree(graphGroup);
      disposeObjectTree(fxGroup);

      sharedHairlineRingGeo.dispose();
      sharedFineRingGeo.dispose();
      sharedPlaceholderGeo.dispose();
      sharedMolHitGeo.dispose();
      sharedRxnNoseGeo.dispose();
      sharedRxnTailGeo.dispose();
      sharedRxnCollarGeo.dispose();
      sharedRxnHitGeo.dispose();
      sharedFloorDotGeo.dispose();
      sharedPulseRingGeo.dispose();
      sharedInvisibleHitMat.dispose();

      kit.dispose();
      studio.dispose();
      renderer.dispose();
      queueMicrotask(() => {
        if (!canvas.isConnected && !renderer.getContext().isContextLost()) {
          renderer.forceContextLoss();
        }
      });
    },
  };
}
