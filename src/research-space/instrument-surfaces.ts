import * as T from 'three';
import { flaskOptics } from './instrument-optics';

// A small linear-light panorama built entirely on the client. Narrow mullions,
// cool laboratory windows and a warmer overhead diffuser break up reflections
// on the polished surfaces. The renderer prefilters it for physical materials.
function daylight() {
  const width = 512,
    height = 256,
    pixels = new Uint8Array(width * height * 4);
  const window = (d: number, w: number, feather: number) =>
    1 - T.MathUtils.smoothstep(Math.abs(d), w, w + feather);
  const cards = [
    [-2.35, 0.28, 0.28, 0.52, 1.65],
    [-1.55, 0.43, 0.04, 0.54, 3.3],
    [-0.92, 0.24, 0.12, 0.76, 2.3],
    [0.35, 0.41, 0.12, 0.63, 3.2],
    [0.56, 0.39, 0.022, 0.61, 4.8],
    [1.22, 0.42, 0.08, 0.52, 1.6],
    [2.15, 0.23, 0.17, 0.67, 4.1],
    [2.38, 0.27, 0.018, 0.58, 4.5],
    [2.79, 0.21, 0.1, 0.49, 1.3],
  ];
  for (let j = 0; j < height; j++) {
    const e = ((j + 0.5) / height - 0.5) * Math.PI;
    for (let i = 0; i < width; i++) {
      const theta = ((i + 0.5) / width - 0.5) * Math.PI * 2;
      const ceiling = 0.44 * T.MathUtils.smoothstep(e, 0.08, 1.48);
      const counter = 0.68 * T.MathUtils.smoothstep(-e, 0.17, 1.37);
      let diffuse = 0.024 + ceiling + counter + 0.2 * window(e + 0.32, 0.035, 0.045);
      for (const [x, y, w, h, power] of cards) {
        // A softbox has a bright center and a feathered diffuser, rather
        // than a solid white rectangle. Preserve a thin highlight at its edge.
        const d = theta - x;
        if (Math.abs(d) > w + 0.063 || Math.abs(e - y) > h + 0.09) continue;
        const falloff =
          (0.68 + 0.29 * Math.cos((1.87 * d) / w)) * (0.76 + 0.23 * Math.cos((2.64 * (e - y)) / h));
        const diffusion = falloff * window(d, w, 0.055) * window(e - y, h, 0.085);
        const seam = window(d + w * 0.91, 0.009, 0.016) * window(e - y, h * 0.9, 0.09);
        diffuse += power * (diffusion + 0.39 * seam);
      }
      const top = window(e - 1.18, 0.085, 0.095) * 1.4;
      const index = 4 * (j * width + i);
      pixels[index] = Math.min(255, 44 * (0.84 * diffuse + top));
      pixels[index + 1] = Math.min(255, 44 * (0.94 * diffuse + top));
      pixels[index + 2] = Math.min(255, 44 * (1.02 * diffuse + 0.95 * top));
      pixels[index + 3] = 255;
    }
  }
  const env = new T.DataTexture(pixels, width, height);
  env.mapping = T.EquirectangularReflectionMapping;
  env.wrapS = T.RepeatWrapping;
  env.magFilter = T.LinearFilter;
  env.minFilter = T.LinearMipmapLinearFilter;
  env.generateMipmaps = true;
  env.needsUpdate = true;
  return env;
}

function grain() {
  const w = 128,
    h = 256,
    pixels = new Uint8Array(w * h * 4);
  let seed = 32593;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) | 0) >>> 0) / 4294967296;
  for (let y = 0; y < h; y++) {
    const streak = 159 + 64 * random();
    for (let x = 0; x < w; x++) {
      const offset = (y * w + x) * 4;
      const value = streak + 24 * random();
      pixels[offset] = pixels[offset + 1] = pixels[offset + 2] = value;
      pixels[offset + 3] = 255;
    }
  }
  const map = new T.DataTexture(pixels, w, h);
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.repeat.set(1, 1);
  map.generateMipmaps = true;
  map.magFilter = T.LinearFilter;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.needsUpdate = true;
  return map;
}

