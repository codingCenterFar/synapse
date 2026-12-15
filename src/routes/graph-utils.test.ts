import { describe, expect, it } from 'vitest';
import type { SynthesisRoute } from '../types';
import { getRelatedNodeIds, previewOnPage, projectRouteGraph, queryRoutes, searchNodes } from './graph-utils';

const route: SynthesisRoute = {
  id: 'shared-graph', name: '共享上游分支', description: 'test', score: 90, steps: 3, availability: 70, duration: '未估算', reactions: [],
  nodes: [
    { id: 'T', name: '目标', smiles: 'c1ccccc1', kind: 'target' },
    { id: 'A', name: '中间体 Alpha', smiles: 'CO', kind: 'intermediate' },
    { id: 'B', name: '中间体 Beta', smiles: 'CCO', kind: 'intermediate' },
    { id: 'S', name: '共享原料', smiles: 'C', kind: 'starting' },
    { id: 'EA', name: 'A 独有原料', smiles: 'O', kind: 'starting' },
    { id: 'EB', name: 'B 独有原料', smiles: 'N', kind: 'starting' },
  ],
  edges: [ ['A', 'T'], ['B', 'T'], ['S', 'A'], ['S', 'B'], ['EA', 'A'], ['EB', 'B'] ].map(([source, target]) => ({ id: `${source}-${target}`, source, target, label: '转化' })),
};
const ids = (nodes: {id:string}[]) => nodes.map((node) => node.id).sort();

describe('DAG focus and branch collapse', () => {
  it('finds inclusive upstream and downstream without conflating sibling branches', () => {
    expect([...getRelatedNodeIds(route, 'A', 'upstream')].sort()).toEqual(['A', 'EA', 'S']);
    expect([...getRelatedNodeIds(route, 'S', 'downstream')].sort()).toEqual(['A', 'B', 'S', 'T']);
    expect(getRelatedNodeIds(route, 'missing', 'upstream').size).toBe(0);
  });
  it('keeps shared ancestors needed by an uncollapsed sibling and removes only the folded connections', () => {
    const result = projectRouteGraph(route, { focus: 'all', collapsed: new Set(['A']) });
    expect(ids(result.nodes)).toEqual(['A', 'B', 'EB', 'S', 'T']);
    expect(result.hiddenNodeCount).toBe(1);
    expect(result.collapsedCounts.A).toBe(1);
    expect(result.edges.map((edge) => edge.id)).toContain('S-B');
    expect(result.edges.map((edge) => edge.id)).not.toContain('S-A');
    expect(route.nodes).toHaveLength(6);
    expect(route.edges).toHaveLength(6);
  });
  it('hides a shared ancestor only after all routes that use it are folded, and restores losslessly', () => {
    const folded = projectRouteGraph(route, { focus: 'all', collapsed: new Set(['A', 'B']) });
    expect(ids(folded.nodes)).toEqual(['A', 'B', 'T']);
    expect(folded.hiddenNodeCount).toBe(3);
    const restored = projectRouteGraph(route, { focus: 'all', collapsed: new Set() });
    expect(restored.nodes).toEqual(route.nodes);
    expect(restored.edges).toEqual(route.edges);
  });
  it('focuses and collapses against the projected sinks, including a single-node view', () => {
    const upstream = projectRouteGraph(route, { focusId: 'A', focus: 'upstream', collapsed: new Set() });
    expect(ids(upstream.nodes)).toEqual(['A', 'EA', 'S']);
    expect(upstream.edges).toHaveLength(2);
    expect(projectRouteGraph(route, { focusId: 'A', focus: 'upstream', collapsed: new Set(['A']) }).nodes.map((node) => node.id)).toEqual(['A']);
    expect(projectRouteGraph(route, { focusId: 'EA', focus: 'upstream', collapsed: new Set() }).nodes).toHaveLength(1);
  });
  it('includes every sink in a graph with more than one output', () => {
    const multiple = { ...route, edges: route.edges.filter((edge) => edge.id !== 'B-T') };
    expect(projectRouteGraph(multiple, { focus: 'all', collapsed: new Set(['A']) }).nodes.some((node) => node.id === 'S')).toBe(true);
  });
});

describe('node search and candidate pagination', () => {
  const routes = Array.from({length:37},(_,index)=>({...route,id:`r${index}`,name:`Candidate ${index}`,score:90-index,steps:index+1,availability:index}));
  const base = {query:'',sort:'score' as const,filter:'all' as const,page:1,pageSize:8};
  it('searches names, ids and SMILES case-insensitively with a hard result limit', () => {
    expect(searchNodes(route.nodes,'alpha').map((node)=>node.id)).toEqual(['A']);
    expect(searchNodes(route.nodes,' c1ccccc1 ').map((node)=>node.id)).toEqual(['T']);
    expect(searchNodes(route.nodes,'原料',2)).toHaveLength(2);
    expect(searchNodes(route.nodes,'')).toEqual([]);
    expect(searchNodes(route.nodes,'不存在')).toEqual([]);
  });
  it('clamps pages after filtering and bounds mounted candidates', () => {
    const last=queryRoutes(routes,{...base,page:99});
    expect(last.page).toBe(5);expect(last.pages).toBe(5);expect(last.items).toHaveLength(5);
    const narrowed=queryRoutes(routes,{...base,page:5,query:'Candidate 36'});
    expect(narrowed.page).toBe(1);expect(narrowed.total).toBe(1);expect(narrowed.items[0].id).toBe('r36');
    expect(queryRoutes(routes,{...base,page:-5}).page).toBe(1);
  });
  it('handles zero results and invalid page sizes without an impossible pagination state', () => {
    expect(queryRoutes(routes,{...base,query:'nothing'})).toMatchObject({items:[],total:0,pages:1,page:1});
    expect(queryRoutes([], {...base,page:20})).toMatchObject({items:[],pages:1,page:1});
    expect(queryRoutes(routes,{...base,pageSize:0}).items).toHaveLength(1);
  });
  it('sorts and filters while preserving stable ties and the original array', () => {
    expect(queryRoutes(routes,{...base,sort:'availability'}).items[0].id).toBe('r36');
    expect(queryRoutes(routes,{...base,filter:'short'}).total).toBe(3);
    expect(queryRoutes(routes,{...base,filter:'branched'}).total).toBe(37);
    expect(queryRoutes(routes.map((r)=>({...r,score:80})),base).items.map((r)=>r.id)).toEqual(routes.slice(0,8).map((r)=>r.id));
    expect(routes[0].id).toBe('r0');
  });
  it('previews only a candidate on the rendered page', () => {
    const page = queryRoutes(routes, { ...base, page: 2 }).items;
    expect(previewOnPage(page, routes[0].id)).toBe(page[0]);
    expect(previewOnPage(page, page[1].id)).toBe(page[1]);
    expect(previewOnPage([], routes[0].id)).toBeNull();
  });
});
