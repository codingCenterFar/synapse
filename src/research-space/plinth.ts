import * as T from 'three';

// The radial tooling and registration marks are local to the optical table.
// Their apparent spacing changes with the same projection as the molecule.
export function opticalInsert() {
  const material = new T.ShaderMaterial({
    uniforms: { night: { value: 0 } },
    vertexShader: `
      varying vec2 p;
      varying vec3 v;
      void main(){
        p=position.xy;
        vec4 q=modelViewMatrix*vec4(position,1.);
        v=-q.xyz;
        gl_Position=projectionMatrix*q;
      }
    `,
    fragmentShader: `
      varying vec2 p;
      varying vec3 v;
      uniform float night;
      float line(float d){
        return 1.-smoothstep(.0,1.,abs(d)/max(fwidth(d),.00001));
      }
      void main(){
        float r=length(p);
        float a=atan(p.y,p.x);
        vec2 d=abs(p);
        float fine=sin(320.*r)*(1.-smoothstep(.004,.018,fwidth(r)));
        float window=smoothstep(-.79,.45,p.y+.6*p.x)*(.34+.6*abs(normalize(v).x));
        vec3 clear=mix(vec3(.48,.77,.91),vec3(.025,.102,.149),night);
        vec3 col=clear*(.93-.32*r+.04*fine);
        col+=vec3(.48,.53,.58)*(window+.3*exp(-3.*r))*(1.-.8*night);
        float dial=(.85*line(r-1.10)+.53*line(r-.89)+.65*line(r-.14));
        float crossLine=line(min(d.x,d.y))*smoothstep(.06,.18,r)*(1.-smoothstep(.66,.99,r));
        float gates=line(r-.94)*smoothstep(.79,.86,cos(4.*a));
        float dots=line(r-.66)*pow(max(0.,cos(36.*a)),6.);
        col=mix(col,mix(vec3(.017,.24,.41),vec3(.15,.68,.87),night),
                min(.9,dial+crossLine*.42+gates+dots));
        col+=vec3(.11,.38,.44)*exp(-12.*abs(1.14-r));
        gl_FragColor=vec4(col,1.);
        #include <encodings_fragment>
      }
    `,
  });
  return material;
}
