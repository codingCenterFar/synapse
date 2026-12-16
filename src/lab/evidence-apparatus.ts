import * as T from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { EvidenceFrame, Part } from './evidence-scene';

const TAU = 2 * Math.PI;
const vertex = `
  varying vec3 eye, n, local;
  void main(){
    local=position;
    vec4 source = vec4(position,1.);
    vec3 normalAtPoint = normal;
    #ifdef USE_INSTANCING
      source = instanceMatrix * source;
      normalAtPoint = mat3(instanceMatrix) * normal;
    #endif
    vec4 v = modelViewMatrix * source;
    eye=-v.xyz;
    n=normalMatrix*normalAtPoint;
    gl_Position=projectionMatrix*v;
  }`;

// Studio reflections are analytic area lights. No environment maps, network
// resources, external image files or transmission render passes are needed.
const studio = `
  varying vec3 eye,n,local;
  float band(float x,float center,float width,float softness){
    return 1.-smoothstep(width,width+softness,abs(x-center));
  }
  vec3 studio(vec3 r){
    float horizon=1.-smoothstep(.0,.53,abs(r.y-.16));
    vec3 c=mix(vec3(.055,.10,.22),vec3(.62,.76,.94),smoothstep(.0,.9,r.y));
    c+=vec3(.20,.29,.39)*horizon;
    float a=atan(r.x,r.z);
    c+=vec3(.60,.83,1.)*band(a,-1.04,.18,.09)*band(r.y,.13,.56,.17);
    c+=vec3(.78,.86,1.)*band(a,.69,.047,.03)*band(r.y,.29,.55,.19);
    c+=vec3(.72,.55,1.)*band(a,1.73,.22,.20);
    c+=vec3(.14,.72,.96)*band(a,-2.36,.12,.24);
    c+=vec3(.91,.95,1.)*band(r.y,.73,.04,.18);
    return c;
  }`;

function metal(color: number, polish: number) {
  return new T.ShaderMaterial({
    uniforms:{ tint:{ value: new T.Color(color).convertLinearToSRGB() }, polish:{value:polish} },
    vertexShader:vertex,
    fragmentShader:studio+`
    uniform vec3 tint;
    uniform float polish;
    void main(){
      vec3 v=normalize(eye),m=normalize(n), r=reflect(-v,m);
      float rim=pow(1.-max(0.,dot(m,v)),3.);
      float key=max(0.,dot(m,normalize(vec3(-.47,.82,.40))));
      float shade=.37+.31*m.y+.29*key;
      vec3 reflection=studio(r);
      vec3 c=tint*(shade+polish*reflection)+(.055+rim*.26)*reflection;
      c+=pow(max(0.,dot(r,normalize(vec3(-.28,.87,-.40)))),36.)*polish*.65;
      gl_FragColor=vec4(c,1.);
    }`,
  });
}

function glass(back:boolean) {
  return new T.ShaderMaterial({
    transparent:true, depthWrite:false, side:back?T.BackSide:T.FrontSide,
    vertexShader:vertex, uniforms:{factor:{value:back?.46:1}},
    fragmentShader:studio+`
    uniform float factor;
    void main(){
      vec3 v=normalize(eye),m=normalize(n),r=reflect(-v,m);
      float fres=pow(1.-abs(dot(m,v)),2.8);
      vec3 light=studio(r);
      float a=atan(r.x,r.z);
      float glint=band(a,-1.25,.017,.044)+band(a,1.6,.036,.03)+band(a,.64,.017,.02);
      glint*=band(r.y,.04,.52,.36);
      glint+=.62*band(r.y,.59,.014,.022);
      vec3 c=vec3(.17,.46,.63)+light*.52+fres*.42+glint*.56;
      float alpha=.042+.135*pow(light.g,2.)+.87*fres+glint*.63;
      gl_FragColor=vec4(c,min(.88,alpha)*factor);
    }`,
  });
}

