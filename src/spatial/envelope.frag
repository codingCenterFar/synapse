#version 300 es
precision highp float;
in vec3 n;
in vec3 world;
in vec3 eye;
uniform vec4 screen;
uniform float opacity;
out vec4 pixel;
void main(){
  vec3 normal=normalize(n);
  float fresnel=pow(1.-abs(normal.z),2.1);
  float gloss=max(0.,dot(normal,normalize(vec3(-.32,.68,.64))));
  float shift=clamp(.24+eye.x/screen.x*.84-normal.y*.18,0.,1.);
  vec3 tint=mix(vec3(.11,.95,1.),vec3(.58,.43,1.),shift);
  float level=dot(world,normalize(vec3(.22,.34,1.)))*6.;
  float line=1.-smoothstep(0.,max(.012,fwidth(level))*.95,abs(fract(level)-.5));
  float reflectance=pow(gloss,40.)*.22;
  float alpha=opacity*(.027+.67*fresnel+reflectance+line*(.078+.09*fresnel));
  vec3 color=tint+vec3(.54,.58,.6)*(pow(fresnel,3.)+reflectance);
  pixel=vec4(min(color,vec3(1.))*alpha,alpha);
}
