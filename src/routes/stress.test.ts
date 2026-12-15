import { describe, expect, it } from 'vitest';
import { getRelatedNodeIds } from './graph-utils';
import { makeStressResult, makeStressRoute } from './stress';

function checkDag(nodes:string[],edges:{source:string;target:string}[]) {
  const incoming=new Map(nodes.map((id)=>[id,0]));
  const outgoing=new Map<string,string[]>();
  edges.forEach(({source,target})=>{expect(incoming.has(source)).toBe(true);expect(incoming.has(target)).toBe(true);incoming.set(target,incoming.get(target)!+1);outgoing.set(source,[...(outgoing.get(source)??[]),target]);});
  const ready=nodes.filter((id)=>incoming.get(id)===0);let visited=0;
  while(ready.length){const id=ready.pop()!;visited++;for(const target of outgoing.get(id)??[]){incoming.set(target,incoming.get(target)!-1);if(incoming.get(target)===0)ready.push(target);}}
  return visited===nodes.length;
}

describe('render-only stress fixtures',()=>{
  it.each([32,128,512])('generates exactly %i connected DAG nodes and valid shared branches',(count)=>{
    const route=makeStressRoute(count);
    expect(route.nodes).toHaveLength(count);
    expect(new Set(route.nodes.map((node)=>node.id)).size).toBe(count);
    expect(new Set(route.edges.map((edge)=>edge.id)).size).toBe(route.edges.length);
    expect(route.nodes.filter((node)=>node.kind==='target')).toHaveLength(1);
    expect(checkDag(route.nodes.map((node)=>node.id),route.edges)).toBe(true);
    expect(getRelatedNodeIds(route,'stress-n0','upstream').size).toBe(count);
    expect(route.edges.length).toBeGreaterThan(count-1);
    const ids=new Set(route.nodes.map((node)=>node.id));
    for(const step of route.reactions){expect(ids.has(step.output)).toBe(true);expect(step.inputs.every((id)=>ids.has(id))).toBe(true);expect(step.inputs.length).toBeGreaterThan(0);}
    expect(route.steps).toBe(route.reactions.length);
  });
  it.each([12,60,120])('generates %i clearly marked candidates without duplicating immutable graph storage',(count)=>{
    const result=makeStressResult(count,128);
    expect(result.routes).toHaveLength(count);
    expect(new Set(result.routes.map((route)=>route.id)).size).toBe(count);
    expect(result.notice).toContain('不代表化学推理');
    expect(result.input.name).toContain('非化学推理');
    expect(result.source).toBe('demo');
    expect(result.routes[0].nodes).toBe(result.routes[1].nodes);
    expect(result.routes.every((route)=>route.name.includes('渲染测试'))).toBe(true);
  });
  it('rejects unsupported sizes instead of silently creating oversized workloads',()=>{
    for(const count of [0,1,2.5,1025,Number.NaN])expect(()=>makeStressRoute(count)).toThrow();
    for(const count of [0,-1,2.5,201,Number.NaN])expect(()=>makeStressResult(count,32)).toThrow();
  });
});