// A circular meshed surface shares its boundary with the transparent liquid
// wall. The vortex, shaft and tracers all use the same seekable phase.
function liquid() {
  const time={value:0}, mixing={value:0};
  const body = new T.ShaderMaterial({
    transparent:true,depthWrite:false,side:T.DoubleSide,
    uniforms:{time,mixing},vertexShader:vertex,
    fragmentShader:studio+`
      uniform float time,mixing;
      void main(){
        vec3 v=normalize(eye),m=normalize(n);
        float f=pow(1.-abs(dot(m,v)),1.7);
        float y=local.y;
        float wave=sin(atan(local.x,local.z)*3.-time-9.*y);
        vec3 c=mix(vec3(.10,.19,.62),vec3(.025,.77,.86),y);
        c+=mixing*.075*wave+vec3(.09,.33,.36)*f;
        c+=studio(reflect(-v,m))*.12;
        gl_FragColor=vec4(c,.48+.25*f+.08*(1.-y));
      }`,
  });
  const surface = new T.ShaderMaterial({
    uniforms:{time,mixing},transparent:true,depthWrite:false,side:T.DoubleSide,
    vertexShader:`
      uniform float time,mixing;
      varying vec3 pos,eye;
      void main(){
        vec2 q=position.xy;
        float d=min(length(q)/1.27,1.);
        float a=atan(q.x,q.y);
        float z=(1.-smoothstep(.89,1.,d))*(mixing*(.032*sin(12.*d-3.*a+time)*d
          -.24*exp(-9.*d*d)+.059*d*d)+.012*sin(8.*d+time)*d);
        z+=.036*pow(d,22.);
        pos=vec3(q.x,z,q.y);
        vec4 v=modelViewMatrix*vec4(pos,1.);
        eye=-v.xyz;gl_Position=projectionMatrix*v;
      }`,
    fragmentShader:`
      varying vec3 pos,eye;
      void main(){
        vec3 m=normalize(cross(dFdx(eye),dFdy(eye)));
        vec3 r=reflect(-normalize(eye),m);
        float strip=smoothstep(.82,.995,dot(r,normalize(vec3(-.3,.4,-1.))));
        float edge=smoothstep(1.17,1.27,length(pos.xz));
        vec3 c=vec3(.035,.59,.77)+.125*abs(m.y)+vec3(.65,.42,.34)*(edge+strip)+.13*sin(17.*r.x);
        c*=.59+.41*smoothstep(.045,.7,length(pos.xz));
        gl_FragColor=vec4(c,.79);
      }`,
  });
  return {body,surface,time,mixing};
}

function deck() {
  return new T.ShaderMaterial({
    depthWrite:false,transparent:true,vertexShader:vertex,
    fragmentShader:`
    varying vec3 local;
    void main(){
      vec2 q=local.xy;
      vec2 p=q*1.55;
      vec2 uv=abs(fract(p-.5)-.5)/max(fwidth(p),vec2(.0001));
      float grid=1.-smoothstep(0.,1.,min(uv.x,uv.y));
      float dots=1.-smoothstep(.05,1.8,length(uv));
      float halo=1.-smoothstep(0.,7.4,length(q));
      float seal=1.-smoothstep(.0,.014,abs(length(q)-4.25));
      float shade=1.-smoothstep(.68,1.15,length(q/vec2(4.52,2.99)));
      float glow=exp(-2.*abs(length(q)-4.25));
      float a=halo*(.053+.24*grid+.45*dots+.42*seal+.18*glow);
      gl_FragColor=vec4(mix(vec3(.30,.61,.88),vec3(.01,.026,.08),shade),a+.8*shade);
    }`,
  });
}

function brushedPlate(){
  return new T.ShaderMaterial({
    vertexShader:vertex,
    fragmentShader:studio+`
    void main(){
      vec2 p=local.xz;
      vec3 v=normalize(eye),m=normalize(n);
      float occlusion=min(length(p)-1.63,min(length(p-vec2(-2.49,-.12))-.63,length(p-vec2(2.47,0))-.70));
      float weight=.22+.78*smoothstep(-.04,.38,occlusion);
      float grain=.018*sin(p.y*157.)*sin(p.x*.7);
      vec3 c=vec3(.12,.19,.30)+studio(reflect(-v,m))*.19;
      c+=vec3(.04,.23,.28)*exp(-abs(length(p)-1.68)*6.);
      c+=vec3(.11,.06,.20)*exp(-abs(length(p-vec2(2.47,0))-.7)*5.);
      gl_FragColor=vec4((c+grain)*weight,1.);
    }`,
  });
}

