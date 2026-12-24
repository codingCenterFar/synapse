"""Local small-molecule graph search over the AiZynthFinder USPTO policies.

No network, process execution, reaction conditions or writes at inference time.
The search order and displayed ranking are Synapse heuristics, not yields.
"""
from __future__ import annotations

import csv
import gzip
import hashlib
import json
import math
import sys
import time
import uuid
from datetime import datetime, timezone
from functools import lru_cache
from typing import NamedTuple

import numpy as np
import onnxruntime as ort
from rdkit import Chem, RDLogger
from rdkit.Chem import rdFingerprintGenerator, rdMolDescriptors
from rdchiral.main import rdchiralRun, rdchiralReactants, rdchiralReaction

from assets import ROOT, verify, digest

RDLogger.DisableLog('rdApp.*')
FP = rdFingerprintGenerator.GetMorganGenerator(radius=2, fpSize=2048, includeChirality=False)
STOCK_SHA = '46c970b73564c77b6d98a88ebdcbfe093ea98b545c2992d5dbee69d3c9497206'
VERSION = 'USPTO · 11430881 / Synapse 1'
STOCK = 'PaRoutes v2 n1 + n5'
NAME = 'AiZynthFinder USPTO ONNX'

class InvalidInput(ValueError):
    pass

class Step(NamedTuple):
    output: str
    inputs: tuple[str, ...]
    template: int
    prior: float
    filtered: float

def canonical(text: str) -> str:
    params=Chem.SmilesParserParams()
    params.parseName=False
    mol=Chem.MolFromSmiles(text,params)
    if mol is None or not 1 <= mol.GetNumAtoms() <= 128 or len(Chem.GetMolFrags(mol))!=1:
        raise InvalidInput('需要一个有效的单分子结构，最多 128 个显式原子。')
    for atom in mol.GetAtoms():
        if not atom.GetAtomicNum() or atom.HasQuery():
            raise InvalidInput('目标中含查询原子，请先补全分子结构。')
        atom.SetAtomMapNum(0)
    return Chem.MolToSmiles(mol,canonical=True,isomericSmiles=True)

def fingerprint(text):
    return FP.GetFingerprintAsNumPy(Chem.MolFromSmiles(text)).astype('float32')

def tanimoto(fp_a, fp_b) -> float:
    a = fp_a > 0
    b = fp_b > 0
    union = int(np.sum(a | b))
    if union == 0:
        return 0.0
    return float(int(np.sum(a & b)) / union)

def session(path):
    opts=ort.SessionOptions()
    opts.intra_op_num_threads=2
    opts.inter_op_num_threads=1
    opts.add_session_config_entry('session.intra_op.allow_spinning','0')
    return ort.InferenceSession(str(path),sess_options=opts,providers=['CPUExecutionProvider'])

