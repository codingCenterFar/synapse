import { lazy, Suspense, useRef, useState } from 'react';
import { ArrowRight, History, LoaderCircle, PencilRuler, Sparkles, Star, Wrench } from 'lucide-react';
import { Modal } from '../../components/ui/Modal';
import { SelectField } from '../../components/ui/SelectField';
import { MoleculeView } from '../../components/MoleculeView';
import { moleculeIdentity } from '../../lib/chemistry';
import type { ChemicalEditorHandle } from '../../components/ChemicalEditor';
import { requestLocalBridge } from './client';
import type {
  BlacklistItem,
  BridgeFallbackPrecursor,
  BridgeResult,
  BridgeStepProposal,
  BrokenLink,
  FavoriteReaction,
  MoleculeNode,
  ReactionCondition,
  ReactionNode,
  WorkbenchGraph,
} from './types';

const ChemicalEditor = lazy(() =>
  import('../../components/ChemicalEditor').then((m) => ({ default: m.ChemicalEditor })),
);

const PURIFICATION_PRESETS = ['重结晶', '打浆', '萃取分液', '减压蒸馏', '柱层析', '过滤'];

export function MoleculeEditModal({
  molecule,
  onSave,
  onClose,
}: {
  molecule: MoleculeNode;
  onSave: (smiles: string, name: string) => void;
  onClose: () => void;
}) {
  const [smiles, setSmiles] = useState(molecule.smiles);
  const [name, setName] = useState(molecule.name);
  const [useSketcher, setUseSketcher] = useState(false);
  const [error, setError] = useState('');
  const editorRef = useRef<ChemicalEditorHandle>(null);

  async function submit() {
    setError('');
    let nextSmiles = smiles.trim();
    if (useSketcher && editorRef.current) {
      try {
        const read = await editorRef.current.readSmiles();
        if (read.trim()) nextSmiles = read.trim();
      } catch (e) {
        setError(e instanceof Error ? e.message : '读取绘图结构失败。');
        return;
      }
    }
    try {
      moleculeIdentity(nextSmiles);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'SMILES 无法解析，请检查结构。');
      return;
    }
    onSave(nextSmiles, name.trim() || molecule.name);
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={`替换分子结构 · ${molecule.name}`}
      className="scenario-dialog wb-modal-wide"
      description="快速修改 SMILES 并即时预览；如需手动绘制复杂骨架，可按需启用 Ketcher 绘图器。"
    >
      <div className="wb-form-grid">
        <label>
          <span>分子名称</span>
          <input value={name} maxLength={64} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          <span>SMILES 结构</span>
          <input
            value={smiles}
            onChange={(e) => {
              setSmiles(e.target.value);
              setError('');
            }}
            placeholder="例如 CC(=O)Oc1ccccc1C(=O)O"
          />
        </label>
      </div>

      <div className="wb-sketch-toggle">
        <button
          type="button"
          className="sim-btn"
          onClick={() => setUseSketcher((v) => !v)}
        >
          <PencilRuler size={14} />
          {useSketcher ? '切回轻量 SMILES 预览' : '按需启用 Ketcher 绘图器'}
        </button>
      </div>

      {useSketcher ? (
        <div className="wb-ketcher-box">
          <Suspense
            fallback={
              <div className="sim-empty">
                <LoaderCircle size={20} className="spin" />
                正在按需加载 Ketcher 化学绘图器…
              </div>
            }
          >
            <ChemicalEditor
              ref={editorRef}
              initialValue={smiles}
              onChange={(next) => {
                if (next.trim()) setSmiles(next.trim());
              }}
            />
          </Suspense>
        </div>
      ) : (
        <div className="wb-mol-preview-box">
          <MoleculeView smiles={smiles} width={280} height={130} />
        </div>
      )}

      {error && <p className="wb-field-err" role="alert">{error}</p>}

      <div className="sim-actions wb-modal-footer">
        <button type="button" className="sim-btn" onClick={onClose}>
          取消
        </button>
        <button type="button" className="sim-btn primary" onClick={submit}>
          应用并触发规则预检
        </button>
      </div>
    </Modal>
  );
}

