import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Database,
  FileUp,
  FlaskConical,
  Layers3,
  Link2,
  LoaderCircle,
  Search,
  Server,
  Workflow,
} from 'lucide-react';
import { Modal } from '../components/ui/Modal';
import { useWorkflow } from '../workflow/store';
import type { WorkflowRouteLink } from '../workflow/types';
import {
  configured,
  createLinkedCopy,
  dictionaries,
  getDetail,
  getPage,
  readFiles,
  type Library,
  type Preview,
} from './experiments';
import { openStudy } from '../parallel/entry';
import { hideLibrary, showLibrary, useLibrary } from './launch';
import './library.css';

type Props = {
  view: 'routes' | 'workflow';
  route?: WorkflowRouteLink;
  routeNote?: string;
  onCreated: () => void;
};
const statusNames: Record<string, string> = {
  DRAFT: '草稿',
  AVAILABLE: '可用',
  SCHEDULING: '调度中',
  RUNNING: '进行中',
  COMPLETED: '已完成',
  FAILED: '失败',
  CANCELLED: '已取消',
};
const message = (e: unknown) => (e instanceof Error ? e.message : '无法读取实验。');
const empty = (): Library => ({ list: [], total: 0, previews: new Map() });

export function LibraryButton({ view, route, routeNote, onCreated }: Props) {
  const request = useLibrary((s) => s.active);
  return (
    <>
      <button
        type="button"
        className={(view === 'workflow' ? 'exp-button' : 'route-secondary-button') + ' accs-open'}
        onClick={() => showLibrary(view)}
      >
        <Database size={16} />
        {view === 'routes' ? '从企业实验建草稿' : '企业实验库'}
      </button>
      {request?.view === view && (
        <Browser
          key={request.experimentId}
          experimentId={request.experimentId}
          route={route}
          routeNote={routeNote}
          onCreated={onCreated}
        />
      )}
    </>
  );
}

