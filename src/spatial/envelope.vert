#version 300 es
layout(location=0) in vec3 pos;
layout(location=1) in vec3 norm;
uniform vec4 screen;
uniform vec3 origin;
uniform mat3 basis;
out vec3 world;
out vec3 eye;
out vec3 n;
void main(){
  world=pos;
  eye=origin+(pos*basis)*screen.z;
  n=norm*basis;
  gl_Position=vec4(eye.xy*2./screen.xy-1.,-.98*eye.z/screen.w,1.);
}