class Predictor:
    def __init__(self):
        verify()
        if digest(ROOT/'stock.smi')!=STOCK_SHA:
            raise RuntimeError('参考库校验失败')
        self.policy=session(ROOT/'model.onnx')
        self.filter=session(ROOT/'uspto_filter_model.onnx')
        with gzip.open(ROOT/'uspto_templates.csv.gz','rt') as f:
            self.templates=[row['retro_template'] for row in csv.DictReader(f,delimiter='\t')]
        if len(self.templates)!=42554 or self.policy.get_outputs()[0].shape[-1] != len(self.templates):
            raise RuntimeError('模型和模板数量不匹配')
        self.stock=set((ROOT/'stock.smi').read_text().splitlines())

    @lru_cache(maxsize=400)
    def template(self, idx):
        return rdchiralReaction(self.templates[idx])

    def expand(self, text, deadline):
        parent=rdchiralReactants(text)
        fp=fingerprint(text)
        probabilities=self.policy.run(None,{'dense_input':fp[None,:]})[0][0]
        if not np.isfinite(probabilities).all():
            raise RuntimeError('模型返回无效概率')
        proposals={}
        for index in np.argsort(-probabilities)[:80]:
            if time.monotonic()>deadline or len(proposals)>=24:
                break
            try:
                # Recreate reactant state per product, reuse only compiled templates.
                hits=rdchiralRun(self.template(int(index)),parent)
            except (ValueError,RuntimeError,KeyError,IndexError,AssertionError):
                continue
            for raw in sorted(hits)[:8]:
                try:
                    inputs=tuple(sorted({canonical(token) for token in raw.split('.') if token}))
                except (ValueError,RuntimeError):
                    continue
                if not inputs or text in inputs or len(inputs)>5 or inputs in proposals:
                    continue
                proposals[inputs]=(int(index),float(probabilities[index]))
        if not proposals:
            return []
        # AiZynthFinder's retro reaction difference goes from target to precursors.
        diff=np.stack([fp-sum(fingerprint(s) for s in inputs) for inputs in proposals])
        keep=self.filter.run(None,{'input_1':np.tile(fp,(len(proposals),1)),'input_2':diff})[0].reshape(-1)
        best=[Step(text,k,i,p,float(f)) for (k,(i,p)),f in zip(proposals.items(),keep)
              if math.isfinite(f) and f>=0.05 and p>0]
        return sorted(best,key=lambda x:x.prior*x.filtered,reverse=True)[:12]

    def leaves(self, path):
        return sorted({s for step in path for s in step.inputs}-{step.output for step in path})

    def stats(self,path):
        leaves=self.leaves(path)
        found=sum(s in self.stock for s in leaves)
        coverage=found/len(leaves)
        support=math.exp(sum(math.log(max(1e-12,x.prior*x.filtered)) for x in path)/len(path))
        score=100*(.50*math.sqrt(support)+.35*coverage+.15/len(path))
        return found,len(leaves),round(score,2)

    def search(self,target,options):
        # Bounded beam search. Try the target even when it is in the benchmark stock.
        deadline=time.monotonic()+17
        cache={}
        beam=[()]
        candidates={}
        complete=[]
        limited=False
        for depth in range(min(options["maxSteps"],12)):
            pending=[]
            for path in beam:
                if time.monotonic()>deadline or len(cache)>=28:
                    limited=True
                    break
                open_leaves=[s for s in self.leaves(path) if s not in self.stock] if path else [target]
                if not open_leaves: continue
                # Branch only on an unresolved leaf. Shared inputs are represented once.
                leaf=max(open_leaves,key=lambda x:Chem.MolFromSmiles(x).GetNumHeavyAtoms())
                if leaf not in cache:
                    cache[leaf]=self.expand(leaf,deadline)
                for step in cache[leaf]:
                    if any(x.output in step.inputs for x in path):
                        continue
                    trial=path+(step,)
                    signature=tuple(sorted((x.output,x.inputs) for x in trial))
                    if signature in candidates:continue
                    candidates[signature]=trial
                    count,total,_=self.stats(trial)
                    if count==total:complete.append(trial)
                    else:pending.append(trial)
            if limited or not pending or len(complete)>=max(4,options['maxRoutes']):
                break
            beam=sorted(pending,key=lambda path:self.stats(path)[2],reverse=True)[:5]
        def key(path):
            found,total,score=self.stats(path)
            preference={'shortest':-len(path),'available':found/total,'balanced':score}[options['strategy']]
            return (found==total,preference,score)
        # A candidate that still needs expansion is retained only as an explicit partial result.
        ranked=sorted(candidates.values(),key=key,reverse=True)
        selected=[]
        known=set()
        for path in ranked:
            signature=tuple(self.leaves(path))
            if signature in known:continue
            # A prefix of a solved branch is not an alternative solution.
            if any(len(path)<len(other) and other[:len(path)]==path for other in complete):continue
            known.add(signature)
            selected.append(path)
            if len(selected)>=min(options['maxRoutes'],12):break
        return selected,limited or time.monotonic()>deadline

    def describe(self, target, path, original, title, identities, ordinal):
        found,total,score=self.stats(path)
        code=hashlib.sha256(repr([(s.output,s.inputs) for s in path]).encode()).hexdigest()[:14]
        leaves=set(self.leaves(path))
        def nodeid(s):
            return 'target' if s==target else 'm'+str(identities[s])
        nodes=[]
        for s in dict.fromkeys([target]+[a for x in path for a in x.inputs]):
            role='target' if s==target else 'starting' if s in leaves else 'intermediate'
            formula=rdMolDescriptors.CalcMolFormula(Chem.MolFromSmiles(s))
            nodes.append(dict(id=nodeid(s),kind=role,name=title if s==target else formula+' · M'+str(identities[s]),
                              smiles=original if s==target else s,referenceStock=s in self.stock))
        edges=[]
        reactions=[]
        for i,x in enumerate(reversed(path),1):
            label=f'转化 {i:02}'
            desc=f'USPTO 模板 #{x.template} · 模型提出的结构关系，反应条件与可行性尚未验证。'
            reactions.append(dict(id=f'rx-{code}-{i}',name=label,inputs=list(map(nodeid,x.inputs)),
                                  output=nodeid(x.output),description=desc,
                                  prediction=dict(template=x.template,prior=x.prior,filter=x.filtered)))
            for a in x.inputs:
                edges.append(dict(id=f'e{len(edges)}',source=nodeid(a),target=nodeid(x.output),label=label))
        label='参考库全命中' if found==total else '部分路线 · 尚有起点待核查'
        return dict(id='local-'+code,name=f'模型路线 {ordinal:02} · {len(path)} 步',duration='未预测',
                    score=score,steps=len(path),availability=round(100*found/total,1),nodes=nodes,edges=edges,
                    description=f'{label}。{total} 个起始结构中有 {found} 个命中 PaRoutes，未验证实际库存或实验效果。',
                    reactions=reactions,model={'solved':found==total,'matched':found,'total':total})

    def predict(self,data):
        start=time.monotonic()
        text=data['input']['smiles']
        options=data['options']
        if not isinstance(text,str) or len(text)>4096 or not text.strip() or '>' in text:
            raise InvalidInput('请先确定一个独立的目标分子。')
        target=canonical(text)
        title=data['input'].get('name') or rdMolDescriptors.CalcMolFormula(Chem.MolFromSmiles(target))
        paths,limited=self.search(target,options)
        ids={s:i+1 for i,s in enumerate(sorted({a for p in paths for x in p for a in x.inputs}))}
        routes=[self.describe(target,p,text,title,ids,i+1) for i,p in enumerate(paths)]
        now=datetime.now(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00','Z')
        tip='本机模型预测 · 评分仅用于候选排序。命中率来自 PaRoutes 参考库，不代表库存或实验成功率。'
        if limited:tip+='已达到本轮搜索预算。'
        if not routes:tip='在本轮模板、过滤阈值与搜索预算下未找到可展示的路线。没有替换为示例。'
        return dict(id='retro-'+str(uuid.uuid4()),routes=routes,source='api',createdAt=now,notice=tip,
                    model=dict(name=NAME,version=VERSION,dataset='USPTO',stock=STOCK,elapsedMs=round(1000*(time.monotonic()-start))))

    def bridge(self, data):
        """F3.1: Targeted 1-3 step local bridge search with blacklist filtering and Tanimoto Top-3 fallback."""
        start = time.monotonic()
        raw_down = data.get('downstream', '')
        if not isinstance(raw_down, str) or not raw_down.strip() or '>' in raw_down:
            raise InvalidInput('断链下游产物 SMILES 无效。')
        downstream = canonical(raw_down)

        upstreams = []
        for raw in (data.get('upstreams') or []):
            if isinstance(raw, str) and raw.strip() and '>' not in raw:
                try:
                    c = canonical(raw)
                    if c != downstream and c not in upstreams:
                        upstreams.append(c)
                except InvalidInput:
                    continue
        upstream_set = set(upstreams)

        exclude_set = set()
        for raw in (data.get('exclude') or []):
            if isinstance(raw, str) and raw.strip() and '>' not in raw:
                try:
                    exclude_set.add(canonical(raw))
                except InvalidInput:
                    continue

        max_depth = max(1, min(3, int(data.get('maxDepth', 2))))
        budget_sec = min(6.0, max(0.8, float(data.get('budgetSec', 4.5))))
        deadline = time.monotonic() + budget_sec

        goal_set = upstream_set | self.stock
        cache = {}
        beam = [()]
        seen_sigs = set()
        exact_paths = []
        fallback_map = {}  # precursor_smiles -> (path_from_downstream, support)
        limited = False

        def expand_filtered(smiles):
            if smiles not in cache:
                raw_steps = self.expand(smiles, deadline)
                cache[smiles] = [
                    step for step in raw_steps
                    if not any(inp in exclude_set for inp in step.inputs)
                ]
            return cache[smiles]

        def path_support(path):
            if not path:
                return 0.0
            return math.exp(sum(math.log(max(1e-12, s.prior * s.filtered)) for s in path) / len(path))

        for depth in range(max_depth):
            pending = []
            for path in beam:
                if time.monotonic() > deadline or len(cache) >= 24:
                    limited = True
                    break
                open_leaves = [s for s in self.leaves(path) if s not in goal_set] if path else [downstream]
                if not open_leaves:
                    continue
                # Expand the open leaf most distant from upstream / largest heavy atom count
                leaf = max(open_leaves, key=lambda x: Chem.MolFromSmiles(x).GetNumHeavyAtoms())
                for step in expand_filtered(leaf):
                    if any(x.output in step.inputs for x in path):
                        continue
                    trial = path + (step,)
                    sig = tuple(sorted((x.output, x.inputs) for x in trial))
                    if sig in seen_sigs:
                        continue
                    seen_sigs.add(sig)
                    trial_leaves = self.leaves(trial)
                    sup = path_support(trial)

                    # Record 1-2 step precursors for Tanimoto fallback
                    if len(trial) <= 2:
                        for cand in trial_leaves:
                            if cand == downstream or cand in exclude_set:
                                continue
                            prev = fallback_map.get(cand)
                            if prev is None or len(trial) < len(prev[0]) or (len(trial) == len(prev[0]) and sup > prev[1]):
                                fallback_map[cand] = (trial, sup)

                    hit_upstreams = [u for u in trial_leaves if u in upstream_set]
                    all_resolved = all(l in goal_set for l in trial_leaves)
                    if all_resolved and (hit_upstreams or not upstream_set):
                        exact_paths.append((len(hit_upstreams), -len(trial), sup, trial, hit_upstreams, trial_leaves))
                    elif depth + 1 < max_depth:
                        pending.append((len(hit_upstreams), sup, trial))
            if limited or not pending or len(exact_paths) >= 6:
                break
            pending.sort(key=lambda item: (item[0], item[1]), reverse=True)
            beam = [item[2] for item in pending[:5]]

        def serialize_steps(path):
            # Return in forward synthesis order (upstream -> downstream)
            return [
                dict(
                    output=s.output,
                    inputs=list(s.inputs),
                    template=s.template,
                    prior=round(s.prior, 4),
                    filtered=round(s.filtered, 4),
                )
                for s in reversed(path)
            ]

        elapsed_ms = max(1, round((time.monotonic() - start) * 1000))
        if exact_paths:
            exact_paths.sort(key=lambda x: (x[0], x[1], x[2]), reverse=True)
            out_paths = []
            for idx, (hits, _, sup, path, matched, leaves) in enumerate(exact_paths[:3], 1):
                out_paths.append(dict(
                    id=f'bridge-{idx}',
                    steps=serialize_steps(path),
                    matchedUpstreams=matched,
                    leaves=leaves,
                    score=round(100 * math.sqrt(max(0.0, sup)), 1),
                ))
            return dict(
                ok=True,
                mode='exact',
                paths=out_paths,
                fallbackPrecursors=[],
                elapsedMs=elapsed_ms,
                limited=limited,
            )

        # Fallback: Top-3 1-2 step precursors by Tanimoto similarity to upstream molecules
        ref_list = upstreams if upstreams else [downstream]
        ref_fps = [(s, fingerprint(s)) for s in ref_list]
        scored = []
        for cand_smiles, (path, sup) in fallback_map.items():
            cand_fp = fingerprint(cand_smiles)
            best_sim = -1.0
            best_up = ref_list[0]
            for up_s, up_fp in ref_fps:
                sim = tanimoto(cand_fp, up_fp)
                if sim > best_sim:
                    best_sim = sim
                    best_up = up_s
            formula = rdMolDescriptors.CalcMolFormula(Chem.MolFromSmiles(cand_smiles))
            scored.append((best_sim, -len(path), sup, cand_smiles, formula, best_up, path))

        scored.sort(key=lambda x: (x[0], x[1], x[2]), reverse=True)
        fallback_precursors = [
            dict(
                smiles=cand_s,
                formula=formula,
                tanimoto=round(sim, 3),
                bestUpstream=best_up,
                stepsFromDownstream=serialize_steps(path),
            )
            for sim, _, _, cand_s, formula, best_up, path in scored[:3]
        ]
        return dict(
            ok=True,
            mode='fallback' if fallback_precursors else 'empty',
            paths=[],
            fallbackPrecursors=fallback_precursors,
            elapsedMs=elapsed_ms,
            limited=limited,
        )

def emit(data):
    print(json.dumps(data,ensure_ascii=False,allow_nan=False),flush=True)

if __name__=='__main__':
    runner=Predictor()
    for line in sys.stdin:
        try:
            request=json.loads(line)
            if request.get('action')=='bridge':
                emit(dict(result=runner.bridge(request)))
            else:
                emit(dict(result=runner.predict(request)))
        except InvalidInput as err:
            emit(dict(error=str(err),status=422))
        except Exception as err:
            print('Inference error: '+type(err).__name__,file=sys.stderr,flush=True)
            emit(dict(error='模型未能完成本次搜索，请检查分子结构或重试。',status=500))