function Browser({
  experimentId,
  route,
  routeNote,
  onCreated,
}: Omit<Props, 'view'> & { experimentId?: number }) {
  const [enabled, setEnabled] = useState<boolean>();
  const [mode, setMode] = useState<'file' | 'server'>('file');
  const [library, setLibrary] = useState(empty);
  const [query, setQuery] = useState(experimentId ? String(experimentId) : '');
  const [page, setPage] = useState(1);
  const [facets, setFacets] = useState<string[][]>([]);
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [active, setActive] = useState<number>();
  const [preview, setPreview] = useState<Preview>();
  const [links, setLinks] = useState<Map<string, string>>(new Map());
  const [attach, setAttach] = useState(!!route && !routeNote);
  const file = useRef<HTMLInputElement>(null);
  const current = useRef<AbortController>();
  const initial = useRef(JSON.stringify(route));
  const [dragging, setDragging] = useState(false);

  function clearSelection() {
    current.current?.abort();
    setBusy('');
    setError('');
    setActive(undefined);
    setPreview(undefined);
    setLinks(new Map());
  }
  function begin(label: string) {
    clearSelection();
    current.current = new AbortController();
    setBusy(label);
    return current.current.signal;
  }
  function fail(e: unknown, signal: AbortSignal) {
    if (!signal.aborted) {
      setError(message(e));
      setBusy('');
    }
  }
  async function loadPage(next: number) {
    const signal = begin('正在读取企业实验列表');
    setLibrary(empty());
    setPage(next);
    setQuery('');
    setMode('server');
    try {
      const rows = await getPage(next, signal);
      if (signal.aborted) return;
      setLibrary({ ...rows, previews: new Map() });
      setBusy('');
    } catch (e) {
      fail(e, signal);
    }
  }
  async function detail(id: number, source = mode) {
    if (active === id && preview) return;
    const signal = begin('正在核对实验详情与步骤');
    setActive(id);
    try {
      const next = source === 'file' ? library.previews.get(id) : await getDetail(id, signal);
      if (signal.aborted) return;
      if (!next) throw Error('这条记录只有列表摘要，请同时选择对应的实验详情文件。');
      setPreview(next);
      setBusy('');
    } catch (e) {
      fail(e, signal);
    }
  }
  async function loadFiles(files: File[]) {
    if (!files.length) return;
    const signal = begin('正在解析本地文件');
    setMode('file');
    setQuery('');
    setFilter('');
    setLibrary(empty());
    try {
      const loaded = await readFiles(files);
      if (signal.aborted) return;
      const id =
        experimentId ?? (loaded.previews.size === 1 ? loaded.previews.keys().next().value : undefined);
      if (experimentId && !loaded.previews.has(experimentId))
        setError('未找到实验 #' + experimentId + ' 的详情。请补充文件，或明确选择其他实验。');
      setLibrary(loaded);
      setActive(id);
      setPreview(id === undefined ? undefined : loaded.previews.get(id));
      setBusy('');
    } catch (e) {
      fail(e, signal);
    }
  }
  useEffect(() => {
    const setup = new AbortController();
    configured(setup.signal)
      .then((online) => {
        if (setup.signal.aborted) return;
        setEnabled(online);
        if (online)
          void dictionaries(setup.signal)
            .then(setFacets)
            .catch(() => {});
        if (online && !current.current) {
          if (experimentId) {
            setMode('server');
            void detail(experimentId, 'server');
          } else void loadPage(1);
        }
      })
      .catch(() => {
        if (!setup.signal.aborted) setEnabled(false);
      });
    return () => {
      setup.abort();
      current.current?.abort();
    };
  }, []);

  const doc = preview?.doc;
  const operations = useMemo(() => doc?.nodes.filter((n) => n.data.kind === 'operation') ?? [], [doc]);
  const groups = useMemo(
    () =>
      new Map(doc?.nodes.filter((n) => n.data.kind === 'platform').map((n) => [n.id, n.data.operationName])),
    [doc],
  );
  const rows = library.list.filter((n) => {
    if (filter) {
      const group = Number(filter[0]),
        name = filter.slice(1);
      if (![n.platforms, [n.category], n.tags][group].includes(name)) return false;
    }
    return [n.name, n.code, n.id, n.category, ...n.tags, ...n.platforms]
      .join(' ')
      .toLowerCase()
      .includes(query.trim().toLowerCase());
  });
  const target = mode === 'server' && /^[1-9]\d{0,14}$/.test(query.trim()) ? Number(query) : undefined;
  const pages = Math.max(1, Math.ceil(library.total / 10));
  const linked = new Set(links.values()).size;

  function create() {
    if (!doc) return;
    if (attach && initial.current !== JSON.stringify(route)) {
      setError('已采用路线发生变化，请关闭后重新选择。');
      return;
    }
    try {
      const record = createLinkedCopy(doc, attach ? route : undefined, attach ? links : new Map());
      const problem = useWorkflow.getState().importExperiment(record);
      if (problem) throw Error(problem);
      hideLibrary();
      onCreated();
    } catch (e) {
      setError(message(e));
    }
  }
  const pick = () => file.current?.click();
  return (
    <Modal
      open
      onClose={hideLibrary}
      title="企业实验库"
      className="accs-browser"
      description="预览 ACCS 实验，按需关联已采用路线。新草稿保存在当前浏览器。"
    >
      <div className="ac-sources">
        <span className={enabled ? 'connected' : ''}>
          <i />
          {enabled === undefined ? '正在检查配置' : enabled ? '已配置内网网关' : '离线文件模式'}
        </span>
        {enabled && (
          <button type="button" onClick={() => void loadPage(1)}>
            <Server size={15} />
            内网列表
          </button>
        )}
        <button type="button" onClick={pick}>
          <FileUp size={15} />
          选择文件
        </button>
        <input
          hidden
          type="file"
          multiple
          ref={file}
          accept=".txt,.json,application/json,text/plain"
          aria-label="选择 ACCS 文件"
          onChange={(e) => {
            void loadFiles(Array.from(e.target.files ?? []));
            e.target.value = '';
          }}
        />
      </div>
      {routeNote && <p className="ac-warn">{routeNote}</p>}
      {route && (
        <div className="ac-route">
          <Link2 size={18} />
          <div>
            <strong>{route.target.name}</strong>
            <span>
              {route.routeName} · {route.reactions.length} 个反应{' '}
              {route.provenance && ' · 批次 ' + route.provenance.batchId.slice(-8)}
            </span>
          </div>
          <label>
            <input type="checkbox" checked={attach} onChange={(e) => setAttach(e.target.checked)} />
            关联这条路线
          </label>
        </div>
      )}
      {error && (
        <div className="ac-error" role="alert">
          <AlertCircle size={16} />
          {error}
        </div>
      )}
      <div
        className={
          'ac-body' +
          (dragging ? ' dragging' : '') +
          (mode === 'file' && !library.list.length ? ' empty' : '')
        }
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(e) => {
          if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget))
            setDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          void loadFiles(Array.from(e.dataTransfer.files));
        }}
      >
        {mode === 'file' && !library.list.length ? (
          <button type="button" className="ac-drop" onClick={pick}>
            <span>
              <Layers3 size={36} />
            </span>
            <strong>{busy || '拖入实验详情，或点击选择文件'}</strong>
            <small>支持 JSON 和 TXT。可同时选择列表、详情和步骤遍历文件。</small>
            <small>只在浏览器中解析，确认后才创建副本。</small>
          </button>
        ) : (
          <>
            <section className="ac-library" aria-label="实验列表">
              <form
                className="ac-search"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (target) void detail(target);
                }}
              >
                <Search size={16} />
                <input
                  disabled={!!busy && active === undefined}
                  value={query}
                  placeholder={mode === 'server' ? '筛选本页或输入实验 ID' : '搜索名称、编号或标签'}
                  aria-label="搜索企业实验"
                  onChange={(e) => {
                    clearSelection();
                    setQuery(e.target.value);
                  }}
                />
                {!!target && <button type="submit">读取</button>}
              </form>
              {mode === 'server' && facets.some((group) => group.length) && (
                <select
                  aria-label="按平台、分类或标签筛选本页"
                  disabled={!!busy && active === undefined}
                  value={filter}
                  onChange={(e) => {
                    clearSelection();
                    setFilter(e.target.value);
                  }}
                >
                  <option value="">全部平台、分类与标签 · 本页</option>
                  {facets.map(
                    (group, i) =>
                      !!group.length && (
                        <optgroup key={i} label={['平台', '分类', '标签'][i]}>
                          {[...new Set(group)].map((name) => (
                            <option key={name} value={i + name}>
                              {name}
                            </option>
                          ))}
                        </optgroup>
                      ),
                  )}
                </select>
              )}
              <div className="ac-rows">
                {rows.map((r) => (
                  <button
                    type="button"
                    key={r.id}
                    aria-pressed={active === r.id}
                    onClick={() => void detail(r.id)}
                  >
                    <span>
                      <code>{r.id > 0 ? '#' + r.id : r.code}</code>
                      <small>
                        {mode === 'file' && !library.previews.has(r.id)
                          ? '仅摘要'
                          : (statusNames[r.status] ?? r.status)}
                      </small>
                    </span>
                    <strong>{r.name}</strong>
                    <small>
                      {[r.category, ...r.tags, ...r.platforms].filter(Boolean).join(' · ') || r.code}
                    </small>
                  </button>
                ))}
                {!rows.length && !busy && <p>{target ? '点击「读取」按 ID 查询详情。' : '暂无匹配的实验'}</p>}
              </div>
              {mode === 'server' ? (
                <div className="ac-pager">
                  <button
                    aria-label="上一页"
                    disabled={page <= 1 || !!busy}
                    onClick={() => void loadPage(page - 1)}
                  >
                    <ChevronLeft size={17} />
                  </button>
                  <span>
                    {page} / {pages} 页 · 共 {library.total} 条
                  </span>
                  <button
                    aria-label="下一页"
                    disabled={page >= pages || !!busy}
                    onClick={() => void loadPage(page + 1)}
                  >
                    <ChevronRight size={17} />
                  </button>
                </div>
              ) : (
                <small>
                  本次载入 {library.list.length} 条 · {library.previews.size} 份流程
                </small>
              )}
            </section>
            <section className="ac-preview" aria-label="流程预览" key={doc?.id}>
              {busy ? (
                <div className="ac-blank" role="status">
                  <LoaderCircle className="spin" />
                  {busy}
                </div>
              ) : !doc || !preview ? (
                <div className="ac-blank">
                  <Workflow size={30} />
                  {mode === 'server' || library.previews.size
                    ? '选择实验查看流程'
                    : '请补充对应的实验详情文件'}
                </div>
              ) : (
                <>
                  <header>
                    <div>
                      <small>
                        {doc.accs ? 'ACCS · ' + doc.accs.code + ' · V' + doc.accs.version : '本地导入'}
                      </small>
                      <h3>{doc.name}</h3>
                    </div>
                    <FlaskConical size={24} />
                  </header>
                  <div className="ac-counts">
                    <span>{groups.size} 个平台</span>
                    <span>{operations.length} 个操作</span>
                    <span>{doc.edges.length} 条连线</span>
                  </div>
                  <div className="ac-sync">
                    {preview.verifiedSteps !== undefined && (
                      <span>
                        <Check size={14} />
                        {preview.verifiedSteps} 步与遍历一致
                      </span>
                    )}
                    {preview.files !== undefined && <span>附件 {preview.files}</span>}
                    {preview.statuses !== undefined && <span>状态记录 {preview.statuses}</span>}
                  </div>
                  {preview.warnings.map((w) => (
                    <p className="ac-warn" key={w}>
                      {w}
                    </p>
                  ))}
                  <div className="ac-caption">
                    <strong>平台与操作</strong>
                    {attach && route && (
                      <span>
                        已关联 {linked} / {route.reactions.length} 个反应
                      </span>
                    )}
                  </div>
                  <ol>
                    {operations.map((op, i) => (
                      <li key={op.id}>
                        <span>{String(i + 1).padStart(2, '0')}</span>
                        <div>
                          <strong>{op.data.operationName}</strong>
                          <small>
                            {groups.get(op.parentId ?? '')} · {op.data.fields.length} 项参数
                          </small>
                        </div>
                        {route && attach && (
                          <select
                            aria-label={'操作 ' + (i + 1) + ' 关联反应'}
                            value={links.get(op.id) ?? ''}
                            onChange={(e) => {
                              const next = new Map(links);
                              if (e.target.value) next.set(op.id, e.target.value);
                              else next.delete(op.id);
                              setLinks(next);
                            }}
                          >
                            <option value="">暂不关联</option>
                            {route.reactions.map((r, j) => (
                              <option key={r.id} value={r.id}>
                                {j + 1} · {r.name}
                              </option>
                            ))}
                          </select>
                        )}
                      </li>
                    ))}
                  </ol>
                </>
              )}
            </section>
          </>
        )}
      </div>
      <footer className="ac-actions">
        <span>
          {route && attach ? '仅保留选中的反应映射，不改动实验参数。' : '仅生成本地副本，不写回 ACCS。'}
        </span>
        {mode === 'server' && active && (
          <button
            className="button secondary"
            type="button"
            disabled={!!busy}
            onClick={() => {
              hideLibrary();
              openStudy({ command: '跟踪 ACCS ' + active });
            }}
          >
            跟踪实验
          </button>
        )}
        <button className="button secondary" onClick={hideLibrary}>
          取消
        </button>
        <button className="button primary" disabled={!doc || !!busy} onClick={create}>
          {route && attach ? '关联并新建草稿' : '新建独立草稿'}
          <ArrowRight size={16} />
        </button>
      </footer>
    </Modal>
  );
}