export function InsertReactionModal({
  anchor,
  position,
  favorites = [],
  onSave,
  onClose,
}: {
  anchor: MoleculeNode;
  position: 'before' | 'after';
  favorites?: FavoriteReaction[];
  onSave: (input: {
    reactionName: string;
    intermediateSmiles: string;
    intermediateName: string;
    leaveBroken: boolean;
    conditions?: Partial<ReactionCondition>;
  }) => void;
  onClose: () => void;
}) {
  const [reactionName, setReactionName] = useState(position === 'before' ? '前置合成步' : '后置转化步');
  const [leaveBroken, setLeaveBroken] = useState(false);
  const [intermediateName, setIntermediateName] = useState('新增前体/中间体');
  const [intermediateSmiles, setIntermediateSmiles] = useState('');
  const [presetConditions, setPresetConditions] = useState<Partial<ReactionCondition> | undefined>();
  const [error, setError] = useState('');

  function submit() {
    setError('');
    if (!leaveBroken) {
      try {
        moleculeIdentity(intermediateSmiles.trim());
      } catch (e) {
        setError(e instanceof Error ? e.message : '请填写合法 SMILES，或勾选“留空生成断链”。');
        return;
      }
    }
    onSave({
      reactionName: reactionName.trim() || '自定义转化',
      intermediateSmiles: intermediateSmiles.trim(),
      intermediateName: intermediateName.trim() || '新增中间体',
      leaveBroken,
      conditions: presetConditions,
    });
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={`${position === 'before' ? '前置' : '后置'}插入步骤 · ${anchor.name}`}
      className="scenario-dialog"
      description="可手填新前体/中间体直接连入二分图、复用团队收藏反应条件，或留空生成红虚线待桥接断链。"
    >
      {favorites.length > 0 && (
        <div className="wb-fav-picker">
          <span>
            <Star size={12} /> 从收藏反应库复用：
          </span>
          <div className="wb-preset-chips">
            {favorites.slice(0, 8).map((fav) => (
              <button
                key={fav.id}
                type="button"
                className="wb-preset-chip"
                onClick={() => {
                  setReactionName(fav.name);
                  setPresetConditions(fav.conditions);
                }}
              >
                {fav.name}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="wb-form-grid">
        <label>
          <span>步骤名称</span>
          <input value={reactionName} onChange={(e) => setReactionName(e.target.value)} />
        </label>
        <label className="wb-checkbox-row">
          <input
            type="checkbox"
            checked={leaveBroken}
            onChange={(e) => setLeaveBroken(e.target.checked)}
          />
          <span>暂不填中间体，留空生成红色虚线「待桥接断链」</span>
        </label>

        {!leaveBroken && (
          <>
            <label>
              <span>新分子名称</span>
              <input
                value={intermediateName}
                onChange={(e) => setIntermediateName(e.target.value)}
              />
            </label>
            <label>
              <span>新分子 SMILES</span>
              <input
                value={intermediateSmiles}
                placeholder="例如 c1ccc(O)cc1"
                onChange={(e) => {
                  setIntermediateSmiles(e.target.value);
                  setError('');
                }}
              />
            </label>
            {intermediateSmiles.trim() && (
              <div className="wb-mol-preview-box small">
                <MoleculeView smiles={intermediateSmiles} width={220} height={96} />
              </div>
            )}
          </>
        )}
      </div>

      {error && <p className="wb-field-err" role="alert">{error}</p>}

      <div className="sim-actions wb-modal-footer">
        <button type="button" className="sim-btn" onClick={onClose}>
          取消
        </button>
        <button type="button" className="sim-btn primary" onClick={submit}>
          确认插入
        </button>
      </div>
    </Modal>
  );
}

export function ReactionConditionModal({
  reaction,
  favorites = [],
  onSave,
  onClose,
}: {
  reaction: ReactionNode;
  favorites?: FavoriteReaction[];
  onSave: (name: string, conditions: Partial<ReactionCondition>) => void;
  onClose: () => void;
}) {
  const c = reaction.conditions;
  const [name, setName] = useState(reaction.name);
  const [catalyst, setCatalyst] = useState(c.catalyst);
  const [ligand, setLigand] = useState(c.ligand);
  const [solvent, setSolvent] = useState(c.solvent);
  const [reagents, setReagents] = useState(c.reagents);
  const [temp, setTemp] = useState(c.temperatureC !== null ? String(c.temperatureC) : '');
  const [conc, setConc] = useState(c.concentrationM !== null ? String(c.concentrationM) : '');
  const [purification, setPurification] = useState(c.purification);
  const [pg, setPg] = useState<'auto' | 'yes' | 'no'>(
    c.isProtectingGroup === true ? 'yes' : c.isProtectingGroup === false ? 'no' : 'auto',
  );
  const [notes, setNotes] = useState(c.notes);

  function submit() {
    const temperatureC = temp.trim() === '' ? null : Number(temp);
    const concentrationM = conc.trim() === '' ? null : Number(conc);
    onSave(name.trim() || reaction.name, {
      catalyst: catalyst.trim(),
      ligand: ligand.trim(),
      solvent: solvent.trim(),
      reagents: reagents.trim(),
      temperatureC: Number.isFinite(temperatureC) ? temperatureC : null,
      concentrationM: Number.isFinite(concentrationM) && (concentrationM ?? 0) > 0 ? concentrationM : null,
      purification: purification.trim(),
      isProtectingGroup: pg === 'yes' ? true : pg === 'no' ? false : null,
      notes: notes.trim(),
    });
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={`编辑反应条件 · ${reaction.name}`}
      className="scenario-dialog wb-modal-wide"
      description="修改条件会自动写入反应级版本记录，并即时触发放大压力滑块与 RDKit 官能团冲突预检。"
    >
      {favorites.length > 0 && (
        <div className="wb-fav-picker">
          <span>
            <Star size={12} /> 一键套用收藏反应条件：
          </span>
          <div className="wb-preset-chips">
            {favorites.slice(0, 8).map((fav) => (
              <button
                key={fav.id}
                type="button"
                className="wb-preset-chip"
                onClick={() => {
                  setCatalyst(fav.conditions.catalyst);
                  setLigand(fav.conditions.ligand);
                  setSolvent(fav.conditions.solvent);
                  setReagents(fav.conditions.reagents);
                  setTemp(
                    fav.conditions.temperatureC !== null ? String(fav.conditions.temperatureC) : '',
                  );
                  setConc(
                    fav.conditions.concentrationM !== null ? String(fav.conditions.concentrationM) : '',
                  );
                  setPurification(fav.conditions.purification);
                  if (fav.conditions.notes) setNotes(fav.conditions.notes);
                }}
              >
                {fav.name}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="wb-form-cols">
        <label>
          <span>反应名称</span>
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          <span>催化剂</span>
          <input value={catalyst} placeholder="如 Pd(OAc)2 / NiCl2 / H2SO4" onChange={(e) => setCatalyst(e.target.value)} />
        </label>
        <label>
          <span>配体</span>
          <input value={ligand} placeholder="如 XPhos / PPh3 / BINAP" onChange={(e) => setLigand(e.target.value)} />
        </label>
        <label>
          <span>溶剂</span>
          <input value={solvent} placeholder="如 EtOH / THF / DMSO / DCM" onChange={(e) => setSolvent(e.target.value)} />
        </label>
        <label>
          <span>试剂 / 碱 / 添加剂</span>
          <input value={reagents} placeholder="如 K2CO3 / Et3N / MgBr" onChange={(e) => setReagents(e.target.value)} />
        </label>
        <label>
          <span>反应温度 (℃)</span>
          <input type="number" step="1" value={temp} placeholder="如 -78 / 25 / 80" onChange={(e) => setTemp(e.target.value)} />
        </label>
        <label>
          <span>底物浓度 (M)</span>
          <input type="number" step="0.01" min="0.001" value={conc} placeholder="如 0.5 / 0.03" onChange={(e) => setConc(e.target.value)} />
        </label>
        <div className="wb-select-wrap">
          <SelectField
            label="是否保护/脱保护步"
            value={pg}
            onChange={(val) => setPg(val as 'auto' | 'yes' | 'no')}
            options={[
              { value: 'auto', label: '自动识别（SMARTS / 关键词）' },
              { value: 'yes', label: '是（计入保护基占比）' },
              { value: 'no', label: '否（手动排除）' },
            ]}
          />
        </div>
      </div>

      <div className="wb-form-grid">
        <label>
          <span>纯化方式</span>
          <input
            value={purification}
            placeholder="如 重结晶 / 柱层析 / 减压蒸馏"
            onChange={(e) => setPurification(e.target.value)}
          />
        </label>
        <div className="wb-preset-chips">
          {PURIFICATION_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              className="wb-preset-chip"
              onClick={() => setPurification(preset)}
            >
              {preset}
            </button>
          ))}
        </div>
        <label>
          <span>工艺备注</span>
          <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
      </div>

      {reaction.conditionHistory.length > 0 && (
        <details className="wb-cond-history">
          <summary>
            <History size={13} />
            条件修改记录（{reaction.conditionHistory.length} 次）
          </summary>
          <ul>
            {[...reaction.conditionHistory].reverse().map((rev, idx) => (
              <li key={idx}>
                <small>{new Date(rev.at).toLocaleTimeString('zh-CN', { hour12: false })}</small>
                <span>{rev.summary}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      <div className="sim-actions wb-modal-footer">
        <button type="button" className="sim-btn" onClick={onClose}>
          取消
        </button>
        <button type="button" className="sim-btn primary" onClick={submit}>
          保存反应条件
        </button>
      </div>
    </Modal>
  );
}

export function BrokenLinkModal({
  link,
  graph,
  blacklist,
  onStitchBridge,
  onGraftFallback,
  onConvertManual,
  onClose,
}: {
  link: BrokenLink;
  graph: WorkbenchGraph;
  blacklist: BlacklistItem[];
  onStitchBridge: (steps: BridgeStepProposal[]) => void;
  onGraftFallback: (candidate: BridgeFallbackPrecursor) => void;
  onConvertManual: (input: { name: string; estimatedSteps: number; notes: string }) => void;
  onClose: () => void;
}) {
  const [maxDepth, setMaxDepth] = useState<1 | 2 | 3>(2);
  const [searching, setSearching] = useState(false);
  const [bridgeRes, setBridgeRes] = useState<BridgeResult | null>(null);
  const [bridgeErr, setBridgeErr] = useState('');

  const [name, setName] = useState('人工经验步');
  const [steps, setSteps] = useState(1);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');

  const downstream = graph.molecules[link.downstreamId];
  const upstreams = link.upstreamIds
    .map((id) => graph.molecules[id])
    .filter((m): m is MoleculeNode => Boolean(m));

  async function runBridge() {
    if (!downstream) return;
    setBridgeErr('');
    setSearching(true);
    try {
      const res = await requestLocalBridge({
        downstream: downstream.smiles,
        upstreams: upstreams.map((m) => m.smiles),
        exclude: blacklist.map((b) => b.smiles),
        maxDepth,
      });
      setBridgeRes(res);
    } catch (e) {
      setBridgeErr(e instanceof Error ? e.message : 'AI 局部桥接失败。');
    } finally {
      setSearching(false);
    }
  }

  function submitManual() {
    if (!notes.trim()) {
      setError('请填写简短的化学转化思路或文献依据备注。');
      return;
    }
    onConvertManual({ name: name.trim() || '人工经验步', estimatedSteps: steps, notes: notes.trim() });
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="处理化学断链 · AI 局部桥接 / 人工经验步"
      className="scenario-dialog wb-modal-wide"
      description={link.reason}
    >
      <section className="wb-bridge-section">
        <div className="wb-bridge-head">
          <div>
            <strong>
              <Sparkles size={15} /> AI 局部定向桥接（F3.1）
            </strong>
            <p>
              下游目标：{downstream?.name ?? '未知'} · 上游前体：
              {upstreams.length ? upstreams.map((m) => m.name).join('、') : '无（自动搜寻可购原料）'}
              {blacklist.length > 0 ? ` · 自动规避 ${blacklist.length} 项黑名单` : ''}
            </p>
          </div>
          <div className="wb-bridge-controls">
            <div className="wb-depth-select">
              <SelectField
                ariaLabel="最大桥接步数"
                value={String(maxDepth)}
                onChange={(val) => setMaxDepth(Number(val) as 1 | 2 | 3)}
                options={[
                  { value: '1', label: '最多 1 步' },
                  { value: '2', label: '最多 2 步' },
                  { value: '3', label: '最多 3 步' },
                ]}
              />
            </div>
            <button
              type="button"
              className="sim-btn primary"
              disabled={searching || !downstream}
              onClick={runBridge}
            >
              {searching ? <LoaderCircle size={14} className="spin" /> : <Sparkles size={14} />}
              {searching ? '定向搜索中…' : '搜索桥接路线'}
            </button>
          </div>
        </div>

        {bridgeErr && (
          <p className="wb-field-err" role="alert">
            {bridgeErr}
          </p>
        )}

        {bridgeRes && bridgeRes.mode === 'exact' && (
          <div className="wb-bridge-results">
            <small className="wb-bridge-meta">
              命中 {bridgeRes.paths.length} 条精准桥接方案（耗时 {bridgeRes.elapsedMs}ms）
            </small>
            {bridgeRes.paths.map((path, idx) => (
              <div key={path.id} className="wb-bridge-card">
                <div>
                  <strong>
                    方案 {idx + 1} · {path.steps.length} 步（模型支持分 {path.score}）
                  </strong>
                  <p>
                    {path.steps
                      .map((s) => `${s.inputs.join(' + ')} → ${s.output}`)
                      .join('  ⇒  ')}
                  </p>
                </div>
                <button
                  type="button"
                  className="sim-btn primary"
                  onClick={() => onStitchBridge(path.steps)}
                >
                  一键缝合
                  <ArrowRight size={13} />
                </button>
              </div>
            ))}
          </div>
        )}

        {bridgeRes && bridgeRes.mode === 'fallback' && (
          <div className="wb-bridge-results">
            <p className="wb-bridge-fallback-note">
              精准桥接无解（耗时 {bridgeRes.elapsedMs}ms），已自动降级返回从下游逆推 1–2 步、与上游结构 Morgan Tanimoto 相似度最高的 Top {bridgeRes.fallbackPrecursors.length} 过渡前体供人工微调：
            </p>
            <div className="wb-fallback-grid">
              {bridgeRes.fallbackPrecursors.map((cand) => (
                <div key={cand.smiles} className="wb-fallback-card">
                  <div className="wb-fallback-head">
                    <strong>{cand.formula}</strong>
                    <span>Tanimoto {Math.round(cand.tanimoto * 100)}%</span>
                  </div>
                  <MoleculeView smiles={cand.smiles} width={150} height={72} />
                  <code title={cand.smiles}>{cand.smiles}</code>
                  <button
                    type="button"
                    className="sim-btn"
                    onClick={() => onGraftFallback(cand)}
                  >
                    接入过渡前体（{cand.stepsFromDownstream.length} 步）
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {bridgeRes && bridgeRes.mode === 'empty' && (
          <p className="wb-muted">
            在当前模板与黑名单约束下未找到匹配桥接或过渡前体，建议直接使用下方人工经验步闭合。
          </p>
        )}
      </section>

      <div className="wb-form-grid wb-manual-divider">
        <label>
          <span>
            <Wrench size={13} /> 或转为人工经验步（蓝虚线兜底，跳过校验并计入账本）
          </span>
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          <span>估算步数（计入总步数与 LLS）</span>
          <input
            type="number"
            min={1}
            max={12}
            value={steps}
            onChange={(e) => setSteps(Math.max(1, Math.min(12, Number(e.target.value) || 1)))}
          />
        </label>
        <label>
          <span>化学家经验备注（必填）</span>
          <textarea
            rows={2}
            value={notes}
            placeholder="例如：参照文献两步一锅法氧化缩合，跳过中间体分离"
            onChange={(e) => {
              setNotes(e.target.value);
              setError('');
            }}
          />
        </label>
      </div>

      {error && <p className="wb-field-err" role="alert">{error}</p>}

      <div className="sim-actions wb-modal-footer">
        <button type="button" className="sim-btn" onClick={onClose}>
          暂不处理
        </button>
        <button type="button" className="sim-btn primary" onClick={submitManual}>
          转为蓝虚线人工经验步
        </button>
      </div>
    </Modal>
  );
}
