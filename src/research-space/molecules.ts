import * as T from 'three';
import { initialCamera } from '../spatial/projection';
import { elementStyle, type SpatialModel } from '../spatial/model';

export function moleculeKit() {
  const sphere = new T.SphereGeometry(1, 52, 34);
  const rod = new T.CylinderGeometry(1, 1, 1, 24);
  const cached = new Map<string, T.MeshPhysicalMaterial>();
  const finish = (color: string) => {
    if (!cached.has(color))
      cached.set(
        color,
        new T.MeshPhysicalMaterial({
          color,
          metalness: 0.24,
          envMapIntensity: 1.58,
          roughness: 0.2,
          clearcoat: 0.68,
          clearcoatRoughness: 0.19,
        }),
      );
    return cached.get(color)!;
  };
  const carbon = '#213f57',
    metal = finish('#a5bfce');
  metal.metalness = 0.75;
  metal.roughness = 0.27;
  metal.envMapIntensity = 3.8;
  const make = (model: SpatialModel) => {
    const root = new T.Group(),
      atoms: T.Mesh[] = [];
    const basis = initialCamera(model);
    const points = model.atoms.map(
      (a) => new T.Vector3(...basis.map((b) => b[0] * a.xyz[0] + b[1] * a.xyz[1] + b[2] * a.xyz[2])),
    );
    const center = new T.Box3().setFromPoints(points).getCenter(new T.Vector3());
    const bound = Math.max(...points.map((p) => p.distanceTo(center)), 0.5);
    const scale = 1.85 / (bound + 0.42);
    points.forEach((p) => p.sub(center).multiplyScalar(scale));
    for (const [i, a] of model.atoms.entries()) {
      const style = elementStyle(a.element);
      const mat = finish(a.element === 'C' ? carbon : a.element === 'H' ? '#f3faff' : style.color);
      const ball = new T.Mesh(sphere, mat);
      ball.position.copy(points[i]);
      ball.scale.setScalar(style.radius * scale * 1.38);
      ball.castShadow = ball.receiveShadow = true;
      ball.userData.atom = i;
      root.add(ball);
      atoms.push(ball);
    }
    const axis = new T.Vector3(0, 1, 0);
    for (const b of model.bonds) {
      const a = points[b.from],
        c = points[b.to],
        dir = c.clone().sub(a);
      const side = dir.clone().cross(new T.Vector3(0, 0, 1));
      if (side.lengthSq() < 0.0001) side.crossVectors(dir, axis);
      side.normalize();
      for (let i = 0; i < b.order; i++) {
        const mesh = new T.Mesh(rod, metal);
        mesh.position
          .copy(a)
          .lerp(c, 0.5)
          .addScaledVector(side, scale * 0.23 * (i - (b.order - 1) / 2));
        mesh.quaternion.setFromUnitVectors(axis, dir.clone().normalize());
        const r = scale * (b.order > 1 ? 0.073 : 0.104);
        mesh.scale.set(r, dir.length(), r);
        mesh.castShadow = mesh.receiveShadow = true;
        root.add(mesh);
      }
    }
    return { root, atoms };
  };
  return {
    make,
    dispose() {
      sphere.dispose();
      rod.dispose();
      cached.forEach((m) => m.dispose());
    },
  };
}
