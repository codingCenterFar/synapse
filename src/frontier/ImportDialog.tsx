import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowRight,
  BookOpen,
  ChevronDown,
  CircleAlert,
  Download,
  FileText,
  FlaskConical,
  FolderInput,
  LoaderCircle,
  LockKeyhole,
  ScanText,
  Sparkles,
  UploadCloud,
} from 'lucide-react';
import { Modal } from '../components/ui/Modal';
import { exampleSources, maxFileBytes, maxTextBytes, parseSources, sourceKey } from './import-data';
import type { Kind, Metric, Source } from './types';
import './import-dialog.css';

interface Props {
  sources: Source[];
  onClose: () => void;
  onImport: (sources: Source[]) => void;
}
const kinds = { paper: '文献', patent: '专利', experiment: '历史实验' };
const icons = { paper: BookOpen, patent: Archive, experiment: FlaskConical };
const metrics: Record<Metric, string> = { yield: '收率', purity: '纯度', duration: '用时', cost: '费用' };
const size = (s: Source) => new TextEncoder().encode(s.text).byteLength;
type Batch = ReturnType<typeof parseSources>;
const empty = (): Batch => ({ sources: [], errors: [] });

function batch(existing: Source[], staged: Source[], incoming: Batch) {
  const ids = new Set(existing.map((s) => s.id)),
    refs = new Set(existing.map(sourceKey));
  const errors = [...incoming.errors],
    added: Source[] = [];
  let total = existing.reduce((sum, s) => sum + size(s), 0);
  for (const s of [...staged, ...incoming.sources]) {
    const ref = sourceKey(s);
    if (ids.has(s.id) || refs.has(ref)) {
      errors.push('重复来源 · ' + s.reference + '，已保留原记录。');
      continue;
    }
    if (ids.size >= 500) {
      errors.push('资料库最多 500 条，超出部分未加入。');
      break;
    }
    const n = size(s);
    if (total + n > maxTextBytes) {
      errors.push(s.title + ' · 合计正文超过 3 MiB，已跳过。');
      continue;
    }
    ids.add(s.id);
    refs.add(ref);
    total += n;
    added.push(s);
  }
  return { sources: added, errors };
}
async function read(file: File, kind?: Kind) {
  const suffix = file.name.split('.').at(-1)?.toLowerCase() ?? '';
  if (!['json', 'csv', 'tsv', 'txt', 'ris', 'pdf'].includes(suffix))
    throw Error('请选用 JSON、CSV、TSV、TXT、RIS 或 PDF。');
  if (suffix === 'pdf') {
    if (file.size > 15 * 1024 * 1024) throw Error('PDF 最多 15 MiB。');
    const { readPdf } = await import('./pdf');
    return parseSources(await readPdf(file), file.name, kind);
  }
  if (file.size > maxFileBytes) throw Error('文本文件最多 4 MiB。');
  let raw;
  try {
    raw = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
  } catch {
    throw Error('无法读取。请以 UTF-8 编码保存文件。');
  }
  return parseSources(raw, file.name, kind);
}
function download() {
  const blob = new Blob([JSON.stringify(exampleSources, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'synapse-资料示例.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function RecordView({ item, checked, toggle }: { item: Source; checked: boolean; toggle: () => void }) {
  const Icon = icons[item.kind],
    r = item.reading;
  return (
    <li data-kind={item.kind} data-checked={checked}>
      <input aria-label={'导入 ' + item.title} type="checkbox" checked={checked} onChange={toggle} />
      <details>
        <summary>
          <span>
            <small>
              <Icon size={13} />
              {kinds[item.kind]}
            </small>
            <b>{item.title}</b>
            <span className="fi-ref">
              {item.reference}
              {item.smiles.length ? ' · ' + item.smiles.length + ' 个结构' : ''}
            </span>
          </span>
          {r && (
            <strong>
              {metrics[r.metric]} {r.value}
              {r.unit === '%' ? '%' : ' ' + r.unit}
            </strong>
          )}
          <ChevronDown size={14} />
        </summary>
        <div className="fi-body">
          {!!item.keywords.length && (
            <div>
              {item.keywords.map((k) => (
                <span key={k}>{k}</span>
              ))}
            </div>
          )}
          {item.smiles.map((s) => (
            <code key={s}>{s}</code>
          ))}
          {item.text && <p>{item.text}</p>}
        </div>
      </details>
    </li>
  );
}

export function ImportDialog({ sources, onClose, onImport }: Props) {
  const file = useRef<HTMLInputElement>(null);
  const [kind, choose] = useState<Kind | ''>('');
  const [text, edit] = useState('');
  const [pending, setPending] = useState<Batch>(empty);
  const [skipped, skip] = useState<Set<string>>(new Set());
  const [drag, hover] = useState(false);
  const [busy, loading] = useState('');
  const closed = useRef(false);
  const reading = useRef(false);
  const signed = useRef(false);
  const preview = useRef<HTMLElement>(null);
  const prior = useRef(sources);
  prior.current = sources;
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
    };
  }, []);
  const entries = useMemo(() => batch(sources, [], pending), [sources, pending]);
  const selected = entries.sources.filter((s) => !skipped.has(s.id));
  const counts = (kind: Kind) => selected.filter((s) => s.kind === kind).length;
  const toggle = (id: string) =>
    skip((old) => {
      const next = new Set(old);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  function close() {
    closed.current = true;
    onClose();
  }
  function stage(rows: Batch) {
    if (closed.current) return;
    setPending((old) => batch(prior.current, old.sources, rows));
    if (window.matchMedia('(max-width:740px)').matches)
      requestAnimationFrame(() => preview.current?.scrollIntoView({ block: 'start' }));
  }
  async function files(all: File[]) {
    if (!all.length || reading.current) return;
    if (all.length > 500) {
      stage({ sources: [], errors: ['单次最多选择 500 个文件。'] });
      return;
    }
    reading.current = true;
    const rows = empty();
    let used = 0;
    try {
      for (const [i, f] of all.entries()) {
        if (closed.current) break;
        loading('本机解析 · ' + (i + 1) + ' / ' + all.length);
        try {
          const result = await read(f, kind || undefined);
          rows.errors.push(...result.errors.map((e) => f.name + ' · ' + e));
          const overflow = rows.sources.length + result.sources.length > 500;
          for (const s of result.sources) {
            used += size(s);
            if (used > maxTextBytes || rows.sources.length >= 500) break;
            rows.sources.push(s);
          }
          if (overflow || used > maxTextBytes || (rows.sources.length >= 500 && i + 1 < all.length)) {
            rows.errors.push('已达到 500 条或 3 MiB 正文限制，剩余资料未加入。');
            break;
          }
        } catch (e) {
          rows.errors.push(f.name + ' · ' + (e instanceof Error ? e.message : '文件无法读取。'));
        }
      }
      stage(rows);
    } finally {
      reading.current = false;
      if (!closed.current) loading('');
    }
  }
  function parse() {
    const result = parseSources(text, '粘贴的文本', kind || undefined);
    stage(result);
    if (!result.errors.length) edit('');
  }
  return (
    <Modal
      open
      onClose={close}
      className="ps-dialog fi-dialog"
      title="导入研究资料"
      description="本机解析并预览。只有确认导入后，选中资料才会加入当前资料库。"
    >
      <div className="fi-grid">
        <section className="fi-provide">
          <div className="fi-row">
            <label htmlFor="fi-kind">默认资料类型</label>
            <select
              id="fi-kind"
              aria-label="默认资料类型"
              disabled={!!busy}
              value={kind}
              onChange={(e) => choose(e.target.value as Kind | '')}
            >
              <option value="">自动识别</option>
              {Object.entries(kinds).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <input
            hidden
            aria-label="选择资料文件"
            type="file"
            ref={file}
            multiple
            accept=".json,.csv,.tsv,.txt,.ris,.pdf"
            disabled={!!busy}
            onChange={(e) => {
              void files(Array.from(e.target.files || []));
              e.target.value = '';
            }}
          />
          <button
            type="button"
            className="fi-drop"
            disabled={!!busy}
            onClick={() => file.current?.click()}
            data-over={drag}
            onDragOver={(e) => {
              e.preventDefault();
              hover(true);
            }}
            onDragLeave={() => hover(false)}
            onDrop={(e) => {
              e.preventDefault();
              hover(false);
              void files(Array.from(e.dataTransfer.files));
            }}
          >
            {busy ? <LoaderCircle className="fi-spin" size={27} /> : <UploadCloud size={28} />}
            <b>{busy || '选择文件或拖入此处'}</b>
            <small>JSON · CSV · TSV · TXT · RIS · 文字型 PDF</small>
          </button>
          <p>文档内的类型优先。单份文本最多 4 MiB，PDF 最多 15 MiB、200 页。扫描件请先做 OCR。</p>
          <div className="fi-row">
            <label htmlFor="fi-paste">
              <FileText size={15} />
              粘贴资料
            </label>
            <button type="button" className="fi-link" disabled={!text.trim() || !!busy} onClick={parse}>
              <ScanText size={14} />
              解析文本
            </button>
          </div>
          <textarea
            aria-label="粘贴资料"
            id="fi-paste"
            rows={5}
            autoComplete="off"
            spellCheck={false}
            value={text}
            disabled={!!busy}
            onChange={(e) => edit(e.target.value)}
            placeholder={
              '可粘贴正文、表格或带字段的记录\n标题：材料评价\n关键词：聚酯薄膜，尺寸稳定性\nSMILES：OCCO'
            }
          />
          <details className="fi-guidance">
            <summary>查看字段与单位</summary>
            <p>
              类型、标题、来源编号、摘要、关键词、SMILES、指标、数值、单位。缺少标题时采用文件名。多条文本用单独一行
              --- 分隔。
            </p>
            <p>
              每条最多一项读数。收率和纯度用 %，用时用 min，费用用
              CNY。仅结构化读数参与核对，不从正文猜测数值。请勿粘贴凭据。
            </p>
          </details>
          <div className="fi-tools">
            <button
              type="button"
              disabled={!!busy}
              onClick={() => stage({ sources: exampleSources, errors: [] })}
            >
              <Sparkles size={14} />
              载入示例
            </button>
            <button type="button" onClick={download}>
              <Download size={14} />
              下载示例
            </button>
          </div>
        </section>
        <section className="fi-preview" aria-label="导入预览" ref={preview}>
          <div className="fi-row">
            <b>导入预览</b>
            {entries.sources.length ? (
              <button
                className="fi-link"
                type="button"
                disabled={!!busy}
                onClick={() => {
                  setPending(empty());
                  skip(new Set());
                }}
              >
                清空预览
              </button>
            ) : (
              <small>尚未写入</small>
            )}
          </div>
          <div className="fi-counts">
            {(Object.keys(kinds) as Kind[]).map((k) => {
              const Icon = icons[k];
              return (
                <div key={k} data-kind={k}>
                  <span>
                    <Icon size={14} />
                    {kinds[k]}
                  </span>
                  <b>{counts(k)}</b>
                </div>
              );
            })}
          </div>
          {!!entries.errors.length && (
            <details className="fi-errors" open>
              <summary>
                <CircleAlert size={14} />
                {entries.errors.length} 项未加入
              </summary>
              <ul role="alert">
                {entries.errors.slice(0, 30).map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
                {entries.errors.length > 30 && <li>仅展示前 30 条原因。</li>}
              </ul>
            </details>
          )}
          {!entries.sources.length ? (
            <div className="fi-empty">
              <FolderInput size={33} strokeWidth={1.5} />
              <b>等待解析资料</b>
              <p>解析后可逐条核对出处、结构和实测值。已收录的来源会自动跳过。</p>
            </div>
          ) : (
            <>
              <div className="fi-row">
                <small>展开查看内容，取消勾选可跳过</small>
                <button
                  type="button"
                  className="fi-link"
                  onClick={() =>
                    skip(selected.length ? new Set(entries.sources.map((s) => s.id)) : new Set())
                  }
                >
                  {selected.length ? '全不选' : '全选'}
                </button>
              </div>
              <ul className="fi-records">
                {entries.sources.map((item) => (
                  <RecordView
                    key={item.id}
                    item={item}
                    checked={!skipped.has(item.id)}
                    toggle={() => toggle(item.id)}
                  />
                ))}
              </ul>
            </>
          )}
        </section>
      </div>
      <footer>
        <small role="status">
          <LockKeyhole size={13} />
          已有 {sources.length} 条 · 选中 {selected.length} 条 · 资料库上限 500 条 / 正文 3 MiB
        </small>
        <div className="fi-tools">
          <button className="ps-button" type="button" onClick={close}>
            取消
          </button>
          <button
            className="ps-button ps-primary"
            type="button"
            aria-label="确认导入"
            disabled={!!busy || !selected.length}
            onClick={() => {
              if (!signed.current && selected.length && !busy) {
                signed.current = true;
                onImport(selected);
              }
            }}
          >
            确认导入
            <ArrowRight size={14} />
          </button>
        </div>
      </footer>
    </Modal>
  );
}
