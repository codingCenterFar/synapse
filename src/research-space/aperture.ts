import * as T from 'three';

// A graduated focus guide travels past the objective in two planes.
// World-space alignment makes the guides follow an off-axis specimen.
// The clear centre leaves the selected molecule or apparatus unobscured.
export function aperture(scene: T.Scene) {
  const ring = new T.RingGeometry(0.81, 1.04, 144);
  const planes = [0, 1].map(() => {
    const mat = new T.ShaderMaterial({
      uniforms: { power: { value: 0 }, night: { value: 0 } },
      transparent: true,
      depthWrite: false,
      vertexShader: `
        varying vec2 p;
        void main(){
          p=position.xy;
          gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        }
      `,
      fragmentShader: `
        varying vec2 p;
        uniform float power,night;
        float stroke(float d){
          return 1.-smoothstep(.05,1.1,abs(d)/max(.00001,fwidth(d)));
        }
        void main(){
          float a=atan(p.y,p.x);
          float u=a*.159154943;
          float r=length(p);
          float arc=smoothstep(.1,.23,abs(sin(a*2.+.75)));
          float m=step(.68,cos(24.*a));
          float tick=1.-smoothstep(.01,.01+fwidth(u)*184.,abs(fract(u*192.+.5)-.5));
          float marks=tick*smoothstep(.905-.026*m,.907-.026*m,r)*(1.-smoothstep(.923,.926,r));
          float far=stroke(r-.985)*(.16+.21*step(.7,cos(a*6.)));
          float line=stroke(r-.935)*.58+stroke(r-.862)*.17;
          float glint=.13*exp(-abs(r-.934)*62.);
          vec3 pigment=mix(vec3(.004,.37,.55),vec3(.17,.85,.94),night);
          gl_FragColor=vec4(pigment, power*arc*(.51*marks+line+glint+far));
          #include <encodings_fragment>
        }`,
    });
    const obj = new T.Mesh(ring, mat);
    obj.visible = false;
    obj.renderOrder = 3;
    scene.add(obj);
    return obj;
  });
  const guide = new T.Vector3();
  return {
    draw(
      cam: T.PerspectiveCamera,
      center: T.Vector3,
      selected: T.Vector3 | undefined,
      phase: number,
      reverse: boolean,
      night: boolean,
    ) {
      const t = reverse ? 1 - phase : phase;
      const radius = cam.position.distanceTo(center) * Math.tan((cam.fov * Math.PI) / 360);
      for (const [index, plane] of planes.entries()) {
        const u = (t - index * 0.158) / 0.842;
        plane.visible = u > 0 && u < 1;
        if (!plane.visible) continue;
        const q = T.MathUtils.smoothstep(u, 0, 1);
        const power = Math.sin(q * Math.PI);
        guide.copy(center);
        if (selected) {
          guide.x += (selected.x - center.x) * 0.54;
          guide.z += (selected.z - center.z) * 0.54;
        }
        plane.position.copy(guide).lerp(cam.position, 0.045 + 0.71 * q);
        plane.quaternion.copy(cam.quaternion);
        plane.rotateZ(q * 0.24 + index * 0.52);
        plane.scale.setScalar(radius * (index ? 0.75 : 0.95));
        plane.material.uniforms.power.value = power * (index ? 0.59 : 0.93);
        plane.material.uniforms.night.value = night ? 1 : 0;
      }
    },
    dispose() {
      for (const plane of planes) {
        scene.remove(plane);
        plane.material.dispose();
      }
      ring.dispose();
    },
  };
}
