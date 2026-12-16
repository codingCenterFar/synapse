import * as T from 'three';
import { apparatus } from './evidence-apparatus';

export type Part = 'vessel' | 'drive' | 'coil' | 'sensor' | 'base';
export type EvidenceFrame = {progress:number;playing:boolean;stepIndex:number;split:boolean};
const parts: Part[] = ['vessel','drive','coil','sensor','base'];
const clamp = T.MathUtils.clamp;

export function createEvidenceScene(canvas:HTMLCanvasElement, notify:(part?:Part)=>void, failed:()=>void) {
  const gl = canvas.getContext('webgl2', { alpha:true, antialias:true, powerPreference:'low-power' });
  if (!gl) throw new Error('WebGL 2 unavailable');
  const renderer = new T.WebGLRenderer({canvas,context:gl,alpha:true,antialias:true});
  renderer.outputColorSpace = T.SRGBColorSpace;
  const camera = new T.PerspectiveCamera(27,1,.05,100);
  const scene = new T.Scene();
  const rig = apparatus(scene);
  const media = matchMedia('(prefers-reduced-motion: reduce)');
  const abort = new AbortController();
  const opts = {signal:abort.signal};
  let disposed=false, frame=0, last=0, inView=true;
  let data:EvidenceFrame = {progress:0,playing:false,stepIndex:0,split:false};
  const home={yaw:.24,pitch:.22,zoom:1,split:0};
  const target={...home}, shown={...home};
  const keys=Object.keys(home) as (keyof typeof home)[];
  const center=new T.Vector3(),dir=new T.Vector3(),right=new T.Vector3(),up=new T.Vector3();
  const corner=new T.Vector3();
  const tangent=Math.tan(T.MathUtils.degToRad(camera.fov/2));
  let w=0,h=0;
  let chosen:Part|undefined,hover:Part|undefined;
  // Fit an envelope per assembly. Using the corners of the whole bounding box
  // would leave a large empty margin above the two short side modules.
  function setCamera(){
    const {yaw,pitch,zoom,split}=shown;
    center.set(0,2.066+split*.63,0);
    dir.set(Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),Math.cos(yaw)*Math.cos(pitch));
    right.set(Math.cos(yaw),0,-Math.sin(yaw));
    up.crossVectors(dir,right);
    let distance=0;
    const aspect=camera.aspect * Math.max(.68,1-72/w);
    function fit(x:number,y:number,z:number,dx:number,dy:number,dz:number){
      for (let i=0;i<8;i++){
        corner.set(x+(i&1?dx:-dx),y+(i&2?dy:-dy),z+(i&4?dz:-dz)).sub(center);
        const span=Math.max(Math.abs(corner.dot(right))/aspect,Math.abs(corner.dot(up)));
        distance=Math.max(distance,corner.dot(dir)+span*1.065/tangent);
      }
    }
    fit(0,.1,0,3.60,.26,1.82);
    fit(0,2.32+.69*split,0,1.52,1.80+.38*split,1.52);
    fit(0,4.44+1.4*split,0,.50,.55,.50);
    fit(-2.32-.50*split,2.45,0,.70,2.22,.84);
    fit(2.35+.50*split,2,0,.88,1.78,.95);
    camera.position.copy(center).addScaledVector(dir,distance/zoom);
    camera.lookAt(center);
    camera.updateMatrixWorld();
  }
  function request(){
    if(!frame&&!disposed&&inView&&!document.hidden&&w&&h)frame=requestAnimationFrame(draw);
  }
  function draw(now:number){
    frame=0;
    if(disposed||document.hidden||!inView)return;
    const speed=media.matches?1:1-Math.exp(-Math.min(60,now-last||16)/76);
    last=now;
    let moving=false;
    for(const key of keys){
      const delta=target[key]-shown[key];
      if(Math.abs(delta)<.0008||media.matches)shown[key]=target[key];
      else {shown[key]+=delta*speed; moving=true;}
    }
    try {
      setCamera();
      rig.render(data,shown.split,chosen??hover,media.matches);
      renderer.render(scene,camera);
    } catch {failed();return;}
    if(moving)request();
  }
  function resize(){
    if(disposed)return;
    w=canvas.clientWidth;h=canvas.clientHeight;
    if(!w||!h)return;
    const dpr=Math.min(2.35,Math.max(1.55,window.devicePixelRatio),Math.sqrt(2100000/(w*h)));
    renderer.setDrawingBufferSize(w,h,dpr);
    camera.aspect=w/h;
    // Reserve the right-hand controls on narrow canvases.
    camera.setViewOffset(w,h,Math.min(19,Math.max(0,(680-w)/10)),0,w,h);
    request();
  }
  const bounds=new ResizeObserver(resize);
  bounds.observe(canvas);
  const visible=new IntersectionObserver(([entry])=>{inView=entry.isIntersecting;request();});
  visible.observe(canvas);
  const ray=new T.Raycaster(),pointer=new T.Vector2();
  function hit(x:number,y:number): Part|undefined {
    const box=canvas.getBoundingClientRect();
    pointer.set(2*(x-box.left)/box.width-1,1-2*(y-box.top)/box.height);
    ray.setFromCamera(pointer,camera);
    return ray.intersectObjects(rig.targets,false)[0]?.object.userData.part;
  }
  function select(part?:Part){
    chosen=part;hover=undefined;notify(chosen);request();
  }
  function orbit(dx:number,dy:number){
    target.yaw+=dx;target.pitch=clamp(target.pitch+dy,-.09,1.15);request();
  }
  function zoom(scale:number){
    target.zoom=clamp(target.zoom*scale,.66,2.20);request();
  }
  const touches=new Map<number,T.Vector2>();
  let moved=false,ox=0,oy=0,pinch=0;
  function spread(){
    const [a,b]=Array.from(touches.values());
    return b?a.distanceTo(b):0;
  }
  canvas.addEventListener('pointerdown',e=>{
    if(e.button!==0)return;
    canvas.setPointerCapture(e.pointerId);
    touches.set(e.pointerId,new T.Vector2(e.clientX,e.clientY));
    moved=touches.size>1;
    ox=e.clientX;oy=e.clientY;pinch=spread();
    canvas.style.cursor='grabbing';
  },opts);
  canvas.addEventListener('pointermove',e=>{
    const p=touches.get(e.pointerId);
    if(!p){
      if(e.pointerType!=='mouse'||touches.size)return;
      const next=hit(e.clientX,e.clientY);
      if(next!==hover){hover=next;canvas.style.cursor=hover?'pointer':'grab';request();}
      return;
    }
    const dx=e.clientX-p.x,dy=e.clientY-p.y;
    p.set(e.clientX,e.clientY);
    if(touches.size>1){
      const next=spread();
      if(pinch>2&&next>2)zoom(next/pinch);
      pinch=next;
    }else{
      if(Math.hypot(p.x-ox,p.y-oy)>4)moved=true;
      if(moved)orbit(-dx/Math.max(105,w*.37),dy/Math.max(120,h*.7));
    }
  },opts);
  function end(e:PointerEvent){
    if(!touches.delete(e.pointerId))return;
    if(!moved&&e.type==='pointerup'){
      const pick=hit(e.clientX,e.clientY);
      select(pick===chosen?undefined:pick);
    }
    if(!touches.size)canvas.style.cursor='grab';
  }
  for(const type of ['pointerup','lostpointercapture','pointercancel'] as const)canvas.addEventListener(type,end,opts);
  canvas.addEventListener('pointerleave',()=>{hover=undefined;request();},opts);
  canvas.addEventListener('wheel',e=>{
    if(document.activeElement!==canvas||e.ctrlKey||e.metaKey)return;
    e.preventDefault();
    zoom(Math.exp(-clamp(e.deltaY,-100,100)*.002));
  },{...opts,passive:false});
  canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();failed();},opts);
  window.addEventListener('resize',resize,opts);
  document.addEventListener('visibilitychange',request,opts);
  media.addEventListener('change',request,opts);
  resize();
  return {
    update(next:EvidenceFrame){
      if(next.stepIndex!==data.stepIndex)select(undefined);
      data=next;
      target.split=Number(data.split);
      request();
    },
    select,orbit,zoom,
    reset(){Object.assign(target,home);select(undefined);},
    cycle(){select(parts[chosen?(parts.indexOf(chosen)+1)%parts.length:0]);},
    dispose(){
      disposed=true;
      abort.abort();bounds.disconnect();visible.disconnect();
      cancelAnimationFrame(frame);
      touches.clear();
      rig.dispose();
      renderer.dispose();
    }
  };
}