export function apparatus(scene:T.Scene) {
  const targets:T.Object3D[]=[];
  const resources=new Set<T.Material|T.BufferGeometry>();
  function group(name:Part,parent:T.Object3D=scene){
    const root=new T.Group();
    root.userData.part=name;
    parent.add(root);
    return root;
  }
  const base=group('base'), tank=group('vessel'), lid=group('vessel'), rotor=group('drive'),
    head=group('drive'), coil=group('coil'), face=group('sensor'), blade=group('drive',rotor);
  const steel=metal(0xa5adb9,.65), satin=metal(0x636f86,.48), dark=metal(0x26344d,.36),
    carbon=metal(0x101a2b,.27),blue=metal(0x1d7190,.60),ceramic=metal(0xb9d4df,.25);
  const light=(color:number)=>new T.MeshBasicMaterial({color});
  const mint=light(0x6bf8e2), ice=light(0x9ad8ff), violet=light(0xb6a5ff), inactive=light(0x384f6b);
  const rim=glass(false),inner=glass(true), fluid=liquid();
  resources.add(inactive);
  function mesh<P extends T.BufferGeometry,M extends T.Material>(parent:T.Object3D,geo:P,mat:M,
      x=0,y=0,z=0,order=0,pick=true) {
    const m=new T.Mesh(geo,mat);
    m.position.set(x,y,z);m.renderOrder=order;
    m.userData.part=parent.userData.part;
    resources.add(geo);resources.add(mat);
    parent.add(m);
    if(pick&&m.userData.part)targets.push(m);
    return m;
  }
  const block=(g:T.Object3D,m:T.Material,x:number,y:number,z:number,w:number,h:number,d:number,b=.035)=>
    mesh(g,new RoundedBoxGeometry(w,h,d,2,b),m,x,y,z);
  const stem=(g:T.Object3D,m:T.Material,x:number,y:number,z:number,r:number,h:number,segments=40)=>
    mesh(g,new T.CylinderGeometry(r,r,h,segments),m,x,y,z);
  const ring=(g:T.Object3D,m:T.Material,x:number,y:number,z:number,r:number,t:number,arc=TAU)=>{
    const o=mesh(g,new T.TorusGeometry(r,t,10,Math.max(28,Math.ceil(110*arc/TAU)),arc),m,x,y,z);
    o.rotation.x=-Math.PI/2;
    return o;
  };
  function line(g:T.Object3D,m:T.Material,r:number,points:number[][],detail=46){
    const track=new T.CatmullRomCurve3(points.map(([x,y,z])=>new T.Vector3(x,y,z)));
    return mesh(g,new T.TubeGeometry(track,detail,r,10,false),m);
  }
  function vessel(g:T.Group,x:number,z:number,outline:number[][]){
    const form=new T.LatheGeometry(outline.map(([r,y])=>new T.Vector2(r,y)),100);
    mesh(g,form,inner,x,0,z,1,false);
    mesh(g,form,rim,x,0,z,12);
  }
  function repeat(g:T.Group,geo:T.BufferGeometry,m:T.Material,n:number,move:(o:T.Object3D,i:number)=>void){
    const inst=new T.InstancedMesh(geo,m,n);
    const sample=new T.Object3D();
    for(let i=0;i<n;i++){move(sample,i);sample.updateMatrix();inst.setMatrixAt(i,sample.matrix);}
    resources.add(geo);resources.add(m);g.add(inst);
    return inst;
  }
  const floor=mesh(scene,new T.PlaneGeometry(38,38),deck(),0,-.226,0,-4,false);
  floor.rotation.x=-Math.PI/2;
  // Instrument plinth, trim, radial scale and raised mounting sockets.
  for(const x of [-2.96,2.96])for(const z of [-1.29,1.29])stem(base,carbon,x,-.13,z,.28,.17);
  block(base,carbon,0,.028,0,7.22,.30,3.68,.14);
  block(base,blue,0,.128,0,7.21,.075,3.65);
  block(base,dark,0,.224,0,7.26,.20,3.7,.095);
  block(base,brushedPlate(),0,.32,0,7.11,.035,3.53,.015);
  for(const px of [-3.28,3.28])for(const pz of [-1.46,1.46]){
    stem(base,carbon,px,.342,pz,.086,.022);
    stem(base,steel,px,.356,pz,.061,.021,6);
    stem(base,dark,px,.368,pz,.033,.006,6);
  }
  block(base,carbon,0,.154,1.838,2.64,.15,.026);
  const ribbon=block(base,mint,0,.158,1.858,2.46,.034,.023,.012);
  for(const x of [-2.69,2.69]) {
    block(base,carbon,x,.16,1.85,1.07,.14,.035);
    repeat(base,new T.BoxGeometry(.03,.091,.012),satin,13,(o,i)=>o.position.set(x+(i-6)*.073,.16,1.874));
  }
  stem(base,carbon,0,.406,0,1.69,.15,112);
  stem(base,dark,0,.519,0,1.57,.12,112);
  ring(base,steel,0,.553,0,1.54,.023);
  ring(base,mint,0,.479,0,1.614,.019);
  repeat(base,new T.BoxGeometry(.012,.012,.09),ice,100,(o,i)=>{
    const a=TAU*i/100;o.position.set(Math.sin(a)*1.62,.485,Math.cos(a)*1.62);
    o.rotation.y=a;o.scale.z=i%5?.45:1;
  });
  for(const x of [-1.72,1.72]){
    stem(base,dark,x,.484,-.78,.21,.3);
    stem(base,steel,x,2.23,-.78,.071,3.57);
    for(const y of [.74,3.65,3.99])stem(base,satin,x,y,-.78,.128,.147);
    block(base,satin,x*.87,3.61,-.78,.55,.114,.168);
  }
  block(base,dark,0,3.945,-.81,3.58,.17,.22);
  // Blown glass, polished base, transparent shoulder and etched graduations.
  stem(tank,satin,0,.633,0,1.37,.13,96);
  ring(tank,steel,0,.68,0,1.345,.055);
  ring(tank,blue,0,.735,0,1.31,.03);
  vessel(tank,0,0,[[.01,.72],[1.16,.72],[1.29,.765],[1.35,.84],[1.37,.98],[1.37,3.38],[1.34,3.49],[1.22,3.57]]);
  ring(tank,rim,0,.87,0,1.355,.018).renderOrder=13;
  repeat(tank,new T.BoxGeometry(.23,.011,.008),ice,23,(o,i)=>{
    const a=-.59;o.position.set(1.375*Math.sin(a),1.1+.093*i,1.375*Math.cos(a));o.rotation.y=a;
    o.scale.x=i%5?.46:1;
  });
  const collar=(r:number,y:number,m:T.Material)=>{
    const lip = [[1.13,y-.049],[r-.024,y-.049],[r,y-.029],[r,y+.029],[r-.024,y+.049],[1.13,y+.049],[1.13,y-.049]];
    mesh(lid,new T.LatheGeometry(lip.map(([x,y])=>new T.Vector2(x,y)),108),m);
  };
  collar(1.41,3.46,carbon);
  collar(1.46,3.56,steel);
  ring(lid,ice,0,3.52,0,1.464,.012);
  ring(lid,satin,0,3.62,0,1.36,.033);
  vessel(lid,0,0,[[1.21,3.60],[1.16,3.724],[1,3.826],[.68,3.957],[.415,4],[.15,4]]);
  repeat(lid,new T.CylinderGeometry(.066,.066,.101,6),satin,18,(o,i)=>{
    const a=i*TAU/18; o.position.set(1.319*Math.sin(a),3.657,1.319*Math.cos(a));
  });
  for(const x of [-1,1])for(const z of [-1,1]){
    const a=x*1.12,b=z*.919;
    block(lid,dark,a,3.49,b,.17,.34,.10).rotation.y=x*z*.88;
    stem(lid,steel,a,3.697,b,.071,.13,8);
  }
  // Driven shaft and pitched paddles. The impeller and hub are one rigid body.
  stem(head,dark,0,4.037,0,.495,.164);
  stem(head,steel,0,4.17,0,.385,.143);
  stem(head,carbon,0,4.54,0,.47,.60);
  ring(head,mint,0,4.29,0,.466,.018);
  repeat(head,new T.BoxGeometry(.042,.394,.05),satin,34,(o,i)=>{
    const a=TAU*i/34;o.position.set(.472*Math.sin(a),4.56,.472*Math.cos(a));o.rotation.y=a;
  });
  stem(head,satin,0,4.84,0,.505,.098);
  stem(head,dark,0,4.918,0,.415,.073);
  ring(head,steel,0,4.933,0,.376,.025);
  line(head,carbon,.057,[[.16,4.77,-.25],[.20,4.93,-.71],[.39,4.55,-1.04],[1.05,3.98,-.81]]);
  stem(rotor,steel,0,2.65,0,.077,2.91);
  stem(blade,satin,0,1.22,0,.18,.28);
  for(let i=0;i<4;i++){
    const a=i*TAU/4;
    const wing=block(blade,ceramic,.58*Math.sin(a),1.23,.58*Math.cos(a),.265,.057,.868,.024);
    wing.rotation.order='YXZ';wing.rotation.y=a;wing.rotation.z=.48;
  }
  const column = mesh(tank,new T.CylinderGeometry(1.27,1.27,1,96,1,true).translate(0,.5,0),fluid.body,0,.78,0,5,false);
  const ripple = mesh(tank,new T.RingGeometry(.078,1.27,100,32),fluid.surface,0,2,0,6,false);
  const border = ring(tank,mint,0,2,0,1.27,.008);
  border.renderOrder=7;
  const tracers=repeat(tank,new T.IcosahedronGeometry(.017,1),ice,62,()=>{});
  tracers.frustumCulled=false;
  const tracer=new T.Object3D();
  // Left tower. The coil and its shell are distinct, fully orbitable surfaces.
  const x=-2.49,z=-.12;
  stem(coil,dark,x,.44,z,.67,.20);
  ring(coil,ice,x,.54,z,.594,.017);
  stem(coil,satin,x,.675,z,.452,.28);
  vessel(coil,x,z,[[.22,.78],[.42,.88],[.437,1.03],[.437,3.70],[.383,3.84],[.19,3.91]]);
  for(const y of [.93,3.72]){
    stem(coil,satin,x,y,z,.478,.16);
    ring(coil,steel,x,y+.065,z,.47,.024);
    ring(coil,blue,x,y-.076,z,.47,.022);
  }
  const helix=Array.from({length:190},(_,i)=>{
    const a=i/189*TAU*8.55;return [x+.253*Math.cos(a),1.02+i/189*2.60,z+.253*Math.sin(a)];
  });
  line(coil,blue,.084,helix,268);
  line(coil,ice,.014,helix.map(([a,b,c])=>[x+(a-x)*1.32,b+.039,z+(c-z)*1.32]),250);
  stem(coil,steel,x,3.885,z,.211,.23);
  stem(coil,carbon,x,4.014,z,.18,.095);
  const crossover=[[x,4.04,z],[x,4.40,z],[x+.13,4.539,z],[x+.42,4.562,z],[-1.07,4.56,.09],[-.786,4.45,.10],[-.76,3.92,.10]];
  line(coil,rim,.102,crossover).renderOrder=15;
  line(coil,blue,.049,crossover);
  for(const sign of [-1,1]){
    const px=sign*.789;
    stem(lid,satin,px,3.90,.1,.19,.163);
    stem(lid,steel,px,4.015,.1,.15,.11,8);
  }
  // Observation module and dial. Its segmented arcs indicate timeline position,
  // never a pressure, temperature, concentration or instrument measurement.
  const sx=2.47;
  stem(face,carbon,sx,.427,0,.692,.185);
  ring(face,violet,sx,.504,0,.625,.025);
  block(face,dark,sx,1.22,0,1.15,1.41,1.06,.122);
  block(face,satin,sx,1.28,.50,1.052,1.119,.123,.062);
  block(face,carbon,sx,1.30,.572,.972,1.012,.057,.049);
  const lamps=Array.from({length:4},(_,i)=>block(face,mint,sx-.303+i*.204,1.55,.61,.148,.058,.032,.013));
  const meter=block(face,violet,sx,1.32,.611,.768,.079,.023,.011);
  for(let i=0;i<3;i++){
    const px=sx+(i-1)*.254;
    stem(face,satin,px,1.03,.631,.091,.074).rotation.x=TAU/4;
    stem(face,i===1?mint:dark,px,1.03,.672,.06,.022).rotation.x=TAU/4;
  }
  stem(face,steel,sx,2.19,0,.145,.613);
  stem(face,carbon,sx,2,0,.242,.203);
  const gauge=group('sensor',face);
  gauge.position.set(sx,2.968,0);gauge.rotation.x=-.135;
  for(const [r,depth,offset,m] of [[.73,.34,0,dark],[.714,.085,.201,steel],[.625,.09,.23,carbon]] as const)
    stem(gauge,m,0,0,offset,r,depth,84).rotation.x=TAU/4;
  ring(gauge,satin,0,0,.276,.635,.036).rotation.x=0;
  ring(gauge,violet,0,0,.286,.58,.011).rotation.x=0;
  repeat(gauge,new T.BoxGeometry(.015,.088,.012),ice,41,(o,i)=>{
    const a=TAU*(i/40*.74-.37);
    o.position.set(.484*Math.sin(a),.484*Math.cos(a),.291);o.rotation.z=-a;o.scale.y=i%5?.42:1;
  });
  const hand=group('sensor',gauge);
  block(hand,mint,0,.181,.318,.031,.479,.018,.008);
  stem(gauge,steel,0,0,.316,.083,.057).rotation.x=TAU/4;
  block(gauge,blue,0,-.318,.297,.26,.028,.024);
  line(face,carbon,.06,[[2.75,1.84,-.27],[2.92,2.35,-.49],[2.73,3.8,-.31],[2.26,4.23,-.13],[1.04,4.28,.08],[.793,4.03,.1]]);
  line(face,satin,.048,[[1.17,3.60,-.18],[1.84,3.34,-.42],[2.03,2.41,-.47],[2.43,2.28,-.24],[2.46,2.27,0]]);
  for(const side of [-1,1]){
    const px=2.5*side;
    line(base,dark,.059,[[px,.64,-.50],[px,.91,-1.21],[side*2.19,1.32,-1.3],[side*1.64,1.48,-1.26],[side*.93,1.18,-.93]]);
  }
  const outlines: [Part,T.Group,number,number,number,number][]=[
    ['vessel',tank,0,.849,0,1.428],['drive',head,0,4.167,0,.616],['base',base,0,.391,0,1.80],
    ['sensor',face,sx,.593,0,.744],['coil',coil,x,.615,z,.63],
  ];
  const markers=outlines.map(([part,g,x,y,z,r])=>({part,object:ring(g,mint,x,y,z,r,.026)}));
  const ramp=(a:number,b:number,p:number)=>T.MathUtils.smoothstep(p,a,b);
  return {
    targets,
    render(data:EvidenceFrame,lift:number,focus:Part|undefined,reduced:boolean){
      const p=data.progress;
      const motion=reduced?0:p;
      const stir=ramp(.43,.55,p)*(1-ramp(.73,.88,p));
      const phase=motion*TAU*8;
      const level=1.56+1.085*ramp(.25,.5,p);
      column.scale.y=level-.78;
      ripple.position.y=level;border.position.y=level+.033;
      fluid.time.value=phase;fluid.mixing.value=stir;
      blade.rotation.y=reduced?0:-TAU*7*ramp(.452,.85,p);
      hand.rotation.z=TAU*(.37-p*.74);
      ribbon.scale.x=.04+.96*p;
      ribbon.position.x=1.23*(ribbon.scale.x-1);
      meter.scale.x=.05+.95*p;meter.position.x=sx+.384*(meter.scale.x-1);
      lamps.forEach((lamp,i)=>{lamp.material=i<=Math.min(3,p*4)?(i%2===data.stepIndex%2?mint:ice):inactive;});
      tank.position.y=.46*lift;lid.position.y=1.02*lift;head.position.y=1.42*lift;
      rotor.position.y=1.02*lift;coil.position.x=-lift*.46;face.position.x=lift*.46;
      markers.forEach(m=>{m.object.visible=m.part===focus;});
      for(let i=0;i<tracers.count;i++){
        const height=(1+i*.6180339+.036*motion+.11*stir*Math.sin(phase*.54+i))%1;
        const a=i*2.39996+phase*.078+blade.rotation.y*(.37+.16*Math.cos(i));
        const radius=.26+.915*Math.sqrt((i*.745877)%1);
        tracer.position.set(radius*Math.sin(a),.87+height*(level-1.045),radius*Math.cos(a));
        tracer.scale.setScalar(.53+.49*Math.cos(i*8.24)**2);
        tracer.updateMatrix();tracers.setMatrixAt(i,tracer.matrix);
      }
      tracers.instanceMatrix.needsUpdate=true;
    },
    dispose(){
      scene.traverse(o=>{if(o instanceof T.InstancedMesh)o.dispose();});
      resources.forEach(r=>r.dispose());
      scene.clear();
    }
  };
}
