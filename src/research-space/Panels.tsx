import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Atom,
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Cpu,
  FlaskConical,
  Search,
} from 'lucide-react';
import { Molecule } from 'openchemlib';
import { Modal } from '../components/ui/Modal';
import { MoleculeView } from '../components/MoleculeView';
import '../components/molecule-forms.css';
import { bundledLocation } from '../assistant/providers';
import { EXAMPLES } from '../data/examples';
import type { View } from '../components/StudioHeader';
import type { MoleculeInput } from '../types';
import { validateInput, moleculeIdentity } from '../lib/chemistry';
import { intranetRouteEnabled } from '../services/network';
import type { EvidenceBundle, StepEvidence } from '../evidence/types';
import { EvidenceDialog } from '../evidence/Desk';
import type { SpaceLevel } from '../assistant/bridge';
import { useContinuity } from '../assistant/continuity';
import { parameterInputs } from '../assistant/form-parameters';
import { pendingDeviceEdit } from './device-fields';
import type { ResearchSpace, SpaceNode } from './data';
import { cursorFor, type Cursor, type SpaceContext } from './navigation';
import { WorkflowParameters } from '../components/WorkflowParameters';
import { useWorkflow } from '../workflow/store';
import { validateWorkflow } from '../workflow/validation';
import { parameterId } from '../workflow/parameter-schema';
import { REVIEW_OPERATION_CODE } from '../workflow/adapter';
import { OPERATIONS } from '../workflow/catalog';

const titles = {
  design: '送往分子设计',
  projects: '研究目录',
  routes: '路线与反应',
  target: '选择研究目标',
  parameters: '操作参数',
  link: '关联实验',
  evidence: '研究证据',
  help: '探索科研空间',
};
export type Panel = keyof typeof titles;
interface Actions {
  move: (to: Cursor, mode?: 'go' | 'back' | 'select') => void;
  project: (n: SpaceNode, enter?: boolean) => void;
  selectRoute: (n: SpaceNode) => void;
  selectReaction: (n: SpaceNode, level?: SpaceLevel) => void;
  selectOp: (id: string, level?: SpaceLevel) => void;
  levelTo: (level: SpaceLevel) => void;
  catalogView: (id?: string) => void;
  create: (kind: 'empty' | 'device' | 'review' | 'library') => void;
  infer: (input: MoleculeInput, source: 'demo' | 'local' | 'remote') => void;
  observe: (input: MoleculeInput) => void;
  adopt: () => void;
  mission: () => void;
  evidence: () => void;
  saveEvidence: () => void;
  editDraft: () => void;
  show: (p?: Panel) => void;
  notice: (s: string) => void;
  explore: () => void;
  routes: () => void;
  navigate: (v: View) => void;
  design: (smiles: string) => void;
}
type Props = {
  fieldPath?: string;
  currentSmiles?: string;
  panel?: Panel;
  cursor: Cursor;
  s: SpaceContext;
  graph: ResearchSpace;
  actions: Actions;
  bundle?: EvidenceBundle;
  step?: StepEvidence;
  busy: boolean;
  loading: boolean;
};
const pad = (n: number) => String(n).padStart(2, '0');

function readTarget(value: string) {
  if (!value.trim()) throw Error('请输入分子 SMILES 或选择一个示例。');
  if (value.includes('>')) throw Error('请只填目标分子。完整反应式可在分子设计中输入。');
  const input = validateInput({ mode: 'molecule', smiles: value });
  const molecule = Molecule.fromSmiles(input.smiles);
  const identity = molecule.getIDCode();
  const example = EXAMPLES.find((item) => moleculeIdentity(item.smiles) === identity);
  input.name = example?.name;
  return { input, example, molecule };
}

function targetPreview(value: string) {
  const length = value.trim().length;
  if (!length) return { hint: '输入分子 SMILES 或选择下方示例。' };
  // Avoid expensive depictions while pasting long records. Submit still validates the full input.
  if (length > 4096 && length <= 50000) return { hint: '长结构将在打开或推理时校验。' };
  try {
    const { input, example, molecule } = readTarget(value);
    return {
      input,
      example,
      formula: example?.formula ?? molecule.getMolecularFormula().formula,
      atoms: molecule.getAllAtoms(),
      bonds: molecule.getAllBonds(),
    };
  } catch (e) {
    return { issue: e instanceof Error ? e.message : '请输入有效的单分子 SMILES。' };
  }
}