// Real transparent back-lit shells and independent fill surfaces. Use a
// Fresnel-weighted environment sample for the distortion through the wall so
// a row of glass vessels does not require an extra full-scene framebuffer.
function dielectric(env: T.Texture, tint: number, density: number, order: number) {
  const mat = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      studio: { value: env },
      tint: { value: new T.Color(tint) },
      density: { value: density },
      layer: { value: order },
    },
    vertexShader: `
      varying vec3 vEye, vSurface;
      varying vec2 vUvPart;
      void main(){
        vec4 p=modelViewMatrix*vec4(position,1.0);
        vEye=-p.xyz;
        vUvPart=uv;
        vSurface=normalMatrix*normal;
        gl_Position=projectionMatrix*p;
      }`,
    fragmentShader: `
      uniform sampler2D studio;
      uniform vec3 tint;
      uniform float density, layer;
      varying vec3 vEye,vSurface;
      varying vec2 vUvPart;
      vec3 sampleStudio(vec3 viewDir) {
        vec3 r=normalize((vec4(viewDir,0.)*viewMatrix).xyz+vec3(.00001,0.,0.));
        vec2 uv=vec2(atan(r.z,r.x)*0.15915494,asin(clamp(r.y,-1.,1.))*.31830989)+.5;
        return texture2D(studio,uv).rgb*5.795;
      }
      float strip(float p,float x,float width,float blur){
        return 1.-smoothstep(width,width+blur,abs(p-x));
      }
      void main(){
        vec3 n=normalize(vSurface);
        vec3 eye=normalize(vEye);
        vec3 r=reflect(-eye,n);
        float facing=clamp(dot(n,eye),0.,1.);
        float f=.042+.958*pow(1.-facing,4.5);
        vec3 reflection=sampleStudio(r);
        vec3 behind=sampleStudio(refract(-eye,n,.671));
        float light=smoothstep(.48,3.3,reflection.g);
        float reference=pow(max(0.,dot(r,normalize(vec3(-.41,.81,.41)))),40.);
        float soft=light*.43+reference*.39+pow(reference,4.)*.19;
        vec3 c;
        float coverage;
        if(layer<2.5){
          // Body of a liquid. A refracted crescent at the bottom folds
          // upwards with the curvature of the vessel.
          float gradient=smoothstep(.25,1.,vUvPart.y);
          float bounce=strip(r.y,-.83,.046,.14);
          float depth=smoothstep(.02,.65,facing);
          vec3 body=tint*mix(.7,1.22,depth)*mix(1.18,.42,gradient);
          vec3 refracted=tint*sqrt(tint)*(.22+.12*behind.b);
          c=mix(refracted,body,.3+.7*depth);
          c+=tint*(bounce*.42+.072*reflection.b);
          c+=reflection*(.026+f*.09);
          coverage=.61+.19*depth;
        } else if(layer<3.5) {
          // Reconstruct the horizontal disk from the lathe's radial profile.
          // Its lip is curved, with a darker outer band and a specular edge.
          float rho=clamp(1.-min(.5,vUvPart.y)*.14-max(0.,vUvPart.y-.5)*1.86,0.,1.);
          float a=6.2831853*vUvPart.x;
          vec2 disk=rho*vec2(sin(a),cos(a));
          vec3 sight=(vec4(eye,0.)*viewMatrix).xyz;
          float theta=dot(disk,vec2(sight.z,-sight.x));
          float highlight=strip(theta+.22*disk.y,-.36,.046,.265);
          vec3 refracted=tint*(.36+.48*(dot(disk,sight.xz)*.5+.5)+.126*behind.b);
          float bevel=strip(rho,.913,.014,.038);
          float edge=smoothstep(.936,.996,rho);
          c=mix(refracted,reflection,.042+.062*f)+tint*.29*highlight;
          c=mix(c,tint*tint*.27,edge*.86);
          c+=vec3(.34,.45,.47)*(bevel+.46*highlight*pow(rho,4.));
          coverage=.68+.21*edge;
        } else {
          // Thin glass. Dark and bright contours from the two optical
          // interfaces keep silhouettes readable against a white studio wall.
          float pixel=clamp(fwidth(facing),.008,.24);
          float rim=1.-smoothstep(.17,.51,facing);
          float inner=strip(facing,.34,.01,.065+pixel*.39);
          float bevel=strip(facing,.229,.008,.073+pixel*.23)/(1.+pixel*3.);
          float stripe=strip(r.x+.09*r.y,.77,.008,.045)*strip(r.y,.18,.56,.18);
          float floorBand=strip(r.y,-.4,.016,.064);
          vec3 shadowTint=vec3(.008,.045,.087);
          vec3 reflectedTint=mix(tint*.43,reflection,.19+.74*f);
          vec3 transmitted=tint*(.32+.27*facing+.09*behind);
          c=mix(transmitted,reflectedTint,.32+.61*rim);
          c=mix(c,shadowTint,.61*rim+.27*inner);
          c+=vec3(.87,.957,1.)*(soft*.86+stripe*.44+bevel*.84+floorBand*.21);
          float opacity=.077+.143*(1.-facing)+.065*floorBand;
          coverage=clamp(density*.76+opacity+.55*rim+.265*inner+.37*bevel+.92*soft+.37*stripe,.06,.965);
          ${order === 4 ? flaskOptics : ''}
        }
        gl_FragColor=vec4(c,coverage);
        #include <tonemapping_fragment>
        #include <encodings_fragment>
      }`,
  });
  mat.userData.layer = order;
  return mat;
}

// Contact is local to the foot. The directional shadow is world-space and
// belongs to the studio, so focus and overview use the same lighting.
function contactMap() {
  const n = 128,
    pixels = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const p = (x + y * n) * 4,
        r = Math.hypot(x + 0.5 - n / 2, y + 0.5 - n / 2) / (n / 2);
      pixels[p] = pixels[p + 1] = pixels[p + 2] = 255;
      pixels[p + 3] = 255 * (1 - T.MathUtils.smoothstep(r, 0.652, 0.99)) ** 2;
    }
  const t = new T.DataTexture(pixels, n, n);
  t.magFilter = t.minFilter = T.LinearFilter;
  t.needsUpdate = true;
  return t;
}

