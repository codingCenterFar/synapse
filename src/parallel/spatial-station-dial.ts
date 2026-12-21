import * as T from 'three';
import type { StationNode } from './station-types';
import { autonomyGauges } from './spatial-station-autonomy';

// Three independent tracks share the physical plane of the specimen stage.
// Only the actual span is illuminated. Reservations use a hatched amber span.
export function mandateDial() {
  const uniforms = {
    target: { value: -1 },
    rounds: { value: new T.Vector3() },
    funds: { value: new T.Vector2() },
    day: { value: 0 },
    sweep: { value: 0 },
  };
  const geometry = new T.RingGeometry(1.015, 1.208, 192);
  const material = new T.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    vertexShader: `
    varying vec2 local;
    void main(){
      local=position.xy;
      gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);
    }
  `,
    fragmentShader: `
    varying vec2 local;
    uniform vec3 rounds;
    uniform vec2 funds;
    uniform float target,day,sweep;
    void main(){
      float r=length(local);
      float arc=fract(0.25-atan(local.y,local.x)/6.28318531);
      float ring=floor(clamp((r-1.015)/0.064,0.,2.));
      float d=abs(r-(1.047+ring*0.064));
      bool goal=ring<0.5;
      bool count=ring>0.5&&ring<1.5;
      if(goal&&target<0.)discard;
      float x=count?rounds.x:(goal?target:funds.x);
      float y=count?rounds.y:(goal?0.:funds.y);
      bool hold=arc>=x&&arc<x+y;
      vec3 ink=goal?mix(vec3(.042,1.,.68),vec3(.0,.28,.19),day):
        count?mix(vec3(.48,.33,1.),vec3(.23,.09,.72),day):
        mix(vec3(.06,.51,1.),vec3(.012,.16,.43),day);
      if(hold)ink=mix(vec3(1.,.47,.07),vec3(.72,.22,.014),day);
      float weight=1.-smoothstep(0.018,0.031,d);
      float alpha=arc<x?1.:hold?.99:.23;
      if(count)weight*=smoothstep(.012,.027,abs(fract(arc*rounds.z+.5)-.5));
      if(hold)weight*=.31+.69*smoothstep(.21,.45,fract(arc*51.-r*3.));
      if(!goal||x>0.)ink+=vec3(.38)*sweep*(1.-smoothstep(.0,.015,d));
      gl_FragColor=vec4(ink,weight*alpha);
      #include <encodings_fragment>
    }
  `,
  });
  const mesh = new T.Mesh(geometry, material);
  mesh.visible = false;
  mesh.position.y = -0.21;
  mesh.rotation.x = -Math.PI / 2;
  return {
    mesh,
    update(node: StationNode | undefined, light: boolean, yaw: number) {
      const a = node?.autonomy;
      mesh.visible = !!a;
      if (!a) return;
      const { progress, rounds, budget } = autonomyGauges(a);
      // Keep zero facing the back as the researcher rotates the model.
      mesh.rotation.z = -yaw;
      uniforms.target.value = progress ?? -1;
      uniforms.rounds.value.set(rounds.used, rounds.held, Math.max(1, a.maxRounds));
      uniforms.funds.value.set(budget.used, budget.held);
      uniforms.day.value = Number(light);
    },
    pulse(strength: number) {
      uniforms.sweep.value = strength;
    },
  };
}
