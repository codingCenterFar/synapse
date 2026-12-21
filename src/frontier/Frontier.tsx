import { useEffect, useLayoutEffect, useRef, useState, useMemo } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Download,
  FileBadge,
  FlaskConical,
  Fingerprint,
  GitBranch,
  History,
  Layers,
  Lightbulb,
  LoaderCircle,
  MessagesSquare,
  Network,
  Orbit,
  Pause,
  Pin,
  Play,
  Plus,
  RefreshCw,
  ScanLine,
  Search,
  Server,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useAssistant } from '../assistant/bridge';
import { MoleculeView } from '../components/MoleculeView';
import { Modal } from '../components/ui/Modal';
import { openLens, type LensTools } from '../research-lens/launch';
import { parseProgram } from '../parallel/program-intent';
import { openStudy } from '../parallel/entry';
import { nextBranch, reviewDesign } from './expedition';
import { arrange, empty, loadBook, locate, packageSelection, saveBook, snapshot, type Book } from './book';
import { analyze } from './analyst';
import { ImportDialog } from './ImportDialog';
import { FrontierTree } from './FrontierTree';
import { observations } from './feedback';
import type { Design, Discovery, Expansion, Finding, Focus, Mark, Marks, Source } from './types';
import '../parallel/parallel.css';
import './frontier.css';

const kinds = { paper: '文献', patent: '专利', experiment: '历史实验' };
const Icon = { paper: BookOpen, patent: FileBadge, experiment: FlaskConical };
const titles = { yield: '收率', purity: '纯度', duration: '时长', cost: '成本' };
const clock = (t: number) => new Date(t).toLocaleTimeString('zh-CN', { hour12: false });
const issue = (e: unknown) => (e instanceof Error ? e.message : '未能完成操作。');
const padded = (n: number) => String(n).padStart(2, '0');
const display = (s: Source) =>
  s.reading ? titles[s.reading.metric] + ' ' + s.reading.value + ' ' + s.reading.unit : s.reference;
const kindTabs = ['方向', '候选', '资料', '暂存'] as const;
type View = (typeof kindTabs)[number];
const IconMark = ({ id, marks }: { id: string; marks: Marks }) =>
  marks[id] === 'pin' ? <Pin size={13} /> : <ChevronRight size={14} />;

