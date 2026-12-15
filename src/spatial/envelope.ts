import { elementStyle, type SpatialModel, type Vec3 } from './model';

// A smooth visual skin built in molecule space. The field is a sum of radial
// display kernels, NOT a calculation of electron density or electrostatic potential.
export function buildEnvelope(model: SpatialModel, showH: boolean) {
  const balls = model.atoms
    .filter((a) => showH || a.element !== 'H')
    .map((atom) => {
      const radius = elementStyle(atom.element).radius * 2.52;
      return { p: atom.xyz, r: radius, k: 2 / (radius * radius) };
    });
  if (!balls.length) return null;
  const low = [0, 1, 2].map((j) => Math.min(...balls.map((b) => b.p[j] - b.r)) - 0.55);
  const span = low.map((n, j) => Math.max(...balls.map((b) => b.p[j] + b.r)) + 0.55 - n);
  // Cap memory irrespective of the coordinate range.
  const cell = Math.max(0.094, Math.max(...span) / 84);
  const [w, h, d] = span.map((s) => Math.ceil(s / cell) + 2);
  const step = [1, w, w * h];
  const field = new Float32Array(w * h * d);
  for (const { p, k, r } of balls) {
    const start = p.map((v, j) => Math.max(0, Math.floor((v - low[j] - r * 2) / cell)));
    const end = p.map((v, j) => Math.min([w, h, d][j], Math.ceil((v - low[j] + r * 2) / cell)));
    for (let z = start[2]; z < end[2]; z++) {
      const dz = low[2] + z * cell - p[2];
      for (let y = start[1]; y < end[1]; y++) {
        const dy = low[1] + y * cell - p[1],
          row = z * w * h + y * w;
        for (let x = start[0]; x < end[0]; x++) {
          const dx = low[0] + x * cell - p[0];
          field[row + x] += Math.exp(2 - k * (dx * dx + dy * dy + dz * dz));
        }
      }
    }
  }
  const ids = new Int32Array(field.length).fill(-1);
  const vertices: number[] = [],
    triangles: number[] = [];
  const corners = Array.from({ length: 8 }, (_, i) => (i & 1) + ((i >> 1) & 1) * w + (i >> 2) * w * h);
  const lines: number[][] = [];
  for (let a = 0; a < 8; a++) for (let j = 0; j < 3; j++) if (!(a & (1 << j))) lines.push([a, a | (1 << j), j]);
  // Surface nets. A vertex belongs to each cell intersecting the level set.
  for (let z = 0; z < d - 1; z++)
    for (let y = 0; y < h - 1; y++)
      for (let x = 0; x < w - 1; x++) {
        const index = x + y * w + z * w * h;
        const inside = field[index] >= 1;
        let hit = false;
        for (let c = 1; c < 8; c++)
          if (field[index + corners[c]] >= 1 !== inside) {
            hit = true;
            break;
          }
        if (!hit) continue;
        const avg = [0, 0, 0];
        let count = 0;
        for (const [a, b, axis] of lines) {
          const u = field[index + corners[a]],
            v = field[index + corners[b]];
          if (u >= 1 === v >= 1) continue;
          avg[0] += a & 1;
          avg[1] += (a >> 1) & 1;
          avg[2] += a >> 2;
          avg[axis] += (1 - u) / (v - u);
          count++;
        }
        const p = [x, y, z].map((v, j) => low[j] + (v + avg[j] / count) * cell);
        let nx = 0,
          ny = 0,
          nz = 0;
        for (const ball of balls) {
          const a = p[0] - ball.p[0],
            b = p[1] - ball.p[1],
            c = p[2] - ball.p[2];
          const dist = ball.k * (a * a + b * b + c * c);
          if (dist > 12) continue;
          const mag = ball.k * Math.exp(2 - dist);
          nx += a * mag;
          ny += b * mag;
          nz += c * mag;
        }
        const norm = Math.hypot(nx, ny, nz) || 1;
        const id = (ids[index] = vertices.length / 6);
        vertices.push(p[0], p[1], p[2], nx / norm, ny / norm, nz / norm);
        if (!x || !y || !z) continue;
        for (let j = 0; j < 3; j++) {
          if (field[index + step[j]] >= 1 === inside) continue;
          const s = step[(j + 1) % 3],
            t = step[(j + 2) % 3];
          const a = ids[index - s],
            b = ids[index - s - t],
            c = ids[index - t];
          if (Math.min(a, b, c) >= 0) triangles.push(id, a, b, id, b, c);
        }
      }
  return { vertices: new Float32Array(vertices), triangles: new Uint32Array(triangles) };
}

const meshCache = new WeakMap<SpatialModel, Map<boolean, ReturnType<typeof buildEnvelope>>>();
export function envelopeMesh(model: SpatialModel, showH: boolean) {
  let cache = meshCache.get(model);
  if (!cache) {
    cache = new Map();
    meshCache.set(model, cache);
  }
  if (!cache.has(showH)) cache.set(showH, buildEnvelope(model, showH));
  return cache.get(showH);
}

export function prepareEnvelope(gl: WebGL2RenderingContext, program: WebGLProgram, model: SpatialModel) {
  const vao = gl.createVertexArray(),
    vertices = gl.createBuffer(),
    indices = gl.createBuffer();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices);
  for (let i = 0; i < 2; i++) {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 24, i * 12);
  }
  const uniform = (key: string) => gl.getUniformLocation(program, key);
  const screen = uniform('screen'),
    basis = uniform('basis'),
    origin = uniform('origin'),
    opacity = uniform('opacity');
  let count = 0,
    previous: boolean | undefined;
  return {
    render(
      showH: boolean,
      axes: Vec3[],
      at: Vec3,
      offset: Vec3,
      w: number,
      h: number,
      scale: number,
      depth: number,
      amount: number,
    ) {
      gl.bindVertexArray(vao);
      if (previous !== showH) {
        const mesh = envelopeMesh(model, showH);
        if (!mesh) return;
        previous = showH;
        count = mesh.triangles.length;
        gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
        gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STATIC_DRAW);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.triangles, gl.STATIC_DRAW);
      }
      gl.useProgram(program);
      gl.uniformMatrix3fv(basis, false, axes.flat());
      gl.uniform4f(screen, w, h, scale, depth);
      gl.uniform3fv(
        origin,
        offset.map((v, j) => v - scale * (at[0] * axes[j][0] + at[1] * axes[j][1] + at[2] * axes[j][2])),
      );
      gl.uniform1f(opacity, amount);
      // Blend only the nearest skin fragment, so internal folds never obscure bonds.
      gl.colorMask(false, false, false, false);
      gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, 0);
      gl.colorMask(true, true, true, true);
      gl.depthFunc(gl.EQUAL);
      gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, 0);
      gl.depthFunc(gl.LESS);
    },
    dispose() {
      gl.deleteVertexArray(vao);
      gl.deleteBuffer(vertices);
      gl.deleteBuffer(indices);
      gl.deleteProgram(program);
    },
  };
}
