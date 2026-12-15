import vertex from './lighting.vert?raw';
import fragment from './lighting.frag?raw';
import skinVertex from './envelope.vert?raw';
import skinFragment from './envelope.frag?raw';
import { prepareEnvelope } from './envelope';
import { project, type Camera, type ProjectedAtom } from './projection';
import { separation, type SpatialModel } from './model';

function programFor(gl: WebGL2RenderingContext, vs = vertex, fs = fragment) {
  const program = gl.createProgram();
  if (!program) throw new Error('WebGL program');
  for (const [type, src] of [
    [gl.VERTEX_SHADER, vs],
    [gl.FRAGMENT_SHADER, fs],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) throw new Error('WebGL shader');
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
      throw new Error(gl.getShaderInfoLog(shader) ?? 'WebGL shader');
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw new Error(gl.getProgramInfoLog(program) ?? 'WebGL link');
  return program;
}

function color(hex: string, bond = false) {
  const tint = bond && hex === '#50627f' ? '#91a6c3' : hex;
  const value = parseInt(tint.slice(1), 16);
  return [(value >> 16) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255, 1];
}

function sphere(p: ProjectedAtom) {
  return [p.x, p.y, p.z, p.radius];
}
const empty = [0, 0, 0, 0];
const stride = 32;
export interface Pose {
  camera: Camera;
  zoom: number;
  fill: number;
  showH: boolean;
  skin?: number;
}

/** One renderer per active inspector, with no idle frame loop. */
export function createRenderer(canvas: HTMLCanvasElement, model: SpatialModel) {
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, powerPreference: 'low-power' });
  if (!gl) throw new Error('WebGL 2 unavailable');
  const program = programFor(gl);
  let surface: ReturnType<typeof prepareEnvelope> | undefined;
  const buffer = gl.createBuffer();
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  for (let i = 0; i < 8; i++) {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, 4, gl.FLOAT, false, stride * 4, i * 16);
    gl.vertexAttribDivisor(i, 1);
  }
  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.clearColor(0, 0, 0, 0);
  const viewport = gl.getUniformLocation(program, 'viewport');
  const depthUniform = gl.getUniformLocation(program, 'depthRange');
  const pixelRatio = gl.getUniformLocation(program, 'pixelRatio');
  const edgePass = gl.getUniformLocation(program, 'edgePass');
  const nearby = model.atoms.map((a, i) =>
    model.atoms
      .map((b, j) => ({ j, d: separation(a.xyz, b.xyz) }))
      .filter((b) => i !== b.j && b.d < 4)
      .sort((b, c) => b.d - c.d)
      .map((b) => b.j),
  );
  const data = new Float32Array(stride * (model.atoms.length + model.bonds.length * 3));

  const draw = (pose: Pose, w: number, h: number, ratio: number) => {
    const width = Math.max(1, Math.round(w * ratio)),
      height = Math.max(1, Math.round(h * ratio));
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    if (gl.isContextLost() || gl.drawingBufferWidth !== width || gl.drawingBufferHeight !== height)
      throw new Error('Buffer unavailable');
    const shell = pose.skin ?? 0;
    const { points, scale, depth } = project(model, pose.camera, w, h, pose.zoom, pose.fill, pose.showH, shell);
    const limit = depth + scale * 1.6;
    const map = new Map(points.map((p) => [p.index, p]));
    let offset = 0;
    for (const p of points) {
      data.set(sphere(p), offset);
      data.set([p.x, p.y, p.z, 0], offset + 4);
      data.set(color(p.tint), offset + 8);
      const near = nearby[p.index].filter((i) => map.has(i));
      for (let k = 0; k < 4; k++) {
        const item = map.get(near[k]);
        data.set(item ? sphere(item) : empty, offset + 16 + 4 * k);
      }
      offset += stride;
    }
    if (pose.fill < 0.95) {
      for (const bond of model.bonds) {
        const p = map.get(bond.from),
          q = map.get(bond.to);
        if (!p || !q) continue;
        const dx = q.x - p.x,
          dy = q.y - p.y,
          length = Math.hypot(dx, dy);
        if (length < 0.001) continue;
        // Offset multiple bond strokes in the image plane so their order stays readable.
        const rad = [0, 0.112, 0.073, 0.058][bond.order] * scale;
        for (let i = 0; i < bond.order; i++) {
          const gap = (i - (bond.order - 1) / 2) * (bond.order === 3 ? 0.184 : 0.258) * scale;
          const x = (-dy / length) * gap,
            y = (dx / length) * gap;
          data.set([p.x + x, p.y + y, p.z, rad, q.x + x, q.y + y, q.z, 1], offset);
          data.set(color(p.tint, true), offset + 8);
          data.set(color(q.tint, true), offset + 12);
          offset += stride;
        }
      }
    }
    gl.viewport(0, 0, width, height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.bindVertexArray(vao);
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, offset), gl.DYNAMIC_DRAW);
    gl.uniform2f(viewport, w, h);
    gl.uniform1f(depthUniform, limit);
    gl.uniform1f(pixelRatio, ratio);
    // Fill opaque surfaces first. Analytical subpixel coverage then blends against
    // the visible surface underneath, including the transparent PNG background.
    gl.disable(gl.BLEND);
    gl.uniform1i(edgePass, 0);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, offset / stride);
    gl.enable(gl.BLEND);
    gl.uniform1i(edgePass, 1);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, offset / stride);
    const p = points[0];
    if (shell > 0 && p) {
      surface ??= prepareEnvelope(gl, programFor(gl, skinVertex, skinFragment), model);
      surface.render(pose.showH, pose.camera, model.atoms[p.index].xyz, [p.x, p.y, p.z], w, h, scale, limit, shell);
    }
    return points;
  };
  return {
    draw,
    dispose() {
      surface?.dispose();
      gl.deleteBuffer(buffer);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(program);
    },
  };
}
