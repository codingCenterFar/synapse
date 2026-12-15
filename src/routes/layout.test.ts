import { describe, expect, it } from 'vitest';
import { layoutGraph } from './layout';
import { makeStressRoute } from './stress';

describe('DAG layout geometry',()=>{
  it.each(['LR','TB'] as const)('positions all nodes with forward edges in %s layout',(direction)=>{
    const route=makeStressRoute(32);
    const layout=layoutGraph({...route,direction,density:'structure'});
    expect(Object.keys(layout.positions)).toHaveLength(32);
    expect(layout.width).toBeGreaterThan(0);expect(layout.height).toBeGreaterThan(0);
    for(const edge of route.edges){const a=layout.positions[edge.source],b=layout.positions[edge.target];expect(direction==='LR'?a.x:a.y).toBeLessThan(direction==='LR'?b.x:b.y);}
    const positions=Object.values(layout.positions);
    for(let i=0;i<positions.length;i++)for(let j=i+1;j<positions.length;j++){
      const a=positions[i],b=positions[j];
      expect(Math.abs(a.x-b.x)>=layout.nodeWidth||Math.abs(a.y-b.y)>=layout.nodeHeight).toBe(true);
    }
  });
  it('handles a one-node focus and an empty graph',()=>{
    expect(layoutGraph({nodes:[{id:'one'}],edges:[],direction:'LR',density:'compact'}).positions.one).toEqual({x:30,y:30});
    expect(layoutGraph({nodes:[],edges:[],direction:'TB',density:'compact'})).toMatchObject({positions:{},width:0,height:0});
  });
  it('rejects duplicate nodes, missing endpoints, and cycles before layout',()=>{
    const defaults={direction:'LR' as const,density:'compact' as const};
    expect(()=>layoutGraph({...defaults,nodes:[{id:'a'},{id:'a'}],edges:[]})).toThrow('重复');
    expect(()=>layoutGraph({...defaults,nodes:[{id:'a'}],edges:[{source:'a',target:'missing'}]})).toThrow('无效');
    expect(()=>layoutGraph({...defaults,nodes:[{id:'a'},{id:'b'}],edges:[{source:'a',target:'b'},{source:'b',target:'a'}]})).toThrow('循环');
  });
  it.each([32,128,512])('records actual Dagre layout timings for %i nodes without a flaky latency threshold',(count)=>{
    const route=makeStressRoute(count);
    const started=performance.now();
    const layout=layoutGraph({...route,direction:'LR',density:'compact'});
    const total=performance.now()-started;
    expect(Object.keys(layout.positions)).toHaveLength(count);
    expect(Object.values(layout.positions).every(({x,y})=>Number.isFinite(x)&&Number.isFinite(y))).toBe(true);
    console.info(JSON.stringify({measurement:'Dagre pure layout in Vitest/Node; not browser paint',nodes:count,edges:route.edges.length,layoutMs:Number(layout.durationMs.toFixed(2)),totalMs:Number(total.toFixed(2)),width:layout.width,height:layout.height}));
  },20000);
});
