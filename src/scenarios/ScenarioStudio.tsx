import { lazy, Suspense, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import {
  ArrowRight,
  Bookmark,
  ChevronDown,
  ChevronRight,
  Download,
  Eye,
  History,
  Layers3,
  LoaderCircle,
  Lock,
  Pin,
  Radar,
  RotateCcw,
  ScanLine,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Undo2,
  X,
} from 'lucide-react';
import { useWorkspace } from '../store/useWorkspace';
import { useWorkflow } from '../workflow/store';
import { Modal } from '../components/ui/Modal';
import {
  blankRules,
  condition,
  objectives,
  pin,
  relief,
  scopes,
  solve,
  type Atlas,
  type Candidate,
  type Mode,
  type Objective,
  type Rules,
  type Target,
} from './engine';
import { chooseTargets, examples, getTargets, prepareAtlas, sourceNames, type Session } from './sources';
import {
  createSnapshot,
  exportReport,
  listSnapshots,
  saveSnapshot,
  validateSession,
  type Snapshot,
} from './records';
import { DependencyMap } from './DependencyMap';
import { RecordsPanel, SavePanel, ScanPanel, TargetsPanel } from './Panels';
import './scenarios.css';
import { useAssistantPage } from '../assistant/bridge';
import { AskHere } from '../assistant/Trigger';

const RouteGraph = lazy(() => import('../components/RouteGraph'));
type Preview = (target: Target, routeId: string) => void;
interface StudioProps {
  session: MutableRefObject<Session | undefined>;
  onPreview: Preview;
}
const fresh = () => ({ ids: examples.map((t) => t.id) });
const count = (n: number) => n.toLocaleString('zh-CN');

export default function ScenarioStudio({ session, onPreview }: StudioProps) {
  const history = useWorkspace((s) => s.history);
  const library = useMemo(() => getTargets(history), [history]);
  const [source, setSource] = useState<Session>(() => session.current ?? fresh());
  const [loaded, setLoaded] = useState<{ source: Session; atlas: Atlas; rules: Rules }>();
  const [error, setError] = useState('');
  const [panel, setPanel] = useState<'targets' | 'records'>();
  const [records, setRecords] = useState(listSnapshots);
  const refresh = () => setRecords(listSnapshots());
  const [message, setMessage] = useState('');
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key.startsWith('synapse.scenarios.')) refresh();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(''), 4200);
    return () => clearTimeout(timer);
  }, [message]);
  useEffect(() => {
    const abort = new AbortController();
    setError('');
    (async () => {
      try {
        const atlas = await prepareAtlas(chooseTargets(library, source.ids), abort.signal);
        if (!atlas || abort.signal.aborted) return;
        const rules = validateSession(atlas, source);
        setLoaded({ source, atlas, rules });
        if ('fingerprint' in source) setMessage('已恢复推演条件与评审备注。');
      } catch (e) {
        if (!abort.signal.aborted) setError(e instanceof Error ? e.message : '未能识别结构。');
      }
    })();
    return () => abort.abort();
  }, [source, library]);

  function changeSource(next: Session) {
    setPanel(undefined);
    setLoaded(undefined);
    setSource(next);
  }
  const ready = loaded && loaded.source === source;
  return (
    <div className="scenario">
      <header className="sim-top">
        <div className="sim-title">
          <i>
            <Radar size={24} />
          </i>
          <div>
            <h1>研究推演</h1>
            <p>对已有候选做条件试算，不调用模型、不改动实验。</p>
          </div>
        </div>
        <div className="sim-tools">
          <button className="sim-btn" onClick={() => setPanel('targets')} aria-label="选择研究目标">
            <Layers3 size={16} />
            {ready
              ? sourceNames[loaded.atlas.groups[0].target.origin] + ' · ' + source.ids.length + ' 个目标'
              : '选择目标'}
            <ChevronDown size={14} />
          </button>
          <button
            className="sim-btn"
            onClick={() => {
              refresh();
              setPanel('records');
            }}
          >
            <History size={16} />
            推演记录{records.items.length > 0 && <b>{records.items.length}</b>}
          </button>
        </div>
      </header>
      {error ? (
        <div className="sim-empty" role="alert">
          <p>{error}</p>
          <button className="sim-btn" onClick={() => changeSource(fresh())}>
            打开内置演示
          </button>
        </div>
      ) : ready ? (
        <Desk
          key={JSON.stringify([source.ids, (source as Snapshot).id])}
          source={source}
          atlas={loaded.atlas}
          initial={loaded.rules}
          session={session}
          onPreview={onPreview}
          onSaved={() => {
            refresh();
            setMessage('已保存到本机，可在推演记录中恢复。');
          }}
        />
      ) : (
        <div className="sim-empty" role="status">
          <LoaderCircle size={23} className="spin" />
          正在按结构归并分子…
        </div>
      )}
      {panel === 'targets' && (
        <TargetsPanel
          library={library}
          initial={source.ids}
          onClose={() => setPanel(undefined)}
          onApply={(ids) => {
            if (!error && JSON.stringify(ids) === JSON.stringify(source.ids)) setPanel(undefined);
            else changeSource({ ids });
          }}
        />
      )}
      {panel === 'records' && (
        <RecordsPanel
          warning={records.warning}
          entries={records.items}
          library={library}
          refresh={refresh}
          onClose={() => setPanel(undefined)}
          onOpen={(r) => changeSource({ ...r })}
        />
      )}
      {message && (
        <div role="status" className="sim-toast">
          {message}
        </div>
      )}
    </div>
  );
}