export default function Frontier({ onClose, design }: { onClose: () => void; design: (s: string) => void }) {
  const [book, put] = useState<Book>(empty),
    [ready, loaded] = useState(false);
  const [index, seek] = useState<number>(),
    [selected, pick] = useState<Focus>(),
    [tab, setTab] = useState<View>('方向');
  const [importing, dialog] = useState(false),
    [purging, purge] = useState(false),
    [query, search] = useState('');
  const [auto, confirmAuto] = useState(false);
  const [playing, play] = useState(false),
    [message, note] = useState(''),
    [busy, label] = useState('');
  const task = useRef<AbortController>(),
    details = useRef<HTMLElement>(null),
    main = useRef<HTMLElement>(null);
  const latest = book.frames.length - 1;
  const pos = index ?? latest,
    frame = book.frames[pos],
    past = pos !== latest;
  const marks = frame?.marks ?? {},
    expansions = frame?.expansions ?? [];
  const pending = book.sources.length - (book.frames.at(-1)?.count ?? 0);
  const sources = useMemo(() => book.sources.slice(0, frame?.count ?? 0), [book.sources, frame]);
  const findings = useMemo(() => (frame ? arrange(frame, frame.marks) : []), [frame]);
  const designs = findings.flatMap((f) => f.designs);
  const { finding, design: d } = locate(findings, selected);
  const source = sources.find((s) => s.id === selected?.id);
  const visible = !!source || !!finding;
  const linked = sources.filter((s) => (d ?? finding)?.sourceIds.includes(s.id));
  const checked = frame?.reviews.find((x) => x.id === d?.id && x.smiles === d?.smiles);
  const paused = book.paused || past || playing;
  const lock = !!busy || !ready || past || playing;
  const excluded = [...sources, ...(frame?.findings ?? []).flatMap((f) => [f, ...f.designs])].filter(
    (x) => marks[x.id] === 'exclude',
  );
  const covered = useMemo(() => sources.filter((s) => marks[s.id] !== 'exclude'), [sources, marks]);
  const counts = [findings.length, designs.length, covered.length, excluded.length];
  function select(next?: Focus) {
    pick(next);
    search('');
    if (details.current) details.current.scrollTop = 0;
  }
  function browse(next: View) {
    select();
    setTab(next);
  }
  function inspect(next: number) {
    seek(next === latest ? undefined : next);
    select();
    setTab('方向');
  }
  async function refresh() {
    try {
      const next = await loadBook();
      put(next);
      browse('方向');
      seek(undefined);
      loaded(true);
      note('');
    } catch {
      note('无法读取本机资料，请允许本网站使用浏览器存储。');
    }
  }
  useEffect(() => {
    void refresh();
    main.current?.focus({ preventScroll: true });
    return () => task.current?.abort();
  }, []);
  useEffect(() => {
    if (!playing) return;
    if (pos >= latest) {
      play(false);
      return;
    }
    const id = setTimeout(() => inspect(pos + 1), 1550);
    return () => clearTimeout(id);
  }, [playing, pos, latest]);
  async function work(text: string, fn: (signal: AbortSignal) => Promise<Book | void>) {
    if (task.current || !ready) return;
    const controller = new AbortController();
    task.current = controller;
    label(text);
    note('');
    try {
      const next = await fn(controller.signal);
      controller.signal.throwIfAborted();
      if (next) {
        const saved = await saveBook(next);
        put(saved);
        seek(undefined);
      }
    } catch (e) {
      note(controller.signal.aborted ? '操作已取消，保留原记录。' : issue(e));
    } finally {
      label('');
      task.current = undefined;
    }
  }
  async function update(next: Book, reason: string, signal: AbortSignal, flags = marks, chain = expansions) {
    const data = await analyze(next.sources, flags, signal, chain);
    signal.throwIfAborted();
    return snapshot(next, reason, flags, data, chain);
  }
  function ingest(rows: Source[]) {
    if (lock || !rows.length) return;
    if (task.current) return;
    dialog(false);
    browse('方向');
    void work('提取主题，核对结构与实验记录…', async (signal) => {
      const next = { ...book, sources: [...book.sources, ...rows] };
      if (next.paused) {
        const { validateSources } = await import('./import-data');
        validateSources(next.sources);
        return next;
      }
      return update(next, '导入 ' + rows.length + ' 条资料', signal);
    });
  }
  function toggle() {
    if (lock) return;
    void work('正在恢复资料分析…', async (signal) => {
      const next = { ...book, paused: !book.paused };
      if (!next.paused && pending) return update(next, '处理暂停期间的 ' + pending + ' 条资料', signal);
      return next;
    });
  }
  function flag(id: string, mark?: Mark) {
    if (lock || book.paused || !frame) return;
    const next = { ...marks };
    if (!mark || marks[id] === mark) delete next[id];
    else next[id] = mark;
    const item = [...sources, ...frame.findings.flatMap((f) => [f, ...f.designs])].find((x) => x.id === id);
    if (!item) return;
    if (next[id] === 'exclude') select();
    const reason =
      (next[id] === 'exclude'
        ? '暂存'
        : next[id] === 'pin'
          ? '优先'
          : marks[id] === 'exclude'
            ? '恢复'
            : '取消优先') +
      ' · ' +
      ('title' in item ? item.title : item.name);
    void work('重新核对资料关系…', (signal) => update(book, reason, signal, next));
  }
  function branch(f: Finding, parent: Design) {
    if (lock || paused) return;
    const step: Expansion = { finding: f.id, parent: parent.id };
    void work('检查新的分子图与重复结构…', async (signal) => {
      const next = await update(book, '继续衍生 · ' + parent.name, signal, marks, [...expansions, step]);
      const children = next.frames
        .at(-1)
        ?.findings.find((x) => x.id === f.id)
        ?.designs.filter((x) => x.derivedFrom === parent.id);
      if (!children?.length) throw Error('没有通过校验的衍生结构，未增加代次。');
      return next;
    });
  }
  function launch(f: Finding, item?: Design, budget = '') {
    if (lock || paused) return;
    openLens({
      station: true,
      selection: packageSelection(sources, marks, expansions, f, item),
      programText: budget,
    });
  }
  function probe(items: Design[]) {
    if (!frame || lock || paused || !items.length) return;
    void work('准备本机逆合成复核…', async (signal) => {
      const done = frame.reviews.filter((r) => !items.some((x) => x.id === r.id));
      let failed = 0;
      for (const [i, item] of items.entries()) {
        signal.throwIfAborted();
        label('本机路线复核 · ' + (i + 1) + ' / ' + items.length + '　' + item.name);
        try {
          done.push(await reviewDesign(item, signal));
        } catch {
          signal.throwIfAborted();
          failed++;
          const prev = frame.reviews.find((x) => x.id === item.id);
          if (prev) done.push(prev);
        }
      }
      if (failed === items.length) throw Error('本机模型没有返回可核对的路线，请检查推理服务或换一个结构。');
      if (failed) note(failed + ' 个候选未返回可核对的结果，已保留之前的记录。');
      return snapshot(
        book,
        '本机复核 ' + (items.length - failed) + ' 个候选',
        marks,
        frame,
        expansions,
        done,
      );
    });
  }
  const plans = findings.filter((f) => f.designs.length).slice(0, 3);
  const pathToParent = d?.derivedFrom && finding?.designs.find((x) => x.id === d.derivedFrom);
  function runAuto() {
    confirmAuto(false);
    if (lock || paused || !plans.length) return;
    void work('准备自主推演…', async (signal) => {
      let current = book,
        checked = 0,
        added = 0,
        failed = 0;
      const tried = new Set<string>();
      for (const gen of [1, 2])
        for (const selected of plans) {
          const snap = current.frames.at(-1)!;
          if (snap.expansions.length >= 20) break;
          const f = arrange(snap, snap.marks).find((x) => x.id === selected.id);
          if (!f) continue;
          const parent = nextBranch(f, snap.marks, snap.reviews, tried, gen);
          if (!parent) continue;
          tried.add(parent.id);
          select({ kind: 'design', id: parent.id });
          label(f.title + ' · 第 ' + gen + ' 代 · 复核 ' + parent.name);
          let result = snap.reviews.find((r) => r.id === parent.id && r.smiles === parent.smiles);
          if (!result)
            try {
              result = await reviewDesign(parent, signal);
            } catch {
              signal.throwIfAborted();
              failed++;
              continue;
            }
          checked++;
          let chain = snap.expansions,
            data: Discovery = snap,
            n = 0;
          if (result.solved > 0) {
            const candidate = [...chain, { finding: f.id, parent: parent.id }];
            data = await analyze(current.sources, snap.marks, signal, candidate);
            n =
              data.findings.find((x) => x.id === f.id)?.designs.filter((x) => x.derivedFrom === parent.id)
                .length ?? 0;
            if (n) chain = candidate;
          }
          signal.throwIfAborted();
          const why = f.title + ' · 模型标记可解 ' + result.solved + ' 条路线 · 新增 ' + n + ' 个设计';
          const reviews = [...snap.reviews.filter((x) => x.id !== result!.id), result];
          current = await saveBook(snapshot(current, why, snap.marks, data, chain, reviews));
          put(current);
          added += n;
          label(why);
          await new Promise((done) => setTimeout(done, 900));
          signal.throwIfAborted();
        }
      note(
        '自主推演完成 · 复核 ' +
          checked +
          ' 个候选，新增 ' +
          added +
          ' 个结构' +
          (failed ? '，' + failed + ' 项未取得模型结果' : '') +
          '。未创建实验。',
      );
    });
  }
  function sync(manual = false) {
    if (!book.links.length || lock || paused || importing || purging || auto) return;
    void work('核对已关联实验…', async (signal) => {
      const rows = await observations(book);
      if (!rows.length) {
        if (manual) note('没有新增的已核对实验结果。');
        return;
      }
      return update(
        { ...book, sources: [...book.sources, ...rows] },
        '值守台回传 ' + rows.length + ' 项结果',
        signal,
      );
    });
  }
  useEffect(() => {
    if (!ready || !book.links.length || lock || paused || importing || purging || auto) return;
    const timer = setInterval(() => {
      if (!document.hidden) sync();
    }, 30000);
    return () => clearInterval(timer);
  }, [book, ready, paused, lock, importing, purging, auto]);
  function backup() {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(book.sources, null, 2)], { type: 'application/json' }),
    );
    const a = document.createElement('a');
    a.href = url;
    a.download = 'synapse-sources-' + Date.now() + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  useLayoutEffect(() => {
    const answer = (q: string) => {
      let text =
        (past ? '历史版本 · ' : '') +
        covered.length +
        ' 条有效资料，' +
        findings.length +
        ' 个方向，' +
        designs.length +
        ' 个计算候选。';
      if (/来源|文献|历史|专利|实测/.test(q))
        text +=
          '\n' +
          (source ? [source] : finding ? linked : covered)
            .slice(0, 10)
            .map((s) => kinds[s.kind] + ' · ' + s.title + ' · ' + display(s))
            .join('\n');
      else if (d)
        text +=
          '\n' +
          [
            d.name,
            d.change,
            d.basis,
            '来源母体 ' + d.parent,
            checked ? checked.model + ' 返回 ' + checked.routes + ' 条路线' : '尚未复核路线',
          ].join('\n');
      else
        text +=
          '\n' +
          (finding ? [finding] : findings.slice(0, 5))
            .map((f) => f.title + '　' + f.hypothesis + ' ' + f.basis)
            .join('\n');
      return {
        title: source?.title ?? d?.name ?? finding?.title ?? '自主发现',
        text: !sources.length
          ? '请先导入研究资料。可使用 PDF 文本、CSV 或 JSON。'
          : text + '\n设计分用于排序，未证明实验性能或全球新颖性。',
      };
    };
    const tools: LensTools = {
      key: 'frontier-' + pos + '-' + selected?.id,
      title: '自主发现',
      context: '仅在本机处理导入资料。',
      hint: '问研究依据，或说「优先当前候选」',
      suggestions: ['有哪些新方向？', '当前假设有哪些来源？', '候选为什么入选？'],
      answer,
      submit: answer,
      execute: () => '请在自主发现面板操作。',
      campaignCommand: (text) => {
        const q = text
          .replace(/\s+/g, '')
          .replace(/^请/, '')
          .replace(/[。！!]$/, '');
        if (/预算|经费/.test(q)) {
          const plan = parseProgram(q);
          if (
            !('problem' in plan) &&
            plan.suggested &&
            plan.maxRounds === undefined &&
            plan.maxProjects === undefined
          ) {
            const match = findings.filter((f) => f.title.replace(/\s+/g, '') === plan.topic);
            if (match.length === 1 && match[0].designs.length && !lock && !paused) {
              launch(match[0], undefined, String(plan.budgetCents / 100));
              return true;
            }
          }
        }
        if (/^(打开)?导入(资料|研究资料)$/.test(q) && !lock) dialog(true);
        else if ((q === '暂停发现' && !book.paused) || (q === '继续发现' && book.paused)) toggle();
        else if (q === '自主推演' && !lock && !paused && plans.length) confirmAuto(true);
        else if (q === '继续衍生' && finding && d) branch(finding, d);
        else if (selected && /^(优先|暂存|取消优先)(当前|这个)?(方向|候选|来源|分子)$/.test(q))
          flag(selected.id, q.startsWith('暂存') ? 'exclude' : q.startsWith('取消') ? undefined : 'pin');
        else if (/^查看(候选|资料|方向|暂存)$/.test(q)) browse(q.slice(2) as View);
        else return false;
        return true;
      },
    };
    useAssistant.setState({ lens: tools });
    return () => {
      if (useAssistant.getState().lens === tools) useAssistant.setState({ lens: undefined });
    };
  });
  const match = (...values: string[]) =>
    !query.trim() || values.join(' ').toLowerCase().includes(query.trim().toLowerCase());
  const row = (s: Source) => {
    const I = Icon[s.kind];
    return (
      <button
        className="uf-row"
        key={s.id}
        data-type={s.kind}
        onClick={() => select({ kind: 'source', id: s.id })}
      >
        <i>
          <I size={16} />
        </i>
        <span>
          <b>{s.title}</b>
          <small>
            {kinds[s.kind]} · {display(s)}
          </small>
        </span>
        <IconMark marks={marks} id={s.id} />
      </button>
    );
  };
  const topic = (f: Finding, i: number) => (
    <button className="uf-row uf-topic" key={f.id} onClick={() => select({ kind: 'finding', id: f.id })}>
      <i>{padded(i + 1)}</i>
      <span>
        <b>{f.title}</b>
        <small>
          {f.sourceIds.length} 条来源　{f.designs.length} 个候选
        </small>
        <em>{f.hypothesis}</em>
      </span>
      <IconMark marks={marks} id={f.id} />
    </button>
  );
  const molecule = (item: Design) => {
    const review = frame?.reviews.find((r) => r.id === item.id && r.smiles === item.smiles);
    return (
      <button
        className="uf-row uf-design"
        key={item.id}
        onClick={() => select({ kind: 'design', id: item.id })}
      >
        <MoleculeView smiles={item.smiles} width={68} height={50} />
        <span>
          <b>{item.name}</b>
          <small>
            {review
              ? '本机复核 · ' + review.routes + ' 条路线'
              : '第 ' + (item.generation ?? 1) + ' 代 · ' + item.change}
          </small>
        </span>
        <strong>{item.score}</strong>
        <IconMark id={item.id} marks={marks} />
      </button>
    );
  };
  const shown =
    tab === '方向'
      ? findings.filter((f) => match(f.title, ...f.terms, f.hypothesis)).map(topic)
      : tab === '候选'
        ? designs.filter((x) => match(x.name, x.smiles, x.change)).map(molecule)
        : tab === '资料'
          ? covered.filter((s) => match(s.title, s.reference, s.text, ...s.keywords, ...s.smiles)).map(row)
          : excluded.map((item) => (
              <button
                key={item.id}
                className="uf-row"
                disabled={paused || lock}
                onClick={() => flag(item.id)}
              >
                <RefreshCw size={14} />
                <span>
                  <b>{'title' in item ? item.title : item.name}</b>
                  <small>点击恢复到分析范围</small>
                </span>
              </button>
            ));
  const child = d && finding?.designs.filter((x) => x.derivedFrom === d.id);
  const publication = !!book.sources.length && book.sources.every((s) => s.reference.startsWith('DEMO-'));
  return (
    <main className="studio-main lens-host ps-host" ref={main} aria-label="自主发现" tabIndex={-1}>
      <div className="ps-shell uf-shell">
        <header className="uf-top">
          <button className="ps-button" onClick={onClose} aria-label="返回科研空间">
            <ArrowLeft size={16} />
          </button>
          <h1>自主发现</h1>
          <span className="uf-sync" data-dim={paused}>
            <i />
            {past
              ? '历史回看'
              : book.paused
                ? '已暂停'
                : busy
                  ? '计算中'
                  : publication
                    ? '示例资料'
                    : '本机资料库'}
          </span>
          <div className="uf-buttons">
            <button className="ps-button" disabled={!!busy} onClick={()=>openLens({seminar:true})}><Network size={15}/>持续研讨</button>
            <button className="ps-button" onClick={() => useAssistant.getState().show()}>
              <MessagesSquare size={15} />
              问助理
            </button>
            <button className="ps-button" onClick={() => openLens({ station: true })}>
              <Server size={15} />
              值守台
            </button>
            {ready && book.sources.length > 0 && (
              <button className="ps-button" disabled={lock} onClick={toggle}>
                {book.paused ? <Play size={14} /> : <Pause size={14} />}
                {book.paused ? '继续发现' : '暂停发现'}
              </button>
            )}
            <button className="ps-button ps-primary" disabled={lock} onClick={() => dialog(true)}>
              <Upload size={15} />
              导入资料
            </button>
          </div>
        </header>
        {(message || busy) && (
          <div className="uf-note" role="status">
            {busy ? <LoaderCircle className="uf-spin" size={16} /> : <CircleAlert size={16} />}
            <span>{busy || message}</span>
            {busy ? (
              <button onClick={() => task.current?.abort()}>取消</button>
            ) : (
              <>
                {/读取|另一窗口/.test(message) && <button onClick={refresh}>重新读取</button>}
                <button onClick={() => note('')} aria-label="关闭消息">
                  <X size={15} />
                </button>
              </>
            )}
          </div>
        )}
        {pending > 0 && <div className="uf-note">{pending} 条新增资料等待分析。继续发现后合并。</div>}
        <div className="uf-work">
          <section className="uf-map">
            <div className="uf-world">
              <FrontierTree
                sources={covered}
                findings={findings}
                marks={marks}
                fresh={frame?.fresh ?? []}
                selected={visible ? selected : undefined}
                onSelect={select}
                paused={book.paused}
              />
              {!sources.length && (
                <div className="uf-intro">
                  <div className="uf-orbit">
                    <Orbit size={35} />
                  </div>
                  <small>本机分析 · 资料驱动</small>
                  <h2>从一组资料开始</h2>
                  <p>
                    汇集文献、专利和历史实验，探索新的研究方向。
                    <br />
                    沿着每个假设，追溯候选分子的设计依据。
                  </p>
                  <button className="ps-button ps-primary" disabled={lock} onClick={() => dialog(true)}>
                    <Plus size={17} />
                    添加研究资料
                  </button>
                  <small>PDF 文本 · CSV · JSON · 纯文本</small>
                </div>
              )}
            </div>
            <div className="uf-history">
              <div>
                <span>
                  <History size={14} />
                  {past ? '历史版本' : '生长记录'}
                </span>
                <b>{frame?.reason ?? '等待首批资料'}</b>
                <time>{frame && clock(frame.at)}</time>
              </div>
              <div>
                <button
                  className="ps-button"
                  aria-label={playing ? '暂停回放' : '回放生长过程'}
                  disabled={latest < 1}
                  onClick={() => {
                    if (!playing && pos === latest) inspect(0);
                    play(!playing);
                  }}
                >
                  {playing ? <Pause size={14} /> : <Play size={14} />}
                </button>
                <button
                  disabled={pos <= 0}
                  onClick={() => {
                    play(false);
                    inspect(pos - 1);
                  }}
                  aria-label="上一版"
                >
                  <ChevronLeft size={15} />
                </button>
                <input
                  type="range"
                  min={0}
                  max={Math.max(1, latest)}
                  value={Math.max(0, pos)}
                  disabled={latest < 1}
                  onChange={(e) => {
                    play(false);
                    inspect(+e.target.value);
                  }}
                  aria-label="发现时间轴"
                  aria-valuetext={frame?.reason}
                />
                <button
                  aria-label="下一版"
                  disabled={!past}
                  onClick={() => {
                    play(false);
                    inspect(pos + 1);
                  }}
                >
                  <ChevronRight size={15} />
                </button>
                <small>
                  {pos + 1} / {latest + 1}
                </small>
                <button
                  className="ps-button"
                  disabled={!past}
                  onClick={() => {
                    play(false);
                    inspect(latest);
                  }}
                >
                  最新
                </button>
              </div>
            </div>
          </section>
          <aside className="uf-inspector" ref={details} aria-label="发现详情">
            {!visible ? (
              <>
                <div className="uf-head">
                  <b>
                    <Sparkles size={16} />
                    发现记录
                  </b>
                  <small>{frame?.fresh.length ? '新增 ' + frame.fresh.length + ' 个节点' : '离线分析'}</small>
                </div>
                <nav aria-label="浏览资料与发现">
                  {kindTabs.map((title, i) => (
                    <button key={title} aria-pressed={tab === title} onClick={() => browse(title)}>
                      <b>{counts[i]}</b>
                      {title}
                    </button>
                  ))}
                </nav>
                {frame?.warnings.map((w, i) => (
                  <p className="uf-warning" key={i}>
                    {w}
                  </p>
                ))}
                {!!sources.length && tab !== '暂存' && (
                  <label className="uf-search">
                    <Search size={15} />
                    <input
                      placeholder={'搜索' + tab}
                      aria-label={'搜索' + tab}
                      value={query}
                      onChange={(e) => search(e.target.value)}
                    />
                  </label>
                )}
                {shown.length ? (
                  shown
                ) : !sources.length ? (
                  <div className="uf-empty">
                    {(
                      [
                        [BookOpen, '文献与专利', '提取主题、结构和来源编号'],
                        [FlaskConical, '历史实验', '按指标和单位比较历史记录'],
                        [Lightbulb, '可验证假设', '沿着证据链查看假设与局限'],
                        [Fingerprint, '候选结构', '从已有结构衍生，去重并筛选'],
                      ] as const
                    ).map(([I, n, t]) => (
                      <div key={n}>
                        <i>
                          <I size={16} />
                        </i>
                        <span>
                          <b>{n}</b>
                          <p>{t}</p>
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p>{tab === '暂存' ? '暂存后的节点不再参与分析，可随时恢复。' : '暂无匹配记录。'}</p>
                )}
                {tab === '方向' && !!plans.length && (
                  <div className="uf-auto">
                    <div className="uf-head">
                      <b>
                        <Network size={15} />
                        自主推演
                      </b>
                      <small>仅本机模型</small>
                    </div>
                    <p>沿 {plans.length} 个方向比较结构。仅在模型找到可解路线时衍生下一代。</p>
                    <button
                      className="ps-button"
                      onClick={() => confirmAuto(true)}
                      disabled={lock || paused || expansions.length >= 20}
                    >
                      设置推演范围
                      <ArrowRight size={14} />
                    </button>
                  </div>
                )}
                {tab === '候选' && designs.length > 0 && (
                  <button
                    className="ps-button"
                    disabled={paused || lock}
                    onClick={() => probe(designs.slice(0, 6))}
                  >
                    <ScanLine size={15} />
                    本机复核前 {Math.min(designs.length, 6)} 个候选
                  </button>
                )}
              </>
            ) : (
              <>
                <button className="uf-link" onClick={() => select()}>
                  <ChevronLeft size={15} />
                  发现记录
                </button>
                <div className="uf-head">
                  <b>{source ? kinds[source.kind] : d ? '计算候选' : '研究假设'}</b>
                  <small>{selected && frame.fresh.includes(selected.id) ? '本次新增' : '已收录'}</small>
                </div>
                <h2>{source?.title ?? d?.name ?? finding?.title}</h2>
                {selected && (
                  <div className="uf-line">
                    <button
                      className="ps-button"
                      disabled={lock || paused}
                      aria-pressed={marks[selected.id] === 'pin'}
                      onClick={() => flag(selected.id, 'pin')}
                    >
                      <Pin size={13} />
                      {marks[selected.id] === 'pin' ? '取消优先' : '设为优先'}
                    </button>
                    <button
                      className="ps-button"
                      disabled={lock || paused}
                      onClick={() => flag(selected.id, 'exclude')}
                    >
                      <Layers size={13} />
                      暂存并排除
                    </button>
                  </div>
                )}
                {source ? (
                  <>
                    <code>{source.reference}</code>
                    {source.reading && <strong className="uf-number">{display(source)}</strong>}
                    <p>{source.keywords.join(' · ')}</p>
                    {source.smiles.slice(0, 6).map((s) => (
                      <div className="uf-structure" key={s}>
                        <MoleculeView smiles={s} width={212} height={104} />
                        <code>{s}</code>
                      </div>
                    ))}
                    <details>
                      <summary>查看导入原文</summary>
                      <p className="uf-text">{source.text || '该来源没有提供正文。'}</p>
                    </details>
                    {findings.filter((f) => f.sourceIds.includes(source.id)).map(topic)}
                  </>
                ) : (
                  finding && (
                    <>
                      {d ? (
                        <>
                          <div className="uf-structure">
                            <div>
                              <MoleculeView smiles={d.parent} width={125} height={89} />
                              <ArrowRight size={15} />
                              <MoleculeView smiles={d.smiles} width={125} height={89} />
                            </div>
                            <p>母体　→　第 {d.generation ?? 1} 代设计</p>
                            <code>{d.smiles}</code>
                          </div>
                          <div className="uf-head">
                            <b>{d.change}</b>
                            <strong className="uf-number">
                              {d.score}
                              <small> 分</small>
                            </strong>
                          </div>
                          <p>{d.basis}</p>
                          <p>仅与本资料集去重，未验证实验性能或全球新颖性。</p>
                          {checked && (
                            <div className="uf-result">
                              <b>
                                {checked.model} · {checked.routes} 条路线
                              </b>
                              <p>
                                模型标记可解 {checked.solved} 条 · {clock(checked.at)}
                              </p>
                            </div>
                          )}
                          <div className="uf-line">
                            <button
                              className="ps-button ps-primary"
                              onClick={() => probe([d])}
                              disabled={lock || paused}
                            >
                              <ScanLine size={14} />
                              本机复核
                            </button>
                            {(d.generation ?? 1) < 3 && (
                              <button
                                className="ps-button"
                                disabled={lock || paused || !!child?.length}
                                onClick={() => branch(finding, d)}
                              >
                                <GitBranch size={14} />
                                {child?.length ? '已衍生 ' + child.length + ' 个' : '继续衍生'}
                              </button>
                            )}
                            <button className="ps-button" onClick={() => design(d.smiles)}>
                              进入分子设计
                            </button>
                            <button
                              className="ps-button"
                              onClick={() =>
                                openStudy({
                                  text: '研究 SMILES ' + d.smiles,
                                  target: d.smiles,
                                  source: 'local',
                                  start: false,
                                })
                              }
                            >
                              多分支研究
                            </button>
                          </div>
                          <button
                            className="ps-button"
                            disabled={paused || lock}
                            onClick={() => launch(finding, d)}
                          >
                            申请单项立项
                            <ArrowUpRight size={15} />
                          </button>
                          <button
                            className="uf-link"
                            onClick={() => select({ kind: 'finding', id: finding.id })}
                          >
                            所属方向 · {finding.title}
                            <ChevronRight size={14} />
                          </button>
                          {pathToParent && (
                            <button
                              className="uf-link"
                              onClick={() => select({ kind: 'design', id: pathToParent.id })}
                            >
                              上一代 · {pathToParent.name}
                              <ChevronRight size={14} />
                            </button>
                          )}
                          {child?.map(molecule)}
                        </>
                      ) : (
                        <>
                          <div className="uf-statement">
                            <Lightbulb size={16} />
                            <span>{finding.hypothesis}</span>
                          </div>
                          <p>{finding.basis}</p>
                          <p>{finding.terms.join(' · ')}</p>
                          {finding.designs.length > 0 && (
                            <button
                              className="ps-button ps-primary"
                              disabled={lock || paused}
                              onClick={() => launch(finding)}
                            >
                              按此方向立项
                              <ArrowUpRight size={15} />
                            </button>
                          )}
                          <div className="uf-head">
                            <b>结构候选 · {finding.designs.length}</b>
                            <small>预筛分</small>
                          </div>
                          {finding.designs.map(molecule)}
                        </>
                      )}
                      <div className="uf-head">
                        <b>关联来源 · {linked.length}</b>
                      </div>
                      {linked.map(row)}
                    </>
                  )
                )}
              </>
            )}
            <footer>
              <p>
                <ShieldCheck size={14} />
                资料保存在此浏览器。仅确认立项后将资料交给本站复算，路线复核只发送结构。
              </p>
              {!!book.links.length && (
                <button disabled={lock || paused} className="uf-link" onClick={() => sync(true)}>
                  <RefreshCw size={14} />
                  同步 {book.links.length} 个方向的实验记录
                </button>
              )}
              {!!book.sources.length && (
                <div className="uf-line">
                  <button className="uf-link" onClick={backup}>
                    <Download size={13} />
                    导出资料
                  </button>
                  <button className="uf-link" disabled={lock} onClick={() => purge(true)}>
                    <Trash2 size={13} />
                    清空本机库
                  </button>
                </div>
              )}
            </footer>
          </aside>
        </div>
      </div>
      {importing && <ImportDialog sources={book.sources} onClose={() => dialog(false)} onImport={ingest} />}
      {auto && (
        <Modal open title="自主推演" className="ps-dialog uf-confirm" onClose={() => confirmAuto(false)}>
          <p>
            优先分析前 {plans.length}{' '}
            个方向。每个方向每代复核一个候选，先看优先标记，再比较预筛分。模型标记可解时，尝试生成最多 4
            个衍生结构。
          </p>
          <div className="uf-scope">
            {plans.map((f) => (
              <span key={f.id}>
                <Network size={15} />
                {f.title}
              </span>
            ))}
          </div>
          <p>
            本次最多调用本机模型 {plans.length * 2}{' '}
            次，最深至第三代。只发送候选结构，不建实验，也不消耗值守额度。取消或离开页面即停止，已完成的记录会保留。
          </p>
          <div className="uf-line">
            <button className="ps-button" onClick={() => confirmAuto(false)}>
              取消
            </button>
            <button className="ps-button ps-primary" onClick={runAuto}>
              开始自主推演
            </button>
          </div>
        </Modal>
      )}
      {purging && (
        <Modal open title="清空本机资料库" className="ps-dialog uf-confirm" onClose={() => purge(false)}>
          <p>清空本浏览器的来源、设计、回放和回传关联。已授权的值守项目仍会运行。此操作无法撤销。</p>
          <div className="uf-line">
            <button className="ps-button" onClick={() => purge(false)}>
              取消
            </button>
            <button
              className="ps-button"
              onClick={() => {
                purge(false);
                browse('方向');
                void work('清空本机记录…', async () => ({ ...empty(), revision: book.revision }));
              }}
            >
              确认清空
            </button>
          </div>
        </Modal>
      )}
    </main>
  );
}
