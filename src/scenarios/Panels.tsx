import { useMemo, useState } from 'react';
import {
  Check,
  ChevronRight,
  Download,
  FolderOpen,
  Library,
  Trash2,
  AlertTriangle,
  ArrowRight,
  Search,
} from 'lucide-react';
import { FieldCaption } from '../components/ui/FieldCaption';
import { Modal } from '../components/ui/Modal';
import { moleculeIdentity } from '../lib/chemistry';
import {
  MAX_TARGETS,
  scopes,
  scanImpact,
  type Atlas,
  type Target,
  type Origin,
  type Mode,
  type Result,
  type Rules,
} from './engine';
import { sourceNames, chooseTargets } from './sources';
import {
  deletePersistedScenarioSnapshot,
  exportReport,
  signature,
  type Snapshot,
} from './records';

interface Close {
  onClose: () => void;
}
const date = (at: string) => new Date(at).toLocaleString('zh-CN', { hour12: false });
export function TargetsPanel({
  library,
  initial,
  onApply,
  onClose,
}: Close & { library: Target[]; initial: string[]; onApply: (ids: string[]) => void }) {
  const [origin, setOrigin] = useState<Origin | 'all'>('all');
  const [ids, setIds] = useState(initial);
  const [query, setQuery] = useState('');
  const [message, setMessage] = useState('');
  const available = origin === 'all' ? library : library.filter((t) => t.origin === origin);
  const shown = available.filter((t) =>
    [t.name, t.smiles, t.id].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  );
  function toggle(target: Target) {
    setMessage('');
    if (ids.includes(target.id)) {
      setIds(ids.filter((id) => id !== target.id));
      return;
    }
    const id = moleculeIdentity(target.smiles);
    const conflict = library.find((t) => ids.includes(t.id) && moleculeIdentity(t.smiles) === id);
    if (conflict) {
      setIds(ids.map((value) => (value === conflict.id ? target.id : value)));
      setMessage('同一结构只分析一个批次，已替换旧选择。');
      return;
    }
    if (ids.length >= MAX_TARGETS) {
      setMessage('一次最多比较四个目标，请先取消一个。');
      return;
    }
    setIds([...ids, target.id]);
  }
  return (
    <Modal
      open
      title="选择研究目标"
      onClose={onClose}
      className="scenario-dialog"
      description="选择 1 至 4 个不同结构。支持将本机 AI 模型推理批次与内置参照目标混选组合推演。"
    >
      <div className="sim-segment">
        <button
          type="button"
          aria-pressed={origin === 'all'}
          onClick={() => {
            setOrigin('all');
            setQuery('');
          }}
        >
          全部来源 <small>{library.length}</small>
        </button>
        {(Object.keys(sourceNames) as Origin[]).map((o) => (
          <button
            type="button"
            key={o}
            aria-pressed={origin === o}
            onClick={() => {
              if (origin !== o) {
                setOrigin(o);
                setQuery('');
                setMessage('');
              }
            }}
          >
            {sourceNames[o]} <small>{library.filter((t) => t.origin === o).length}</small>
          </button>
        ))}
      </div>
      {available.length > 4 && (
        <label className="sim-query">
          <Search size={16} />
          <input
            aria-label="查找批次"
            placeholder="搜索目标或批次"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      )}
      <div className="sim-pick-list">
        {!shown.length && (
          <div className="sim-empty">
            {available.length ? '未找到匹配的批次。' : '暂无成功结果。完成相应来源的推理后可在此选择。'}
          </div>
        )}
        {shown.map((t) => (
          <button key={t.id} aria-pressed={ids.includes(t.id)} onClick={() => toggle(t)}>
            <i>{ids.includes(t.id) && <Check size={15} />}</i>
            <span>
              <strong>
                {t.name} <em className={`sim-origin-tag origin-${t.origin}`}>{sourceNames[t.origin]}</em>
              </strong>
              <code>{t.smiles}</code>
              {t.at && (
                <small>
                  {date(t.at)} · 批次 {t.id.slice(6, 14)}
                </small>
              )}
            </span>
            <b>{t.routes.length} 条</b>
          </button>
        ))}
      </div>
      <p role="status" className="sim-hint">
        {message || '更改目标会清空本次未保存的条件和备注。已存记录不受影响。'}
      </p>
      <div className="sim-actions">
        <button className="button secondary" onClick={() => setIds([])}>
          清空选择
        </button>
        <button className="button primary" disabled={!ids.length} onClick={() => onApply(ids)}>
          分析 {ids.length} 个目标
          <ArrowRight size={16} />
        </button>
      </div>
    </Modal>
  );
}

