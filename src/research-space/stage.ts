import * as T from 'three';

// Both the work surface and its graduations live in world coordinates. The two
// repeating scales blend as the optics move into a wider, nested branch.
export function measurementPlane(scene: T.Scene) {
  const material = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      ink: { value: new T.Color() },
      light: { value: new T.Color() },
      focus: { value: new T.Vector2() },
      radius: { value: 1 },
      phase: { value: 0 },
      travel: { value: 0 },
    },
    vertexShader: `
      varying vec2 p;
      void main(){
        p=vec2(position.x,-position.y);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader: `
      varying vec2 p;
      uniform vec3 ink,light;
      uniform vec2 focus;
      uniform float radius,phase,travel;
      float stroke(float q,float px){
        return 1.-smoothstep(0.,px,abs(q)/max(fwidth(q),.00001));
      }
      float ruling(vec2 u) {
        vec2 footprint=max(fwidth(u),vec2(.00001));
        vec2 f=abs(fract(u+.5)-.5)/footprint;
        float lines=1.-smoothstep(.12,.92,min(f.x,f.y));
        float dotting=1.-smoothstep(.4,1.42,length(f));
        float plusMark=(1.-smoothstep(2.7,4.,max(f.x,f.y)))*lines;
        return (.083*lines+.33*dotting+.14*plusMark)*(1.-smoothstep(.05,.32,max(footprint.x,footprint.y)));
      }
      void main(){
        float zoom=fract(phase);
        vec2 pitch=p*1.02*exp2(-2.*zoom);
        float grid=mix(ruling(pitch),ruling(pitch*4.),smoothstep(.2,.92,zoom));
        float outer=1.-smoothstep(9.,32.,length(p));
        vec2 local=(p-focus)/max(.001,radius);
        float d=length(local);
        float theta=atan(local.y,local.x)*.15915494;
        float tick=abs(fract(theta*120.+.5)-.5);
        float mark=1.-smoothstep(.013,.013+max(fwidth(theta)*95.,.045),tick);
        float mainMark=step(.48,cos(theta*6.2831853*24.));
        float marks=mark*smoothstep(1.84-.09*mainMark,1.855-.09*mainMark,d)*(1.-smoothstep(1.93,1.95,d));
        float arcs=stroke(d-1.99,1.15)*(.13+.27*step(.46,cos(6.2831853*theta*4.)));
        float glow=.26*exp(-12.*abs(d-1.61))+.14*exp(-1.48*(d-1.58)*(d-1.58));
        float sweep=travel*(.22*stroke(d-(2.1+travel*1.5),1.38)+.18*exp(-7.*abs(d-2.2-travel)));
        float disc=smoothstep(0.,.45,radius)*(arcs+.44*marks+glow+sweep);
        float alpha=outer*grid+disc;
        gl_FragColor=vec4(mix(ink,light,disc/max(.001,alpha)),min(.75,alpha));
        #include <encodings_fragment>
      }`,
  });
  const plane = new T.Mesh(new T.PlaneGeometry(100, 100), material);
  plane.rotation.x = -Math.PI / 2;
  plane.position.y = -0.021;
  plane.renderOrder = -4;
  scene.add(plane);
  const u = material.uniforms;
  return {
    theme(dark: boolean) {
      u.ink.value.set(dark ? '#8cbbd7' : '#557e9a');
      u.light.value.set(dark ? '#49e2ff' : '#0294bf');
    },
    draw(x: number, z: number, scale: number, phase: number, travel: number) {
      u.focus.value.set(x, z);
      u.radius.value = scale;
      u.phase.value = phase;
      u.travel.value = travel;
    },
    dispose() {
      scene.remove(plane);
      plane.geometry.dispose();
      material.dispose();
    },
  };
}
