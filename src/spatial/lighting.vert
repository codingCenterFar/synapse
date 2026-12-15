#version 300 es
// One quad per sphere or cylinder. All coordinates are in display pixels.
layout(location=0) in vec4 startRadius;
layout(location=1) in vec4 endKind;
layout(location=2) in vec4 colorA;
layout(location=3) in vec4 colorB;
layout(location=4) in vec4 occluder0;
layout(location=5) in vec4 occluder1;
layout(location=6) in vec4 occluder2;
layout(location=7) in vec4 occluder3;
uniform vec2 viewport;
out vec2 xy;
flat out vec4 a;
flat out vec4 b;
flat out vec4 tintA;
flat out vec4 tintB;
flat out vec4 nearby[4];

void main() {
  vec2 padding = vec2(startRadius.w + 1.);
  vec2 lo = min(startRadius.xy, endKind.xy) - padding;
  vec2 hi = max(startRadius.xy, endKind.xy) + padding;
  xy = mix(lo, hi, vec2(gl_VertexID & 1, gl_VertexID >> 1));
  gl_Position = vec4(xy / viewport * 2.0 - 1.0, 0., 1.);
  a = startRadius; b = endKind;
  tintA = colorA; tintB = colorB;
  nearby[0] = occluder0; nearby[1] = occluder1;
  nearby[2] = occluder2; nearby[3] = occluder3;
}