export function ScanPanel({
  atlas,
  result,
  onChoose,
  onClose,
}: Close & { atlas: Atlas; result: Result; onChoose: (key: string, mode: Mode) => void }) {
  const [mode, setMode] = useState<Mode>('buy');
  const rows = useMemo(
    () => scanImpact(atlas, result.groups, mode).filter((r) => r.lostRoutes),
    [atlas, result, mode],
  );
  const [limit, setLimit] = useState(18);
  return (
    <Modal
      open
      onClose={onClose}
      title="单点依赖扫描"
      className="scenario-dialog sim-scan"
      description="对当前仍匹配的路线逐个增加限制，测算每个分子单独受限的影响。按失去全部候选的目标数排序。"
    >
      <div className="sim-segment">
        {(['buy', 'exclude'] as const).map((id) => (
          <button
            key={id}
            aria-pressed={mode === id}
            onClick={() => {
              setMode(id);
              setLimit(18);
            }}
          >
            {scopes[id]}
          </button>
        ))}
      </div>
      {rows[0] && (
        <div className="sim-scan-summary">
          <AlertTriangle size={21} />
          <div>
            <strong>
              {rows[0].substance.name} · {scopes[mode]}
            </strong>
            <p>
              剩余 {result.remaining} 条中会再排除 {rows[0].lostRoutes} 条，{rows[0].lostTargets}{' '}
              个目标将失去全部候选。
            </p>
          </div>
        </div>
      )}
      <div className="sim-scan-label">
        <span>候选损失</span>
        <span>受阻目标</span>
      </div>
      <div className="sim-scan-rows">
        {rows.slice(0, limit).map(({ substance: s, lostRoutes, lostTargets }) => (
          <button
            key={s.key}
            aria-label={'模拟' + s.name + scopes[mode]}
            onClick={() => onChoose(s.key, mode)}
          >
            <span>
              <strong>{s.name}</strong>
              <small>{lostRoutes} 条</small>
              <em>
                <i style={{ width: (lostRoutes / result.remaining) * 100 + '%' }} />
              </em>
            </span>
            <b>{lostTargets} 个</b>
            <ChevronRight size={16} />
          </button>
        ))}
        {!rows.length && <p className="sim-empty">当前没有会进一步排除候选的此类限制。</p>}
        {limit < rows.length && <button onClick={() => setLimit(limit + 18)}>显示更多</button>}
      </div>
      <p className="sim-hint">点击一行试算该情景。其他条件保持不变，可撤销。</p>
    </Modal>
  );
}

export function SavePanel({
  onClose,
  onSave,
  initial,
  note,
}: Close & { initial: string; note: string; onSave: (title: string, text: string) => string }) {
  const [title, setTitle] = useState(initial);
  const [text, setText] = useState(note);
  const [warning, setWarning] = useState('');
  return (
    <Modal open title="保存推演" className="scenario-dialog sim-form" onClose={onClose}>
      <form
        className="record-form"
        onSubmit={(e) => {
          e.preventDefault();
          setWarning(onSave(title, text));
        }}
      >
        <div className="record-summary">
          <Library size={18} />
          <div>
            <strong>保存至 SQLite 服务端与本机</strong>
            <p>保留条件、来源批次、候选结果和判断，不改变已采用路线。</p>
          </div>
        </div>
        <div className="record-field">
          <FieldCaption id="sim-record-title" label="推演名称" required value={title} limit={72} />
          <input
            id="sim-record-title"
            maxLength={72}
            required
            value={title}
            placeholder="例如 供货变化后的备选方案"
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>
        <div className="record-field">
          <FieldCaption id="sim-record-text" label="评审备注" value={text} limit={1600} />
          <textarea
            id="sim-record-text"
            maxLength={1600}
            placeholder="为什么保留这组方案？还有哪些假设待确认？"
            rows={4}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
        {warning && <p role="alert">{warning}</p>}
        <div className="record-actions">
          <button type="button" className="button secondary" onClick={onClose}>
            取消
          </button>
          <button className="button primary" disabled={!title.trim()}>
            <Library size={15} />
            保存为新记录
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function RecordsPanel({
  onClose,
  entries,
  library,
  onOpen,
  refresh,
  warning,
}: Close & {
  entries: Snapshot[];
  library: Target[];
  onOpen: (record: Snapshot) => void;
  refresh: () => void;
  warning: string;
}) {
  const [removing, setRemoving] = useState<string>();
  const [error, setError] = useState('');
  return (
    <Modal
      open
      onClose={onClose}
      className="scenario-dialog"
      title="推演记录"
      description="打开记录会用原批次重新计算。若批次缺失，仍可导出当时的评审文本。"
    >
      {(error || warning) && <p role="alert">{error || warning}</p>}
      {!entries.length && (
        <div className="sim-empty">
          <FolderOpen size={30} />
          <p>暂无记录。先试一个假设，再保存推演。</p>
        </div>
      )}
      {entries.map((r) => {
        let valid = false;
        try {
          valid = signature(chooseTargets(library, r.ids)) === r.fingerprint;
        } catch {
          /* missing source */
        }
        return (
          <article className="sim-record" key={r.id}>
            <div>
              <strong>{r.title}</strong>
              <small>{date(r.createdAt)}</small>
            </div>
            <p>{r.summary}</p>
            <small>{r.targets.join(' · ')}</small>
            {r.note && <p className="sim-note">{r.note}</p>}
            {!valid && <p>原始批次缺失或已变更。</p>}
            <div className="sim-actions">
              {removing === r.id ? (
                <>
                  <button className="button secondary" onClick={() => setRemoving(undefined)}>
                    取消
                  </button>
                  <button
                    className="button danger"
                    onClick={() => {
                      void deletePersistedScenarioSnapshot(r.id)
                        .then(() => refresh())
                        .catch(() => setError('无法删除，请检查存储权限。'));
                    }}
                  >
                    确认删除
                  </button>
                </>
              ) : (
                <>
                  <button
                    className="icon-button"
                    aria-label={'删除记录 ' + r.title}
                    onClick={() => setRemoving(r.id)}
                  >
                    <Trash2 size={15} />
                  </button>
                  <button className="button secondary" onClick={() => exportReport(r)}>
                    <Download size={15} />
                    导出评审
                  </button>
                  <button className="button primary" disabled={!valid} onClick={() => onOpen(r)}>
                    打开推演
                  </button>
                </>
              )}
            </div>
          </article>
        );
      })}
    </Modal>
  );
}