// A narrow pool of light on the shadow side suggests the glass's caustic.
// It is generated once in local coordinates and fades out before the edges.
function refractedLight() {
  const n = 128,
    pixels = new Uint8Array(n * n * 4);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const x = ((i + 0.5) / n) * 2 - 1,
        y = ((j + 0.5) / n) * 2 - 1;
      const r = Math.hypot(x + 0.14 * Math.sin(y * 6), y - 0.19 * Math.sin(5 * x));
      const s = Math.hypot(x + 0.28, y + 0.06 * Math.sin(x * 7));
      const glow = Math.exp(-42 * (r - 0.63) ** 2);
      const line = Math.max(Math.exp(-670 * (r - 0.59) ** 2), Math.exp(-280 * (s - 0.39) ** 2));
      const a = (0.6 * glow + 0.75 * line) * (1 - T.MathUtils.smoothstep(Math.hypot(x, y), 0.49, 0.956));
      const p = 4 * (i + j * n);
      pixels[p] = 24 + 220 * line;
      pixels[p + 1] = 201 + 51 * line;
      pixels[p + 2] = 250;
      pixels[p + 3] = Math.min(1, a) * 255;
    }
  const t = new T.DataTexture(pixels, n, n);
  t.magFilter = t.minFilter = T.LinearFilter;
  t.needsUpdate = true;
  return t;
}

export function studioSurfaces(renderer: T.WebGLRenderer, scene: T.Scene) {
  const env = daylight(),
    satin = grain(),
    shadow = contactMap(),
    caustic = refractedLight();
  const previous = scene.environment;
  if (!previous) scene.environment = env;
  const standard = (
    color: number,
    metalness: number,
    roughness: number,
    intensity: number,
    brushed = false,
  ) =>
    new T.MeshStandardMaterial({
      color,
      metalness,
      roughness,
      envMap: env,
      envMapIntensity: intensity,
      ...(brushed ? { map: satin, roughnessMap: satin } : {}),
    });
  const palette = {
    silver: standard(0xcbd4de, 0.935, 0.264, 4.74, true),
    chrome: standard(0xdcebf6, 0.965, 0.175, 4.31),
    ceramic: standard(0xe7edef, 0.16, 0.229, 1.32),
    enamel: standard(0x546f84, 0.655, 0.265, 3.3, true),
    graphite: standard(0x243340, 0.46, 0.32, 2.3),
    azure: standard(0x1483ac, 0.38, 0.28, 2.24),
    teal: standard(0x169994, 0.46, 0.25, 2.17),
    copper: standard(0xca8648, 0.81, 0.24, 4.4),
    flask: dielectric(env, 0x5798b4, 0.053, 4),
    clear: dielectric(env, 0x529dc8, 0.072, 5),
    edge: dielectric(env, 0x609fc2, 0.35, 6),
    blue: dielectric(env, 0x02accc, 0.68, 2),
    surface: dielectric(env, 0x63ddf2, 0.65, 3),
    warm: dielectric(env, 0xff9411, 0.81, 2),
    amber: dielectric(env, 0xffb32e, 0.85, 3),
    ice: standard(0xa0cad9, 0.14, 0.17, 1.85),
    occlusion: new T.MeshBasicMaterial({
      map: shadow,
      color: 0x264357,
      transparent: true,
      opacity: 0.49,
      depthWrite: false,
    }),
    caustic: new T.MeshBasicMaterial({ map: caustic, transparent: true, opacity: 0.38, depthWrite: false }),
    stamp: new T.MeshBasicMaterial({ color: 0xb7e5f2 }),
  };
  palette.occlusion.userData.layer = -2;
  palette.caustic.userData.layer = 1;
  const power = renderer.useLegacyLights === false ? Math.PI : 1;
  const hemi = new T.HemisphereLight(0xf8fcff, 0xd3e3ee, 0.33 * power);
  const key = new T.DirectionalLight(0xfffcf5, 0.73 * power);
  key.position.set(-29, 39, 20);
  key.castShadow = true;
  Object.assign(key.shadow.camera, { left: -25, right: 25, bottom: -25, top: 25, near: 12, far: 95 });
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.mapSize.setScalar(Math.min(renderer.capabilities?.maxTextureSize ?? 2048, 2048));
  key.shadow.normalBias = 0.012;
  key.shadow.bias = -0.00012;
  const edge = new T.DirectionalLight(0xc9edff, 0.28 * power);
  edge.position.set(4, 3, -7);
  scene.add(hemi, key, edge);
  return {
    palette,
    dispose() {
      scene.remove(hemi, key, edge);
      key.shadow.dispose();
      Object.values(palette).forEach((m) => m.dispose());
      if (scene.environment === env) scene.environment = previous;
      env.dispose();
      satin.dispose();
      shadow.dispose();
      caustic.dispose();
    },
  };
}
export type Finish = keyof ReturnType<typeof studioSurfaces>['palette'];
