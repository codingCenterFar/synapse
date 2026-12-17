import * as T from 'three';

type Ball = { x: number; y: number; z: number; radius: number };
type Surface = { positions: Float32Array; normals: Float32Array; indices: Uint32Array };

// Display geometry only. The radii are taken from the rendered spheres, not
// chemical data. Each smooth kernel is zero outside 1.5 display radii.
const support = 1.5;
const inflation = 1.8;
const gridBudget = 880_000;
const axes = [0, 1, 2] as const;

// Precompute the crossing edges of each of the 256 possible cell masks.
// Corner bits encode offsets along x, y and z respectively.
const crossings = Array.from({ length: 256 }, (_, mask) => {
  const edges: { corner: number; axis: number }[] = [];
  for (let corner = 0; corner < 8; corner++)
    for (const axis of axes) {
      const bit = 1 << axis;
      if ((corner & bit) === 0 && ((mask >> corner) & 1) !== ((mask >> (corner + bit)) & 1))
        edges.push({ corner, axis });
    }
  return edges;
});

// Disconnected fragments get separate grids. An empty gap between two small
// components must not reduce the detail on either one.
function fragments(balls: Ball[]) {
  const groups: Ball[][] = [];
  const rest = balls.slice();
  while (rest.length) {
    const group = [rest.pop()!];
    for (let i = 0; i < group.length; i++) {
      const a = group[i];
      for (let j = rest.length - 1; j >= 0; j--) {
        const b = rest[j];
        const span = support * (a.radius + b.radius);
        if ((a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2 <= span * span) {
          group.push(b);
          rest[j] = rest[rest.length - 1];
          rest.pop();
        }
      }
    }
    groups.push(group);
  }
  return groups;
}

function surface(balls: Ball[], budget: number): Surface {
  const low = [Infinity, Infinity, Infinity],
    high = [-Infinity, -Infinity, -Infinity];
  let radius = 0;
  for (const atom of balls) {
    const center = [atom.x, atom.y, atom.z];
    radius += atom.radius;
    for (const axis of axes) {
      low[axis] = Math.min(low[axis], center[axis] - support * atom.radius);
      high[axis] = Math.max(high[axis], center[axis] + support * atom.radius);
    }
  }
  const size = high.map((max, i) => max - low[i]);
  const dims = (cell: number) => size.map((n) => Math.ceil(n / cell) + 6);
  let cell = radius / balls.length / 8;
  let [w, h, d] = dims(cell);
  while (w * h * d > budget) {
    cell *= Math.max(1.025, Math.cbrt((w * h * d) / budget));
    [w, h, d] = dims(cell);
  }
  const [x0, y0, z0] = low.map((v) => v - 2.125 * cell);
  const stride = [1, w, w * h];
  const corners = [0, 1, w, w + 1, w * h, w * h + 1, w * h + w, w * h + w + 1];
  const field = new Float32Array(w * h * d);
  for (const b of balls) {
    const cx = (b.x - x0) / cell,
      cy = (b.y - y0) / cell,
      cz = (b.z - z0) / cell;
    const r = (support * b.radius) / cell,
      k = 1.8 / (r * r);
    for (let z = Math.ceil(cz - r); z <= cz + r; z++) {
      const dz = (z - cz) ** 2;
      for (let y = Math.ceil(cy - r); y <= cy + r; y++) {
        const dy = dz + (y - cy) ** 2;
        const offset = z * w * h + y * w;
        for (let x = Math.ceil(cx - r); x <= cx + r; x++) {
          // (1.8 * (1 - dist² / support²))^4 equals one on an
          // isolated display sphere and smoothly blends overlapping spheres.
          const f = 1.8 - k * (dy + (x - cx) ** 2);
          if (f > 0) field[offset + x] += f * f * f * f;
        }
      }
    }
  }

  // Indexed surface nets. Pack the cell's sign mask and its vertex number
  // together, so only occupied cells contribute to the final GPU buffers.
  const cells = new Uint32Array(field.length);
  let count = 0,
    quads = 0;
  for (let z = 1; z < d - 2; z++)
    for (let y = 1; y < h - 2; y++)
      for (let x = 1; x < w - 2; x++) {
        const at = (z * h + y) * w + x;
        let mask = 0;
        for (let c = 0; c < 8; c++) if (field[at + corners[c]] >= 1) mask |= 1 << c;
        if (mask === 0 || mask === 255) continue;
        cells[at] = (count++ << 8) | mask;
        for (const axis of axes) if (((mask >> (1 << axis)) & 1) !== (mask & 1)) quads++;
      }
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const indices = new Uint32Array(quads * 6);
  function span(a: number, b: number) {
    const i = a * 3,
      j = b * 3;
    return (
      (positions[i] - positions[j]) ** 2 +
      (positions[i + 1] - positions[j + 1]) ** 2 +
      (positions[i + 2] - positions[j + 2]) ** 2
    );
  }
  let cursor = 0;
  for (let at = 0; at < cells.length; at++) {
    const mask = cells[at] & 255;
    if (!mask) continue;
    const id = cells[at] >>> 8;
    const edges = crossings[mask];
    let x = 0,
      y = 0,
      z = 0,
      nx = 0,
      ny = 0,
      nz = 0;
    for (const { corner, axis } of edges) {
      const a = at + corners[corner],
        b = a + stride[axis];
      const t = (1 - field[a]) / (field[b] - field[a]),
        s = 1 - t;
      x += (corner & 1) + (axis === 0 ? t : 0);
      y += ((corner >> 1) & 1) + (axis === 1 ? t : 0);
      z += (corner >> 2) + (axis === 2 ? t : 0);
      // Interpolate outward gradients at the actual crossings, not triangle normals.
      nx += s * (field[a - 1] - field[a + 1]) + t * (field[b - 1] - field[b + 1]);
      ny += s * (field[a - w] - field[a + w]) + t * (field[b - w] - field[b + w]);
      nz += s * (field[a - w * h] - field[a + w * h]) + t * (field[b - w * h] - field[b + w * h]);
    }
    const i = 3 * id;
    positions[i] = x0 + cell * ((at % w) + x / edges.length);
    positions[i + 1] = y0 + cell * ((Math.floor(at / w) % h) + y / edges.length);
    positions[i + 2] = z0 + cell * (Math.floor(at / (w * h)) + z / edges.length);
    const length = Math.hypot(nx, ny, nz);
    normals[i] = length ? nx / length : 0;
    normals[i + 1] = length ? ny / length : 1;
    normals[i + 2] = length ? nz / length : 0;
    for (const axis of axes) {
      if (((mask >> (1 << axis)) & 1) === (mask & 1)) continue;
      // Each crossing is owned by exactly one cell; wind the two triangles
      // outwards so the transparent back surface never obscures the atoms.
      const a = stride[(axis + (mask & 1 ? 1 : 2)) % 3],
        b = stride[(axis + (mask & 1 ? 2 : 1)) % 3];
      const previous = cells[at - a] >>> 8,
        opposite = cells[at - a - b] >>> 8,
        next = cells[at - b] >>> 8;
      // Avoid a sliver along cells grazed by a nearly tangential surface.
      if (span(id, opposite) <= span(previous, next)) {
        indices[cursor++] = id;
        indices[cursor++] = previous;
        indices[cursor++] = opposite;
        indices[cursor++] = id;
        indices[cursor++] = opposite;
        indices[cursor++] = next;
      } else {
        indices[cursor++] = id;
        indices[cursor++] = previous;
        indices[cursor++] = next;
        indices[cursor++] = previous;
        indices[cursor++] = opposite;
        indices[cursor++] = next;
      }
    }
  }
  return { positions, normals, indices };
}

function geometryFor(balls: Ball[]) {
  const surfaces = fragments(balls).map((group) =>
    surface(group, Math.ceil((gridBudget * group.length) / balls.length)),
  );
  // Keep the original typed buffers for the common single-fragment case.
  let { positions, normals, indices } = surfaces[0];
  if (surfaces.length > 1) {
    const points = surfaces.reduce((n, s) => n + s.positions.length, 0);
    positions = new Float32Array(points);
    normals = new Float32Array(points);
    indices = new Uint32Array(surfaces.reduce((n, s) => n + s.indices.length, 0));
    let vertex = 0,
      offset = 0;
    for (const data of surfaces) {
      positions.set(data.positions, vertex);
      normals.set(data.normals, vertex);
      for (const i of data.indices) indices[offset++] = i + vertex / 3;
      vertex += data.positions.length;
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.BufferAttribute(positions, 3));
  g.setAttribute('normal', new T.BufferAttribute(normals, 3));
  g.setIndex(new T.BufferAttribute(positions.length / 3 <= 65535 ? new Uint16Array(indices) : indices, 1));
  g.computeBoundingSphere();
  return g;
}

const vertexShader = `
  varying vec3 surfaceNormal;
  varying vec3 viewDirection;
  varying vec3 local;
  void main(){
    local = position;
    vec4 cameraPoint = modelViewMatrix * vec4(position, 1.0);
    surfaceNormal = normalMatrix * normal;
    viewDirection = -cameraPoint.xyz;
    gl_Position = projectionMatrix * cameraPoint;
  }
`;

const fragmentShader = `
  uniform float opacity;
  uniform float night;
  uniform float frequency;
  varying vec3 surfaceNormal;
  varying vec3 viewDirection;
  varying vec3 local;
  void main(){
    vec3 n = normalize(surfaceNormal);
    vec3 view = normalize(viewDirection);
    float grazing = 1.0-clamp(abs(dot(n,view)),0.0,1.0);
    float rim = grazing*grazing;
    vec3 r = reflect(-view,n);
    float softbox = pow(max(dot(r,normalize(vec3(-.53,.74,.43))),0.0),20.0);
    float glint = pow(max(dot(r,normalize(vec3(.63,.46,.31))),0.0),90.0);
    // Parallel geometric sections in molecule space. Fade with pixel footprint.
    float h = dot(local,normalize(vec3(.19,.93,.35)))*frequency;
    float footprint = max(fwidth(h),.0001);
    float contour = (1.0-smoothstep(.05,.86,abs(fract(h)-.5)/footprint)) *
      (1.0-smoothstep(.20,.62,footprint));
    vec3 cyan = mix(vec3(.003,.38,.48),vec3(.035,.91,.87),night);
    vec3 ice = mix(vec3(.035,.19,.64),vec3(.23,.56,1.0),night);
    vec3 color = mix(ice,cyan,clamp(.53+.43*n.y-.24*n.x,0.0,1.0));
    color = mix(color,vec3(.92,1.0,1.0),(.18+.44*night)*rim + .21*softbox + .10*glint);
    float alpha = .032+.46*rim+.28*smoothstep(.74,.99,grazing)+.105*softbox+.15*glint+
      contour*(.060+.094*rim);
    gl_FragColor = vec4(color,opacity*min(alpha,.83));
    #include <encodings_fragment>
  }
`;

/**
 * Attach root to the *same parent* as the atom meshes. Coordinates and radii
 * stay in that frame, so orbit, zoom and parent transitions do not resample
 * the field. This is not an electron density or electrostatic surface.
 */
export function makeEnvelope(atoms: T.Mesh[]) {
  const group = new T.Group();
  group.name = '几何包络';
  group.userData.noPick = true;
  const balls: Ball[] = [];
  for (const atom of atoms) {
    const { x, y, z } = atom.position;
    const primitive = atom.geometry;
    const size =
      primitive instanceof T.SphereGeometry
        ? primitive.parameters.radius
        : (primitive.boundingSphere?.radius ?? 1);
    const r =
      size * inflation * Math.max(Math.abs(atom.scale.x), Math.abs(atom.scale.y), Math.abs(atom.scale.z));
    if (r > 0 && [x, y, z, r].every(Number.isFinite)) balls.push({ x, y, z, radius: r });
  }
  if (!balls.length || balls.length > 300) {
    group.visible = false;
    return {
      root: group,
      update: (_opacity: number, _dark: boolean) => {},
      dispose: () => {
        group.removeFromParent();
      },
    };
  }
  const geometry = geometryFor(balls);
  const material = new T.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms: {
      opacity: { value: 1 },
      night: { value: 1 },
      frequency: { value: 12 / Math.max(geometry.boundingSphere!.radius, 0.0001) },
    },
    transparent: true,
    depthTest: true,
    depthWrite: false,
    side: T.FrontSide,
    toneMapped: false,
  });
  const skin = new T.Mesh(geometry, material);
  skin.userData.noPick = true;
  skin.raycast = () => {};
  skin.renderOrder = 2;
  group.add(skin);
  let disposed = false;
  return {
    root: group,
    update(opacity: number, dark: boolean) {
      if (disposed) return;
      const alpha = Number.isFinite(opacity) ? T.MathUtils.clamp(opacity, 0, 1) : 0;
      group.visible = alpha > 0;
      material.opacity = material.uniforms.opacity.value = alpha;
      material.uniforms.night.value = dark ? 1 : 0;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      group.visible = false;
      group.removeFromParent();
      group.clear();
      geometry.dispose();
      material.dispose();
    },
  };
}
