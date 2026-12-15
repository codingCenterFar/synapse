#version 300 es
precision highp float;

in vec2 xy;
flat in vec4 a;
flat in vec4 b;
flat in vec4 tintA;
flat in vec4 tintB;
flat in vec4 nearby[4];
uniform float depthRange;
uniform float pixelRatio;
uniform bool edgePass;
out vec4 pixel;

void main() {
  vec3 normal, pos;
  vec3 base = tintA.rgb;
  float radius = a.w;
  float occlusion = 0.;
  float coverage;
  if (b.w < .5) {
    // Orthographic ray/sphere intersection, including depth at the silhouette.
    vec2 uv = (xy - a.xy) / radius;
    float d = dot(uv, uv);
    coverage = smoothstep(-.68,.68,(1.-sqrt(d))*radius*pixelRatio);
    if (coverage == 0. || edgePass != (coverage < 1.)) discard;
    normal = normalize(vec3(uv, sqrt(max(0., 1.-d))));
    pos = a.xyz + radius * normal;
    for (int i=0; i<4; ++i) {
      vec4 other = nearby[i];
      vec3 delta = other.xyz - pos;
      float inv = inversesqrt(max(dot(delta,delta), .00001));
      float horizon = max(0., dot(normal, delta) * inv + .23);
      occlusion += min(.7, other.w * inv) * horizon * .37;
    }
  } else {
    // Solve the ray/cylinder intersection analytically. Caps are inside the atoms.
    vec3 axis = normalize(b.xyz-a.xyz);
    float planar = length(axis.xy);
    if (planar < .0001) discard;
    vec2 along = axis.xy / planar;
    vec2 across = vec2(-along.y,along.x);
    vec2 v = xy - a.xy;
    float lateral = dot(v,across) / radius;
    coverage = smoothstep(-.68,.68,(1.-abs(lateral))*radius*pixelRatio);
    if (coverage == 0. || edgePass != (coverage < 1.)) discard;
    lateral = clamp(lateral,-1.,1.);
    float front = sqrt(max(0., 1.-lateral*lateral));
    normal = vec3(across * lateral - along * axis.z * front, planar * front);
    float distanceOnAxis = (dot(v, along) + radius * front * axis.z) / planar;
    float t = distanceOnAxis / length(b.xyz-a.xyz);
    if (t<0. || t>1.) discard;
    pos = a.xyz + axis * distanceOnAxis + normal * radius;
    base = mix(tintA.rgb, tintB.rgb, smoothstep(.477,.523,t));
    occlusion = .31 * pow(abs(t*2.-1.),1.45);
  }
  gl_FragDepth = .5 - .49 * pos.z / depthRange;
  // Analytic reflections of a studio light tent. Keep the element hue in
  // the midtones and use the silhouette and contact points to reveal depth.
  vec3 v=vec3(0.,0.,1.);
  vec3 r=reflect(-v,normal);
  float key=max(0.,dot(normal,normalize(vec3(-.7,.84,1.18))));
  float sky=smoothstep(-.45,.92,normal.y);
  float fresnel=pow(1.-normal.z,2.45);
  vec3 color=base*(.27+.64*key+.22*sky+.09*max(0.,-normal.y));
  float ribbon=smoothstep(.45,.78,r.y)*(1.-smoothstep(.78,1.,r.y));
  vec3 halfAngle=normalize(vec3(-.34,.50,1.0));
  float spot=max(0.,dot(normal,halfAngle));
  float softBox=pow(spot,17.)*.23+pow(spot,135.)*.68;
  float strip=smoothstep(.86,.98,r.x)*smoothstep(-.65,-.15,r.y);
  vec3 edge=mix(vec3(.11,.86,1.),vec3(.65,.46,1.),smoothstep(-.7,.8,normal.x));
  color+=vec3(.86,.93,1.)*(softBox+ribbon*(.14+.1*max(0.,-normal.x))+.26*strip);
  color+=edge*(fresnel*.86+.25*pow(max(0.,dot(normal,normalize(vec3(.86,.32,.22)))),19.));
  color+=vec3(.14,.29,.54)*pow(max(0.,-normal.y),5.);
  color*=1.-min(.65,occlusion*1.45);
  pixel=vec4(clamp(color,0.,1.)*coverage,coverage);
}
