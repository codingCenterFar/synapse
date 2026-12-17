// Rays use view coordinates. Each flask is a unit sphere in the fragment
// shader and can share a single batch with other flasks of any size. UVs
// carry the design tint and height of the illustrative liquid, not a reading.
export const flaskOptics = `
  // Crossing from air to glass and then to the liquid bends the view
  // differently above/below the meniscus. Intersect the inner wall to get
  // the displacement before evaluating either path.
  vec3 up=viewMatrix[1].xyz;
  float inside=.965;
  float level=vUvPart.y*2.-1.;
  vec3 glassRay=refract(-eye,n,1./1.47);
  float projection=-dot(n,glassRay);
  float wallDepth=projection-sqrt(max(.0,projection*projection-1.+inside*inside));
  vec3 entry=n+glassRay*wallDepth;
  vec3 axis=entry/inside;
  float h=dot(entry,up)-level;
  float aa=clamp(fwidth(h),.002,.055);
  float submerged=1.-smoothstep(-aa,aa,h);
  vec3 airRay=refract(glassRay,axis,1.47);
  vec3 waterRay=refract(glassRay,axis,1.47/1.333);
  float chord=max(.0,-2.*dot(entry,airRay));
  float slope=dot(airRay,up);
  float arrival=h+chord*slope;
  float surface=(1.-submerged)*(1.-smoothstep(-aa,aa,arrival));
  float t=clamp(-h/min(-.0001,slope),.0,chord);
  vec3 hit=entry+t*airRay;
  float radius=sqrt(max(.0001,inside*inside-level*level));
  vec3 planar=hit-up*dot(hit,up);
  float radial=length(planar)/radius;
  vec3 meniscus=normalize(up-.46*planar*smoothstep(.84,1.,radial));
  vec3 liquidRay=refract(airRay,meniscus,1./1.333);
  float b=dot(hit,liquidRay);
  float lengthAtSurface=max(0.,sqrt(max(.0,b*b+inside*inside-dot(hit,hit)))-b);

  float lengthAtWall=max(.0,-2.*dot(entry,waterRay));
  float vertical=dot(waterRay,up);
  float exitHeight=h+vertical*lengthAtWall;
  float internal=smoothstep(-aa,aa,exitHeight);
  float reflected=internal*(1.-smoothstep(.63,.72,vertical));
  float surfaceT=clamp(-h/max(.0001,vertical),0.,lengthAtWall);
  vec3 reflectedRay=reflect(waterRay,up);
  vec3 reflectionPoint=entry+surfaceT*waterRay;
  float along=dot(reflectionPoint,reflectedRay);
  float afterBounce=max(0.,sqrt(max(0.,along*along+inside*inside-dot(reflectionPoint,reflectionPoint)))-along);
  float thickness=mix(lengthAtWall, surfaceT+afterBounce*reflected,internal);
  vec3 transmittedRay=mix(waterRay,reflectedRay,reflected);
  vec3 exitPoint=mix(entry+lengthAtWall*waterRay,reflectionPoint+reflectedRay*afterBounce,reflected);
  vec3 exitRay=refract(transmittedRay,-normalize(exitPoint),1.333);
  vec3 environment=sampleStudio(dot(exitRay,exitRay)<.04?reflect(transmittedRay,axis):exitRay);

  // Beer attenuation together with an angle-dependent internal reflection.
  // The lens samples the studio rather than reading the scene framebuffer.
  vec3 extinction=mix(vec3(2.10,.48,.25),vec3(.135,.79,3.9),vUvPart.x);
  vec3 body=exp(-extinction*(.14+thickness*.9));
  vec3 face=exp(-extinction*(.08+lengthAtSurface*.76));
  vec3 tableLight=mix(vec3(.36,.52,.58),vec3(.95,.89,.68),vUvPart.x);
  float sweep=dot(transmittedRay,up);
  float caustic=strip(sweep,-.01,.024,.12)*reflected;
  vec3 lower=body*(.59+.26*environment+.21*reflected)+tableLight*body*(.16+.8*caustic);
  float foam=strip(radial,.945,.004,.033);
  vec3 upper=face*(.68+.23*smoothstep(-.6,.56,dot(planar,eye)));
  upper+=sampleStudio(reflect(airRay,meniscus))*.115+foam*tableLight*.32;
  upper*=1.-.48*smoothstep(.957,1.,radial);
  float inLiquid=clamp(surface+submerged,0.,1.);
  vec3 contents=mix(lower,upper,surface);
  float seam=1.-smoothstep(aa*.3,aa*1.95,abs(h));
  contents=mix(contents,body*.25,seam*.52);
  contents+=tableLight*strip(h,.024,.003,aa)*.28;
  contents+=reflection*(.04+f*.17)+vec3(.60,.76,.82)*soft;
  float wall=clamp(inLiquid*smoothstep(.13,.44,facing),0.,1.);
  c=mix(c,contents,wall*.95);
  coverage=max(coverage,wall*.89);
`;