function Desk({
  atlas,
  initial,
  source,
  session,
  onPreview,
  onSaved,
}: StudioProps & { atlas: Atlas; initial: Rules; source: Session; onSaved: () => void }) {
  const [rules, setRules] = useState(initial);
  const [previous, setPrevious] = useState<Rules[]>([]);
  const [focusKey, setFocus] = useState(source.focus ?? atlas.substances[0]?.key);
  const [targetKey, setTarget] = useState(source.target ?? atlas.groups[0].target.id);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(24);
  const [panel, setPanel] = useState<'save' | 'scan'>();
  const [record, setRecord] = useState({ title: source.title ?? '', note: source.note ?? '' });
  const [detail, setDetail] = useState<{ candidate: Candidate; target: Target }>();
  const drafts = useWorkflow((s) => s.drafts);
  const focus = atlas.substances.find((s) => s.key === focusKey) ?? atlas.substances[0];
  const mode = rules.conditions.find((c) => c.key === focus?.key)?.mode;
  const activeCount = rules.conditions.length + rules.pins.length + Number(rules.limit !== null);
  const base = useMemo(() => solve(atlas, blankRules()), [atlas]);
  const result = useMemo(
    () => (activeCount ? solve(atlas, rules) : { ...base, plan: base.choices?.[rules.objective] ?? null }),
    [atlas, rules, activeCount, base],
  );
  const current = result.groups.find((g) => g.target.id === targetKey) ?? result.groups[0];
  const recommendation = result.plan?.routes.find((c) => c.target === current.target.id);
  const suggestion = useMemo(() => relief(current, rules), [current, rules]);
  const marked = rules.pins.find((p) => p.target === current.target.id);
  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return atlas.substances.filter(
      (s) => !q || [s.name, s.smiles, ...s.aliases].some((text) => text.toLowerCase().includes(q)),
    );
  }, [atlas, query]);
  const draftLinks = useMemo(() => {
    const index = new Map<string, string[]>();
    for (const d of drafts) {
      const ref = d.document.route;
      if (!ref?.provenance) continue;
      const key = JSON.stringify(['batch:' + ref.provenance.batchId, ref.provenance.resultId, ref.routeId]);
      const names = index.get(key) ?? [];
      names.push(d.document.name || '未命名实验');
      index.set(key, names);
    }
    return index;
  }, [drafts]);
  const experiments = (t: Target, r: string) => draftLinks.get(JSON.stringify([t.id, t.resultId, r])) ?? [];
  const affected = result.groups.flatMap((g) =>
    g.verdicts.flatMap((v) => (v.conflicts.length ? experiments(g.target, v.candidate.route.id) : [])),
  );
  const reportRef = useRef<HTMLElement>(null);
  const mapRef = useRef<HTMLDivElement>(null);
  const reasonsRef = useRef<HTMLElement>(null);
  const state = useMemo(
    () => ({ ids: source.ids, rules, focus: focus?.key, target: current.target.id, ...record }),
    [source.ids, rules, focus, current.target.id, record],
  );
  useEffect(() => {
    session.current = state;
  }, [session, state]);
  function jump(el: HTMLElement | null) {
    if (!el || !matchMedia('(max-width:1040px)').matches) return;
    el.scrollIntoView({
      block: 'nearest',
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  }
  function update(next: Rules) {
    if (JSON.stringify(next) === JSON.stringify(rules)) return;
    setPrevious((stack) => [...stack.slice(-29), rules]);
    setRules(next);
  }
  useAssistantPage({view:'strategy',name:focus?.name??current.target.name,atlas,rules,result,focus:focus?.key,target:current.target.id,
    scan:()=>setPanel('scan'),
    apply:(next,key)=>{if(key)setFocus(key);update(next);const missing=solve(atlas,next).groups.find(g=>!g.passing.length);if(missing)setTarget(missing.target.id);},
  });
  function tryRule(key: string, next: Mode | null) {
    const after = condition(rules, key, next);
    const group = result.groups.find(
      (g) => g.passing.length && g.passing.every((c) => (next === 'buy' ? c.starting.has(key) : c.uses.has(key))),
    );
    if (next && group) setTarget(group.target.id);
    update(after);
  }
  function save(title: string, text: string) {
    try {
      saveSnapshot(createSnapshot(atlas, state, rules, base, result, title, text));
      setRecord({ title, note: text });
      setPanel(undefined);
      onSaved();
      return '';
    } catch {
      return '浏览器存储不足或不可用，请关闭后直接导出评审。';
    }
  }
  const blocked = result.groups.filter((g) => !g.passing.length);
  const objectivePreference = result.choices;
  const delta = result.plan && base.choices ? result.plan.steps - base.choices[rules.objective].steps : 0;

  return (
    <>
      <div className="sim-totals" aria-live="polite">
        <div>
          <span>目标覆盖</span>
          <strong className={blocked.length ? 'sim-bad' : 'sim-good'}>
            {result.covered}
            <small> / {atlas.groups.length}</small>
          </strong>
        </div>
        <div>
          <span>匹配路线</span>
          <strong>
            {result.remaining}
            <small> / {atlas.total}</small>
          </strong>
        </div>
        <div>
          <button
            className="sim-shortcut"
            aria-label="查看多目标组合"
            onClick={() => {
              reportRef.current?.focus({ preventScroll: true });
              reportRef.current?.scrollIntoView({
                block: 'start',
                behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
              });
            }}
          >
            完整组合
            <ChevronDown size={13} />
          </button>
          <strong key={result.combinations}>
            {count(result.combinations)}
            <small> 种</small>
          </strong>
        </div>
        <div>
          <span>组合总步数</span>
          <strong>
            {result.plan?.steps ?? '—'}
            {delta !== 0 && (
              <small title="与相同偏好、无限制的方案相比">
                {delta > 0 ? ' +' : ' '}
                {delta}
              </small>
            )}
          </strong>
        </div>
        <div className="sim-save">
          <AskHere label="问推演" question="解释当前推演"/>
          <button
            className="sim-btn"
            onClick={() =>
              exportReport(createSnapshot(atlas, state, rules, base, result, record.title, record.note))
            }
          >
            <Download size={15} />
            导出评审
          </button>
          <button className="sim-btn primary" onClick={() => setPanel('save')}>
            <Bookmark size={15} />
            保存推演
          </button>
        </div>
      </div>
      <div className="sim-deck">
        <aside className="sim-pane sim-molecules">
          <div className="sim-pane-head">
            <h2>前体分子</h2>
            <span>{atlas.substances.length} 种结构</span>
          </div>
          <button className="sim-scanner" onClick={() => setPanel('scan')} disabled={!atlas.substances.length}>
            <ScanLine size={18} />
            单点依赖扫描
            <ChevronRight size={15} />
          </button>
          <label className="sim-query">
            <Search size={15} />
            <input
              value={query}
              aria-label="查找前体"
              placeholder="名称或 SMILES"
              onChange={(e) => {
                setQuery(e.target.value);
                setLimit(24);
              }}
            />
            {query && (
              <button aria-label="清空查找" onClick={() => setQuery('')}>
                <X size={14} />
              </button>
            )}
          </label>
          <div className="sim-list">
            {list.slice(0, limit).map((s) => {
              const status = rules.conditions.find((c) => c.key === s.key);
              return (
                <button
                  key={s.key}
                  className="sim-substance"
                  aria-pressed={focus?.key === s.key}
                  title={s.name + ' · ' + s.smiles}
                  onClick={() => {
                    setFocus(s.key);
                    jump(mapRef.current);
                  }}
                >
                  <span>
                    <strong>{s.name}</strong>
                    <small>
                      {s.uses} 条路线 · {s.targets} 个目标
                    </small>
                  </span>
                  {status ? (
                    <em data-scope={status.mode}>{scopes[status.mode]}</em>
                  ) : s.targets > 1 ? (
                    <span className="sim-share">共用</span>
                  ) : (
                    <ChevronRight size={14} />
                  )}
                </button>
              );
            })}
            {!list.length && <div className="sim-empty">没有匹配的前体</div>}
            {limit < list.length && (
              <button className="sim-btn" onClick={() => setLimit(limit + 24)}>
                更多分子
              </button>
            )}
          </div>
        </aside>
        <div className="sim-pane sim-network" ref={mapRef}>
          <DependencyMap
            focus={focus}
            current={mode}
            result={result}
            rules={rules}
            target={current.target.id}
            setTarget={(id) => {
              setTarget(id);
              jump(reasonsRef.current);
            }}
            setMode={(m) => focus && tryRule(focus.key, m)}
          />
        </div>
        <aside className="sim-pane sim-reasons" ref={reasonsRef}>
          <div className="sim-pane-head">
            <h2>
              <SlidersHorizontal size={16} />
              推演条件
            </h2>
            <div>
              <button
                className="sim-reset"
                disabled={!previous.length}
                onClick={() => {
                  setRules(previous.at(-1)!);
                  setPrevious(previous.slice(0, -1));
                }}
              >
                <Undo2 size={14} />
                撤销
              </button>
              <button
                className="sim-reset"
                disabled={!activeCount && rules.objective === 'steps'}
                onClick={() => update(blankRules())}
              >
                <RotateCcw size={14} />
                重置
              </button>
            </div>
          </div>
          <label className="sim-limit">
            每条路线最多
            <select
              aria-label="每条路线最多"
              value={rules.limit ?? ''}
              onChange={(e) => update({ ...rules, limit: e.target.value ? Number(e.target.value) : null })}
            >
              <option value="">不限步数</option>
              {Array.from({ length: atlas.maxSteps }, (_, i) => (
                <option value={i + 1} key={i}>
                  {i + 1} 步
                </option>
              ))}
            </select>
          </label>
          <div className="sim-conditions">
            {!activeCount && <span className="sim-hint">当前保留全部候选，可在图下添加限制。</span>}
            {rules.conditions.map((c) => (
              <button key={c.key} data-scope={c.mode} onClick={() => update(condition(rules, c.key, null))}>
                {atlas.substances.find((s) => s.key === c.key)?.name} · {scopes[c.mode]}
                <X size={13} />
              </button>
            ))}
            {rules.pins.map((p) => (
              <button key={p.target} onClick={() => update(pin(rules, p.target, null))}>
                <Lock size={12} />
                {atlas.groups.find((g) => g.target.id === p.target)?.target.name}
                <X size={13} />
              </button>
            ))}
          </div>
          <div className="sim-rule-title">
            <span>候选明细</span>
            <select aria-label="切换查看目标" value={current.target.id} onChange={(e) => setTarget(e.target.value)}>
              {atlas.groups.map((g) => (
                <option key={g.target.id} value={g.target.id}>
                  {g.target.name}
                </option>
              ))}
            </select>
          </div>
          <div className="sim-reasons-list" key={current.target.id}>
            {suggestion && (
              <div className="sim-relief">
                <strong>
                  <ShieldAlert size={15} />
                  该目标没有匹配路线
                </strong>
                <p>
                  试算恢复「{suggestion.candidate.route.name}」需调整 {suggestion.actions.length} 项
                </p>
                <ul>
                  {suggestion.actions.map((a, i) => (
                    <li key={i}>{a}</li>
                  ))}
                </ul>
                <button className="sim-btn" onClick={() => update(suggestion.next)}>
                  试算这组调整
                  <ArrowRight size={14} />
                </button>
              </div>
            )}
            {!current.verdicts.length && (
              <p className="sim-empty">该批次没有返回路线，放宽本地条件无法新增候选。</p>
            )}
            {[...current.verdicts]
              .sort((a, b) => a.conflicts.length - b.conflicts.length)
              .map(({ candidate, conflicts }) => {
                const r = candidate.route;
                const linked = experiments(current.target, r.id);
                const locked = marked?.route === r.id;
                return (
                  <article
                    key={r.id}
                    className={
                      'sim-candidate ' + (conflicts.length ? 'out' : recommendation === candidate ? 'best' : '')
                    }
                  >
                    <div>
                      <strong>{r.name}</strong>
                      <span>{r.steps} 步</span>
                    </div>
                    <p>
                      {conflicts.length
                        ? '排除 · ' + conflicts.map((c) => c.text).join('，')
                        : recommendation === candidate
                          ? '组合选中'
                          : '条件匹配'}
                    </p>
                    {current.target.adopted === r.id && <small>原批次已采用</small>}
                    {!!linked.length && <small title={linked.join('、')}>关联实验 {linked.length} 份</small>}
                    <footer>
                      <button
                        aria-label={'查看路线图 ' + r.name}
                        onClick={() => setDetail({ candidate, target: current.target })}
                      >
                        <Eye size={14} />
                        路线图
                      </button>
                      <button
                        aria-label={(locked ? '解除锁定 ' : '锁定 ') + r.name}
                        aria-pressed={locked}
                        onClick={() => update(pin(rules, current.target.id, locked ? null : r.id))}
                      >
                        {locked ? <Lock size={14} /> : <Pin size={14} />}
                        {locked ? '已锁定' : '锁定'}
                      </button>
                    </footer>
                  </article>
                );
              })}
          </div>
        </aside>
      </div>
      <section className="sim-pane sim-portfolio" ref={reportRef} tabIndex={-1}>
        <div className="sim-pane-head">
          <h2>多目标组合</h2>
          <span>
            {result.plan
              ? result.exact
                ? '已比较全部 ' + count(result.combinations) + ' 种组合'
                : '近似搜索 · 不保证最优'
              : '需要每个目标至少有一条匹配路线'}
          </span>
        </div>
        {record.title && (
          <div className="sim-record-title">
            <Bookmark size={14} />
            <b>{record.title}</b>
            {record.note && <span>{record.note}</span>}
          </div>
        )}
        {affected.length > 0 && (
          <p className="sim-affected">
            本次排除的路线关联 {affected.length} 份实验草稿，均保持原状。{affected.slice(0, 3).join('、')}
          </p>
        )}
        {objectivePreference ? (
          <div className="sim-objectives">
            {(Object.keys(objectives) as Objective[]).map((id) => {
              const p = objectivePreference[id];
              const val = {
                steps: p.steps + ' 步',
                variety: p.distinct + ' 种',
                independent: p.sharedPairs + ' 次',
                supply: p.availability.toFixed(1) + '%',
              }[id];
              return (
                <button
                  key={id}
                  aria-pressed={rules.objective === id}
                  onClick={() => update({ ...rules, objective: id })}
                >
                  <span>{objectives[id]}</span>
                  <strong>{val}</strong>
                  <small>
                    {p.steps} 步 · {p.distinct} 种原料 · 共用 {p.sharedPairs} 次
                  </small>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="sim-blocked">
            <ShieldAlert size={18} />
            以下目标没有匹配候选
            {blocked.map((g) => (
              <button
                key={g.target.id}
                onClick={() => {
                  setTarget(g.target.id);
                  reasonsRef.current?.scrollIntoView({ block: 'nearest' });
                }}
              >
                {g.target.name}
                <ChevronRight size={13} />
              </button>
            ))}
          </div>
        )}
        {result.plan && (
          <div className="sim-plan-rows">
            {result.plan.routes.map((candidate, i) => {
              const t = result.groups[i].target;
              const former = base.choices?.[rules.objective].routes[i];
              return (
                <button key={t.id} onClick={() => setDetail({ target: t, candidate })}>
                  <b>{t.name}</b>
                  <span>
                    {former && former.route.id !== candidate.route.id && <del>{former.route.name}</del>}
                    {candidate.route.name}
                  </span>
                  <span>
                    {candidate.route.steps} 步<ChevronRight size={14} />
                  </span>
                </button>
              );
            })}
          </div>
        )}
        <p className="sim-hint">
          每个目标选一条路线。步数变化与同偏好、未加限制的组合比较。原料按起始结构去重，每对目标共用一种起始原料计一次。可得性为来源值的均值，不代表库存或成功率。
          {atlas.groups[0].target.origin !== 'api' && '当前为演示数据。'}
        </p>
      </section>
      {panel === 'save' && (
        <SavePanel
          initial={
            record.title || (focus?.name ?? '研究') + ' · ' + (mode ? scopes[mode] : objectives[rules.objective])
          }
          note={record.note}
          onSave={save}
          onClose={() => setPanel(undefined)}
        />
      )}
      {panel === 'scan' && (
        <ScanPanel
          atlas={atlas}
          result={result}
          onClose={() => setPanel(undefined)}
          onChoose={(key, mode) => {
            setFocus(key);
            setQuery('');
            tryRule(key, mode);
            setPanel(undefined);
            requestAnimationFrame(() => jump(mapRef.current));
          }}
        />
      )}
      {detail && (
        <Modal
          open
          title={detail.target.name + ' · ' + detail.candidate.route.name}
          onClose={() => setDetail(undefined)}
          className="scenario-dialog sim-graph-modal"
        >
          <p className="sim-hint">
            {sourceNames[detail.target.origin]} · {detail.candidate.route.steps} 步 ·{' '}
            {detail.candidate.route.nodes.length} 个节点
          </p>
          <Suspense fallback={<LoaderCircle size={20} className="spin" />}>
            <RouteGraph route={detail.candidate.route} />
          </Suspense>
          <div className="sim-graph-bottom">
            <p>
              {detail.target.origin === 'examples' ? '会在推理历史中新增一条内置演示记录。' : '将打开原推理批次。'}
              只预览，不自动采用。
            </p>
            <button className="sim-btn primary" onClick={() => onPreview(detail.target, detail.candidate.route.id)}>
              {detail.target.origin === 'examples' ? '存入历史并预览' : '打开原批次并预览'}
              <ArrowRight size={15} />
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