function Target({ s, actions: a, loading, currentSmiles }: Props) {
  const [value, set] = useState(currentSmiles ?? s.target?.smiles ?? '');
  const [error, fail] = useState('');
  const deferred = useDeferredValue(value);
  const preview = useMemo(() => targetPreview(deferred), [deferred]);
  const updating = value !== deferred;
  const invalid = !updating && (!!preview.issue || (!preview.input && !!error));
  const intranet = intranetRouteEnabled();
  const [source, choose] = useState<'demo' | 'local' | 'remote'>(intranet ? 'remote' : 'local');
  function submit(infer: boolean) {
    try {
      const { input, example } = readTarget(value);
      if (infer && source === 'demo' && !example)
        throw Error('此结构没有演示路线，请选择' + bundledLocation() + '或已配置的内网模型。');
      if (infer) a.infer(input, source);
      else a.observe(input);
    } catch (e) {
      fail(e instanceof Error ? e.message : '请输入有效的单分子 SMILES。');
    }
  }
  return (
    <div className="rs-target-form">
      <p>查看结构不会启动推理。开始推理会生成独立批次，保留原有绘图和草稿。</p>
      <div className="rs-target-input">
        <div className="structure-input-meta">
          <label htmlFor="rs-target-smiles">分子 SMILES</label>
          <span>{value.length.toLocaleString('zh-CN')} 字符</span>
        </div>
        <textarea
          id="rs-target-smiles"
          aria-label="空间目标 SMILES"
          aria-invalid={invalid}
          aria-describedby="rs-target-preview"
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="none"
          autoComplete="off"
          placeholder="例如 CC(=O)Oc1ccccc1C(=O)O"
          value={value}
          onChange={(e) => {
            set(e.target.value);
            fail('');
          }}
          rows={2}
        />
      </div>
      <div
        id="rs-target-preview"
        className="structure-plate rs-target-preview"
        aria-busy={updating}
        data-invalid={invalid}
      >
        {!updating && preview.input ? (
          <>
            <div aria-hidden="true">
              <MoleculeView smiles={preview.input.smiles} width={142} height={94} />
            </div>
            <div>
              <strong>{preview.input.name ?? '自定义目标'}</strong>
              <span>{preview.formula}</span>
              <small>
                {preview.atoms} 个原子 · {preview.bonds} 个键
              </small>
            </div>
          </>
        ) : (
          <>
            <div>{invalid ? <CircleAlert aria-hidden="true" /> : <Atom aria-hidden="true" />}</div>
            <p role={invalid && error ? 'alert' : undefined}>
              {updating ? '正在读取结构…' : error || preview.issue || preview.hint}
            </p>
          </>
        )}
      </div>
      <div className="rs-examples" role="group" aria-label="示例分子">
        {EXAMPLES.map((e) => (
          <button
            key={e.id}
            type="button"
            aria-pressed={!updating && preview.example?.id === e.id}
            onClick={() => {
              set(e.smiles);
              fail('');
            }}
          >
            {e.name}
          </button>
        ))}
      </div>
      <div className="rs-target-service">
        <label htmlFor="rs-target-source">路线服务</label>
        <div>
          <Cpu aria-hidden="true" />
          <select
            id="rs-target-source"
            value={source}
            aria-describedby="rs-service-hint"
            onChange={(e) => {
              choose(e.target.value as typeof source);
              fail('');
            }}
          >
            {intranet && <option value="remote">内网路线服务</option>}
            <option value="local">{bundledLocation()}逆合成模型</option>
            <option value="demo">内置演示</option>
          </select>
          <ChevronDown aria-hidden="true" />
        </div>
        <p id="rs-service-hint">
          {source === 'remote'
            ? '目标结构和设置将通过已配置的内网服务处理。'
            : source === 'demo'
              ? '仅提供内置示例路线，不调用模型。'
              : '使用工作台内置模型计算。候选路线需要独立核实。'}
        </p>
      </div>
      {error && preview.input && (
        <p role="alert">
          <CircleAlert aria-hidden="true" />
          {error}
        </p>
      )}
      <div className="rs-dialog-actions">
        <button type="button" onClick={() => submit(false)}>
          <Atom aria-hidden="true" />
          查看结构
        </button>
        <button type="button" className="primary" disabled={loading} onClick={() => submit(true)}>
          开始推理 <ArrowRight />
        </button>
      </div>
    </div>
  );
}
function Parameters({ s, actions: a, fieldPath, busy, loading }: Props) {
  const op = s.op,
    doc = s.doc;
  const handoff = useContinuity((state) => state.handoff);
  const staged = pendingDeviceEdit(handoff, doc, op);
  const [values, set] = useState(() => structuredClone(staged?.parameters ?? op?.data.parameters ?? {}));
  const [reaction, link] = useState(() => (staged ? staged.reactionId : op?.data.reactionId) ?? '');
  const [error, fail] = useState('');
  const baseline = useState(doc)[0];
  useEffect(() => {
    if (!op || !fieldPath) return;
    const frame = requestAnimationFrame(() => {
      const field = document.getElementById(parameterId(op.id, fieldPath));
      const control = field?.querySelector<HTMLElement>('input,button,textarea') ?? field;
      control?.focus({ preventScroll: true });
      control?.scrollIntoView({ block: 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  }, [op?.id, fieldPath]);
  if (!op) return <p>请先选择操作。</p>;
  const schema = s.fromLibrary
    ? (OPERATIONS.find((o) => o.code === op.data.operationCode)?.fields ?? [])
    : op.data.fields;
  const review = op.data.operationCode === REVIEW_OPERATION_CODE;
  const active = doc === useWorkflow.getState().document;
  const conflict = active && handoff && !staged && handoff.document.id === doc?.id;
  const other =
    conflict && handoff.nodeId !== op.id ? s.operations.find((n) => n.id === handoff.nodeId) : undefined;
  function update(nextValues: Record<string, unknown>, nextReaction: string) {
    if (!op || !baseline || baseline !== useWorkflow.getState().document) {
      fail('草稿已变化，请重新打开参数后核对。');
      return;
    }
    set(nextValues);
    link(nextReaction);
    fail('');
    const memory = useContinuity.getState();
    if (
      JSON.stringify(nextValues) === JSON.stringify(op.data.parameters) &&
      nextReaction === (op.data.reactionId ?? '')
    ) {
      if (staged) memory.discard();
    } else memory.stash(baseline, op.id, nextValues, nextReaction || undefined);
  }
  function continueInEditor() {
    if (!op || !baseline || baseline !== useWorkflow.getState().document) {
      fail('草稿已变化，请重新打开参数后核对。');
      return;
    }
    if (staged) useContinuity.getState().carry(baseline, op.id, values, reaction || undefined);
    a.editDraft();
  }
  function save() {
    const store = useWorkflow.getState();
    if (!op || !baseline || store.document !== baseline) {
      fail('草稿已更新。请重新打开参数后核对。');
      return;
    }
    const candidate = { ...op, data: { ...op.data, parameters: values } };
    const prior = new Map(parameterInputs(op).map((f) => [f.id, f]));
    const changed = new Set(
      parameterInputs(candidate)
        .filter((f) => f.value !== prior.get(f.id)?.value || f.unit !== prior.get(f.id)?.unit)
        .map((f) => f.id),
    );
    const issue = validateWorkflow({
      ...baseline,
      nodes: baseline.nodes.map((n) => (n.id === op.id ? candidate : n)),
    }).find(
      (i) =>
        i.nodeId === op.id &&
        i.field &&
        i.severity === 'error' &&
        (changed.has(i.field) || i.code === 'review-evidence'),
    );
    if (issue) {
      fail(issue.message);
      return;
    }
    store.select(op.id);
    const failure = store.submitReviewed(store, {
      kind: 'parameters',
      nodeId: op.id,
      parameters: values,
      ...(!review && baseline.route ? { link: { reactionId: reaction || undefined } } : {}),
    });
    if (failure) {
      fail(failure);
      return;
    }
    if (staged) useContinuity.getState().discard();
    a.show();
    a.notice('已更新本地草稿，可在实验编排中撤销。');
  }
  return (
    <>
      <h3>{op.data.operationName}</h3>
      <p>
        {op.data.operationCode} · {s.fromLibrary ? '设备预览' : doc?.name}
      </p>
      {other ? (
        <>
          <p>「{other.data.operationName}」有暂存的修改，请先保存或放弃该操作的修改。</p>
          <button className="primary" onClick={() => a.selectOp(other.id, 'equipment')}>
            返回暂存操作
          </button>
        </>
      ) : conflict ? (
        <>
          <p role="alert">暂存操作已变化，请在实验编排中核对最新草稿。</p>
          <button className="primary" onClick={a.editDraft}>
            完整编辑器
          </button>
        </>
      ) : !active || s.fromLibrary || op.data.kind === 'platform' ? (
        <>
          <p>
            {s.fromLibrary
              ? '以下只列出可配置字段。选择新建实验后再填写。'
              : '当前为只读预览，请打开对应实验草稿进行编辑。'}
          </p>
          <div className="rs-rows">
            {schema.map((f) => (
              <div key={f.key}>
                <strong>{f.name || f.key}</strong>
                <small>{f.meta_data?.unit || f.category}</small>
              </div>
            ))}
          </div>
          <button className="primary" onClick={() => (s.fromLibrary ? a.create('device') : a.editDraft())}>
            {s.fromLibrary ? '用此设备新建实验' : '打开实验草稿'}
          </button>
        </>
      ) : (
        <>
          {doc?.route && !review && (
            <label>
              关联反应
              <select value={reaction} onChange={(e) => update(values, e.target.value)}>
                <option value="">暂不关联</option>
                {doc.route.reactions.map((r, i) => (
                  <option key={r.id} value={r.id}>
                    {i + 1} · {r.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="rs-fields">
            <WorkflowParameters
              nodeId={op.id}
              fields={schema}
              values={values}
              issues={new Map()}
              onPoint={(id, path) => {
                if (doc) useContinuity.getState().point(doc.id, id, path);
              }}
              onChange={(key, v) => update({ ...values, [key]: v }, reaction)}
            />
          </div>
          {error && <p role="alert">{error}</p>}
          {staged && (
            <div className="rs-unsaved" role="status">
              <span>暂存中 · 关闭后保留，尚未写入草稿</span>
              <button
                onClick={() => {
                  useContinuity.getState().discard();
                  set(structuredClone(op.data.parameters));
                  link(op.data.reactionId ?? '');
                  fail('');
                }}
              >
                放弃修改
              </button>
            </div>
          )}
          <div className="rs-dialog-actions">
            <button onClick={continueInEditor} disabled={busy || loading}>
              完整编辑器
            </button>
            <button className="primary" onClick={save}>
              保存到草稿
            </button>
          </div>
        </>
      )}
    </>
  );
}
function Directory({ s, graph, actions: a, cursor }: Props) {
  const [query, filter] = useState('');
  const match = (...text: string[]) => text.join(' ').toLowerCase().includes(query.trim().toLowerCase());
  const listings = graph.nodes.filter(
    (n) =>
      (n.kind === 'target' || n.kind === 'experiment') &&
      match(n.label, n.detail, n.document?.accs?.code ?? ''),
  );
  return (
    <>
      <label className="rs-search">
        <Search />
        <input
          placeholder="搜索分子、实验名称或编号"
          aria-label="搜索科研空间"
          value={query}
          onChange={(e) => filter(e.target.value)}
        />
      </label>
      {cursor.level === 'lab' && !!s.operations.length && (
        <>
          <h3>{s.fromLibrary ? '设备库' : '本实验操作'}</h3>
          <div className="rs-rows">
            {s.operations.map(
              (n, i) =>
                match(n.data.operationName, n.data.operationCode, String(i + 1)) && (
                  <button key={n.id} aria-pressed={n.id === s.op?.id} onClick={() => a.selectOp(n.id)}>
                    <b>{pad(i + 1)}</b>
                    <span>
                      {n.data.operationName}
                      <small>{n.data.operationCode}</small>
                    </span>
                    <ChevronRight />
                  </button>
                ),
            )}
          </div>
        </>
      )}
      <h3>研究对象 · {listings.length}</h3>
      <div className="rs-rows">
        {listings.map((n) => (
          <button key={n.id} aria-pressed={s.project?.id === n.id} onClick={() => a.project(n, true)}>
            {n.kind === 'target' ? <Atom /> : <FlaskConical />}
            <span>
              {n.label}
              <small>{n.detail}</small>
            </span>
            <ChevronRight />
          </button>
        ))}
      </div>
      {s.batches.length > 0 && (
        <>
          <h3>当前目标的推理批次</h3>
          <div className="rs-rows">
            {s.batches.map((n) => (
              <button
                key={n.id}
                aria-pressed={s.batch?.id === n.id}
                onClick={() => a.move(cursorFor(n, n.result?.routes.length ? 'routes' : 'molecule'))}
              >
                <span>
                  {n.label}
                  <small>
                    {n.detail} · {n.batch?.startedAt.slice(0, 10)}
                  </small>
                </span>
                <ChevronRight />
              </button>
            ))}
          </div>
        </>
      )}
      <div className="rs-dialog-actions">
        <button onClick={() => a.show('target')}>新目标</button>
        <button onClick={() => a.catalogView('ACT-REP-TASK')}>仪器图鉴</button>
        <button onClick={() => a.create('library')}>企业实验库</button>
      </div>
    </>
  );
}
function Routes({ s, actions: a, loading }: Props) {
  return (
    <>
      <h3>
        {s.target?.label} · {s.routes.length} 条路线
      </h3>
      <p>{s.batch?.detail ?? '来源快照'} · 选择候选仅切换预览。</p>
      {s.result?.notice && <p>{s.result.notice}</p>}
      <div className="rs-rows">
        {s.routes.map((n, i) => (
          <button key={n.id} aria-pressed={n.id === s.route?.id} onClick={() => a.selectRoute(n)}>
            <b>{pad(i + 1)}</b>
            <span>
              {n.label}
              <small>
                {n.detail}
                {n.route ? ' · 评分 ' + n.route.score : ''}
              </small>
            </span>
            {n.adopted ? <Check /> : <ChevronRight />}
          </button>
        ))}
      </div>
      <h3>反应步骤</h3>
      <div className="rs-rows">
        {s.reactions.map((r, i) => (
          <button key={r.id} onClick={() => a.selectReaction(r)}>
            <b>{pad(i + 1)}</b>
            <span>
              {r.label}
              <small>{r.detail}</small>
            </span>
            <ChevronRight />
          </button>
        ))}
      </div>
      <div className="rs-dialog-actions">
        {s.batch && <button onClick={a.explore}>研究推演</button>}
        {!s.route?.adopted && s.route?.route && (
          <button disabled={loading} onClick={a.adopt}>
            采用当前路线
          </button>
        )}
        <button className="primary" onClick={() => a.show('link')}>
          关联实验
        </button>
      </div>
    </>
  );
}
function Associated({ s, actions: a, bundle, busy, loading }: Props) {
  return (
    <>
      <h3>{s.route?.label ?? s.doc?.name ?? '实验编排'}</h3>
      {s.reaction &&
        !!s.doc &&
        !s.operations.some((op) => s.operationsById.get(op.id)?.reactionKey === s.reaction?.id) && (
          <p role="alert">这一步尚未映射到具体操作，可打开整份草稿进行关联。</p>
        )}
      <p>
        {s.drafts.length
          ? '选择已核对来源的草稿，或为本路线创建新草稿。'
          : '暂无对应草稿。路线和实验之间的关系需明确建立。'}
      </p>
      <div className="rs-rows">
        {s.drafts.map((n) => (
          <button key={n.id} onClick={() => a.move(cursorFor(n, 'lab'))}>
            <FlaskConical />
            <span>
              {n.label}
              <small>{n.detail}</small>
            </span>
            <ChevronRight />
          </button>
        ))}
      </div>
      {s.route?.route && !s.route.adopted ? (
        <button disabled={loading} className="primary" onClick={a.adopt}>
          采用这条路线
        </button>
      ) : (
        <div className="rs-dialog-actions">
          {s.result?.source === 'api' && (
            <button disabled={busy || loading} onClick={() => a.create('review')}>
              {bundle ? '保存评审与证据' : '创建路线评审'}
            </button>
          )}
          {s.route?.route && (
            <button disabled={loading} onClick={() => a.create('library')}>
              从企业实验关联
            </button>
          )}
          {!s.route?.snapshot && (
            <button disabled={loading} className="primary" onClick={() => a.create('empty')}>
              新建实验草稿
            </button>
          )}
          {s.doc && <button onClick={a.editDraft}>进入实验编排</button>}
        </div>
      )}
      <p>评审用于核对反应关系。实验操作和参数不会自动分配到设备。</p>
    </>
  );
}
function Evidence({ s, actions: a, bundle, step, busy }: Props) {
  const enabled = !!s.reaction && !!s.route?.route && s.result?.source === 'api';
  return (
    <>
      <h3>{s.reaction?.label ?? s.op?.data.operationName ?? '尚未选择反应'}</h3>
      <p>
        {!s.reaction
          ? '操作未关联可复核的反应。'
          : s.result?.source === 'demo'
            ? '内置演示没有实验依据。'
            : step
              ? '依据与反应编号已核对。'
              : '当前反应尚无证据快照。'}
      </p>
      {enabled && (
        <button className="primary" disabled={busy} onClick={a.evidence}>
          {busy ? '检索中…' : step ? '重新检索依据' : '检索本路线依据'}
        </button>
      )}
      {step && bundle && (
        <>
          <p>
            {step.model} · {step.retrievedAt.slice(0, 10)} ·{' '}
            {step.state === 'unavailable' ? '检索服务不可用' : '仅供复核'}
          </p>
          {s.doc &&
            s.doc === useWorkflow.getState().document &&
            s.op?.data.operationCode === REVIEW_OPERATION_CODE &&
            bundle !== s.evidenceSource &&
            bundle.steps.some((n) => n.state !== 'unavailable') && (
              <button onClick={a.saveEvidence}>保存依据到当前评审</button>
            )}
          <EvidenceDialog
            bundle={bundle}
            initial={bundle.steps.indexOf(step)}
            title={s.route?.label ?? '研究方案'}
            label="打开完整证据与演示"
          />
          <h3>论文 · {step.papers.length}</h3>
          {step.papers.map((p) => (
            <div className="rs-cite" key={p.doi}>
              <strong>{p.title}</strong>
              <small>
                {p.journal} · {p.year} · {p.provider}
              </small>
              <code>{p.doi}</code>
            </div>
          ))}
          <h3>专利 · {step.patents.length}</h3>
          <div className="rs-rows">
            {step.patents.map((p) => (
              <div key={p.id}>
                <strong>{p.id}</strong>
                <small>
                  {p.match === 'exact' ? '结构匹配' : '相似反应'} · {Math.round(p.similarity * 100)}%
                </small>
              </div>
            ))}
          </div>
        </>
      )}
      {s.doc && !s.fromLibrary && (
        <div className="rs-dialog-actions">
          <button onClick={() => a.show('parameters')}>操作与映射</button>
          <button onClick={a.editDraft}>打开实验</button>
        </div>
      )}
      {!!s.reactions.length && (
        <>
          <h3>查看其他反应</h3>
          <div className="rs-rows">
            {s.reactions.map((n, i) => (
              <button
                key={n.id}
                aria-pressed={n.reactionId === s.reaction?.reactionId}
                onClick={() => a.selectReaction(n, 'evidence')}
              >
                <b>{pad(i + 1)}</b>
                {n.label}
                <ChevronRight />
              </button>
            ))}
          </div>
        </>
      )}
    </>
  );
}
export function Panels(props: Props) {
  const { panel, actions: a } = props;
  if (!panel) return null;
  return (
    <Modal
      open
      onClose={() => a.show()}
      className={
        'rs-modal' +
        (panel === 'parameters' && props.cursor.level === 'equipment' && !props.s.fromLibrary
          ? ' rs-parameter-sheet'
          : '')
      }
      title={titles[panel]}
    >
      {panel === 'design' ? (
        <>
          <p>在分子设计中载入当前结构会替换编辑器输入。推理历史和实验草稿保持不变。</p>
          <code>{props.currentSmiles}</code>
          <div className="rs-dialog-actions">
            <button onClick={() => a.show()}>取消</button>
            <button
              className="primary"
              disabled={!props.currentSmiles || props.loading}
              onClick={() => props.currentSmiles && a.design(props.currentSmiles)}
            >
              确认载入画布
            </button>
          </div>
        </>
      ) : panel === 'target' ? (
        <Target {...props} />
      ) : panel === 'parameters' ? (
        <Parameters {...props} />
      ) : panel === 'projects' ? (
        <Directory {...props} />
      ) : panel === 'routes' ? (
        <Routes {...props} />
      ) : panel === 'link' ? (
        <Associated {...props} />
      ) : panel === 'evidence' ? (
        <Evidence {...props} />
      ) : (
        <>
          <p>
            把光标移到分子或设备上，滚轮放大到镜头变慢。停一下，等指示环填满后再放大一次进入。缩小到边界同样停一下，再缩小一次按原路返回。
          </p>
          <p>
            持续滚动不会跨层。移开光标、反向滚动或稍等片刻即可取消。在空白处放大不会进入对象。双指捏合和加减按钮只调节倍率。拖动旋转，按住
            Shift 拖动平移，双击或按 Enter 深入，Esc 返回。
          </p>
          <p>
            在分子层单击原子可查看编号，双击可放大该原子。几何包络根据当前球棍构象生成，仅示意外形，不表示电子密度。
          </p>
          <p>
            可在层级条直接跳转。分子采用计算构象，设备为可拆分的结构示意。可用的研究数据取决于当前目标、推理批次和实际关联。
          </p>
          <p>按空格聚焦助理输入框，按 Home 复位视角。可以问“哪些反应缺少依据？”或“定位第 2 个设备”。</p>
          <button className="primary" onClick={() => a.show()}>
            开始探索
          </button>
        </>
      )}
    </Modal>
  );
}
