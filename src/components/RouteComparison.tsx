import { useMemo, useState } from 'react';
import { ArrowRight, GitCompare } from 'lucide-react';
import { compareStructures } from '../routes/difference';
import { MoleculeView } from './MoleculeView';
import { moleculeIdentity } from '../lib/chemistry';
import { coverageNote, predictionNote, usesReference } from '../assistant/bridge';
import { predictionSource } from '../assistant/providers';
import type { InferenceResult, SynthesisRoute } from '../types';
import Modal from './ui/Modal';
import './route-comparison.css';

const materialCache = new WeakMap<SynthesisRoute, Map<string, string>>();
const INITIAL_MATERIALS = 8;
const roles = { starting: '起始原料', intermediate: '中间体', target: '目标分子' };

function startingMaterials(route: SynthesisRoute, identities: Map<string, string>) {
  const cached = materialCache.get(route);
  if (cached) return cached;
  const materials = new Map<string, string>();
  for (const node of route.nodes) {
    if (node.kind !== 'starting') continue;
    let identity = identities.get(node.smiles);
    if (!identity) {
      identity = moleculeIdentity(node.smiles);
      identities.set(node.smiles, identity);
    }
    if (!materials.has(identity)) materials.set(identity, node.name);
  }
  materialCache.set(route, materials);
  return materials;
}

function MaterialList({ items, counterpart }: { items: Map<string, string>; counterpart: Map<string, string> }) {
  const [expanded, setExpanded] = useState(false);
  if (!items.size) return <span>未提供起始原料</span>;
  const sorted = [...items].sort(([a], [b]) => Number(counterpart.has(a)) - Number(counterpart.has(b)));
  function renderMaterial([id, name]: [string, string]) {
    const common = counterpart.has(id);
    return <li key={id}>
      <span>{name}</span>
      <small className={common ? 'route-comparison-shared' : undefined}>
        {counterpart.size === 0 ? '对照原料未提供' : common ? '共有' : '此路线独有'}
      </small>
    </li>;
  }
  return <>
    <ul>{sorted.slice(0, INITIAL_MATERIALS).map(renderMaterial)}</ul>
    {sorted.length > INITIAL_MATERIALS && <details onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary>其余 {sorted.length - INITIAL_MATERIALS} 种原料</summary>
      {expanded && <ul>{sorted.slice(INITIAL_MATERIALS).map(renderMaterial)}</ul>}
    </details>}
  </>;
}

function CountRow({ label, hint, values, unit }: {
  label: string;
  hint?: string;
  values: [number, number];
  unit: string;
}) {
  return <tr>
    <th scope="row">{label}{hint && <small>{hint}</small>}</th>
    <td data-different={values[0] !== values[1]}>{values[0]}{unit}</td>
    <td data-different={values[0] !== values[1]}>{values[1]}{unit}</td>
  </tr>;
}

export function RouteComparison({ routes: [left, right], source, model, routeProvider, onClose, onSpatial }: {
  onSpatial?:()=>void;
  routes: [SynthesisRoute, SynthesisRoute];
  source: InferenceResult['source'];
  model?: InferenceResult['model'];
  routeProvider?: InferenceResult['routeProvider'];
  onClose: () => void;
}) {
  const identities = new Map<string, string>();
  const leftMaterials = startingMaterials(left, identities);
  const rightMaterials = startingMaterials(right, identities);
  const branches = (route: SynthesisRoute) => route.reactions.filter((reaction) => reaction.inputs.length > 1).length;
  const stepDelta = Math.abs(left.steps - right.steps);
  const reference = usesReference({source,model,routes:[left,right]});
  const sourceLabel = source === 'demo' ? '演示数据' : predictionSource(routeProvider, model);
  const difference = useMemo(()=>compareStructures(left,right),[left,right]);
  return <Modal open onClose={onClose} title="比较两条路线" className="route-compare-dialog"
    description="并排核对反应步数、原料、分支和评分来源。">
    {onSpatial && <button className="lens-entry" type="button" onClick={onSpatial}><GitCompare size={16}/>进入三维叠合</button>}
    <section className="structure-delta" aria-label="分子角色差异">
      <h3>共有 {difference.shared} 种结构 · {difference.changes.length} 种角色改变</h3>
      <p>左侧独有 {difference.leftOnly} 种，右侧独有 {difference.rightOnly} 种。{difference.ambiguous>0 && `有 ${difference.ambiguous} 种结构重复出现，角色待确认。`}</p>
      {difference.changes.slice(0,8).map(({before,after})=><div className="role-change" key={before.id}>
        <MoleculeView smiles={before.smiles} width={86} height={48}/>
        <div><strong>{before.name}</strong><span>{roles[before.kind]} <ArrowRight size={14}/> <b>{roles[after.kind]}</b></span></div>
      </div>)}
      {difference.changes.length>8 && <p>仅列出前 8 个角色变化。</p>}
    </section>
    <div className="route-compare-table-wrap">
      <table className="route-compare-table">
        <thead>
          <tr><th scope="col">比较项</th><th scope="col">{left.name}</th><th scope="col">{right.name}</th></tr>
        </thead>
        <tbody>
          <CountRow label="反应步数" hint={stepDelta ? `相差 ${stepDelta} 步` : '步数相同'} values={[left.steps, right.steps]} unit=" 步" />
          <tr>
            <th scope="row">起始原料</th>
            <td><MaterialList items={leftMaterials} counterpart={rightMaterials} /></td>
            <td><MaterialList items={rightMaterials} counterpart={leftMaterials} /></td>
          </tr>
          <CountRow label="分支" hint="含多个前体的反应" values={[branches(left), branches(right)]} unit=" 个汇合步骤" />
          <CountRow label="综合评分" values={[left.score, right.score]} unit=" / 100" />
          <CountRow label={reference ? '参考库命中率' : '原料可得性'} values={[left.availability, right.availability]} unit="%" />
          {reference && (left.model || right.model) && <tr>
            <th scope="row">命中 / 起始结构</th>
            {[left,right].map(route=><td key={route.id}>
              {route.model ? route.model.matched+' / '+route.model.total+(route.model.solved?'':' · 待核查') : '未提供'}
            </td>)}
          </tr>}
          <tr><th scope="row">来源</th><td>{sourceLabel}</td><td>{sourceLabel}</td></tr>
        </tbody>
      </table>
    </div>
    <div className="route-compare-notes">
      <h3>评分定义与缺失信息</h3>
      <p>{source==='demo'?'两项分数均为演示值。综合评分从高到低排序，原料可得性是示例百分比。':predictionNote+'评分不能解释为实验成功率。'}</p>
      <p>{reference
        ? (model?.stock ? '参考库为 '+model.stock+'。':'')+coverageNote+'未命中的起始结构仍待展开或核查来源。'
        : (source==='api'?'可得性为接口提供的百分比。':'')+'当前结果未提供库存库位、实时数量或供应商信息。'}</p>
    </div>
  </Modal>;
}
