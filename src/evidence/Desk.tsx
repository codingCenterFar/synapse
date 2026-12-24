import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import {
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  FlaskConical,
  Layers,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  X,
} from 'lucide-react';
import EvidenceTheater from '../lab/EvidenceTheater';
import { copyText } from '../lib/http-compat';
import type { ConditionRole, EvidenceBundle, StepEvidence } from './types';
import type { WorkflowDocument } from '../workflow/types';
import { readEvidence } from './record';
import './desk.css';

const labels: Record<ConditionRole, string> = { solvent: '溶剂', catalyst: '催化剂', reagent: '试剂' };
const topics: Record<string, string> = {
  esterification: '酯化',
  'ester hydrolysis': '酯水解',
  'amide bond formation': '酰胺键形成',
  'amide hydrolysis': '酰胺水解',
  'ether synthesis': '醚合成',
  'alcohol oxidation': '醇氧化',
  'aldehyde oxidation': '醛氧化',
  'carbonyl reduction': '羰基还原',
  'reductive amination': '还原胺化',
  'cross coupling': '交叉偶联',
  alkylation: '烷基化',
  deprotection: '脱保护',
  'ester reduction': '酯还原',
  transesterification: '酯交换',
  hydrogenation: '氢化',
  'Suzuki coupling': 'Suzuki 偶联',
  acetylation: '乙酰化',
  'ether cleavage': '醚键断裂',
  'organic reaction conditions': '反应类型待确认',
};
const format = (i: number) => String(i + 1).padStart(2, '0');
const humanTopic = (s: StepEvidence) => topics[s.topic] ?? s.topic;
const exact = (s: StepEvidence) => s.patents.filter((p) => p.match === 'exact').length;
const count = (s: StepEvidence) => s.patents.length;
const tone = (s: StepEvidence) => (exact(s) ? '相同结构记录' : count(s) ? '类似反应' : '无匹配记录');

function endOfStep(index: number, count: number, automatic: boolean, continuous: boolean) {
  if ((automatic || continuous) && index + 1 < count) return 'next';
  return automatic ? 'finish' : 'pause';
}

// Automatic playback advances the research task. The independent reader
// stops at the end of each step unless the user explicitly opts into autoplay.
function playbackPosition(start: number, elapsed: number, duration: number, reduced: boolean) {
  const position = Math.min(1, start + Math.max(0, elapsed) / duration);
  return reduced ? Math.max(start, Math.floor(position * 4) / 4) : position;
}

function useReducedMotion() {
  const [reduced, setReduced] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    const change = () => setReduced(media.matches);
    change();
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);
  return reduced;
}

interface PlayerProps {
  bundle: EvidenceBundle;
  index: number;
  setIndex: (index: number) => void;
  playing: boolean;
  onRun: (play: boolean) => void;
  onFinish?: () => void;
  fast?: boolean;
}
function Player({ bundle, index, setIndex, playing, onRun, onFinish, fast }: PlayerProps) {
  const reduced = useReducedMotion();
  const [continuous, setContinuous] = useState(false);
  const [rate, setRate] = useState(1);
  const length = bundle.steps.length;
  const automatic = !!onFinish;
  const duration = automatic ? Math.min(4400, 11000 / length) / (fast ? 4 : 1) : 9000 / rate;
  const [position, seek] = useState(0);
  const step = useRef(index);
  // Share the same cursor between the canvas, progress bar, and keyboard.
  // Never render the previous reaction's last frame on the next reaction.
  const value = step.current === index ? position : 0;
  const current = useRef({ setIndex, onRun, onFinish, value });
  useLayoutEffect(() => {
    current.current = { setIndex, onRun, onFinish, value };
    if (step.current !== index) {
      step.current = index;
      seek(0);
    }
  });
  function run(next: boolean) {
    if (next && value >= 1) {
      if (index === length - 1) setIndex(0);
      seek(0);
    }
    onRun(next);
  }
  function jump(i: number) {
    onRun(false);
    setIndex(i);
  }
  function scrub(t: number) {
    onRun(false);
    seek(Math.min(1, Math.max(0, t)));
  }

  useLayoutEffect(() => {
    if (!playing) return;
    const start = current.current.value;
    const since = performance.now();
    let raf = 0,
      timer = 0;
    function tick() {
      if (document.hidden) return;
      const elapsed = performance.now() - since;
      const t = playbackPosition(start, elapsed, duration, reduced);
      seek(t);
      if (t >= 1) {
        const action = endOfStep(index, length, automatic, continuous);
        if (action === 'next') current.current.setIndex(index + 1);
        else if (action === 'finish') current.current.onFinish?.();
        else current.current.onRun(false);
        return;
      }
      if (reduced) {
        const next = (Math.floor(t * 4) + 1) / 4;
        timer = window.setTimeout(tick, Math.max(1, Math.ceil((next - start) * duration - elapsed)));
      } else raf = requestAnimationFrame(tick);
    }
    const hide = () => {
      if (document.hidden) current.current.onRun(false);
    };
    document.addEventListener('visibilitychange', hide);
    if (document.hidden) hide();
    else raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [playing, index, length, duration, automatic, continuous, reduced]);

  const playTitle = playing
    ? '暂停演示'
    : value >= 1
      ? index === length - 1
        ? '从第一步重播'
        : '重播本步'
      : '播放演示';
  return (
    <div className="ev-player">
      <div
        className="ev-window"
        onPointerDownCapture={(e) => {
          if (playing && e.target instanceof HTMLCanvasElement) onRun(false);
        }}
        onKeyDownCapture={(e) => {
          if (playing && e.key === 'Enter') onRun(false);
        }}
      >
        <EvidenceTheater
          progress={value}
          stepIndex={index}
          playing={playing}
          onSeek={scrub}
          onPlayingChange={run}
        />
      </div>
      <div className="ev-scrub">
        <button aria-label="上一反应" disabled={index === 0} onClick={() => jump(index - 1)}>
          <ChevronLeft />
        </button>
        <button
          className="ev-play"
          title={playTitle}
          aria-label={playing ? '暂停演示' : '播放演示'}
          onClick={() => run(!playing)}
        >
          {playing ? <Pause /> : value >= 1 ? <RotateCcw /> : <Play />}
        </button>
        <button aria-label="下一反应" disabled={index === length - 1} onClick={() => jump(index + 1)}>
          <ChevronRight />
        </button>
        <input
          type="range"
          min={0}
          max={1000}
          value={Math.round(value * 1000)}
          aria-label="演示进度"
          aria-valuetext={'第 ' + (index + 1) + ' 步 · ' + Math.round(value * 100) + '%'}
          style={{ '--ev-fill': value * 100 + '%' } as CSSProperties}
          onPointerDown={() => {
            if (playing) onRun(false);
          }}
          onChange={(e) => scrub(e.currentTarget.valueAsNumber / 1000)}
        />
        <span>
          {format(index)} / {format(length - 1)}
        </span>
        {!automatic && length > 1 && (
          <button
            className="ev-continuous"
            title={continuous ? '切换到单步播放' : '开启连续播放'}
            aria-label="连续播放"
            aria-pressed={continuous}
            onClick={() => setContinuous(!continuous)}
          >
            {continuous ? '连播' : '单步'}
          </button>
        )}
        {!automatic && (
          <button
            aria-label="演示速度"
            title={'当前 ' + rate + ' 倍速，点击切换'}
            onClick={() => setRate(rate === 1 ? 2 : rate === 2 ? 0.5 : 1)}
          >
            {rate}×
          </button>
        )}
      </div>
    </div>
  );
}

function Sources({ id, label }: { id: string; label: '专利号' | 'DOI' }) {
  const [result, setResult] = useState<'copied' | 'manual'>();
  const timer = useRef<number>();
  const manual = useRef<HTMLInputElement>(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  useLayoutEffect(() => {
    if (result === 'manual') {
      manual.current?.focus({ preventScroll: true });
      manual.current?.select();
    }
  }, [result]);
  return (
    <div className="ev-copy">
      <small>{label}</small>
      <button
        className="ev-source"
        title={'复制' + label}
        aria-label={'复制 ' + id}
        onClick={async () => {
          clearTimeout(timer.current);
          try {
            await copyText(id);
            setResult('copied');
            timer.current = window.setTimeout(() => setResult(undefined), 1700);
          } catch {
            setResult('manual');
            manual.current?.select();
          }
        }}
      >
        <span>{id}</span>
        {result === 'copied' ? <Check /> : <Copy />}
      </button>
      <span role="status">
        {result === 'copied' ? '已复制' : result === 'manual' ? '请手动复制所选编号' : ''}
      </span>
      {result === 'manual' && (
        <input
          readOnly
          value={id}
          aria-label={'手动复制' + label}
          ref={manual}
          onFocus={(e) => e.currentTarget.select()}
        />
      )}
    </div>
  );
}

type EvidenceTab = 'plan' | 'patents' | 'papers';
function Detail({
  s,
  tab,
  setTab,
  onRead,
}: {
  s: StepEvidence;
  tab: EvidenceTab;
  setTab: (tab: EvidenceTab) => void;
  onRead: () => void;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [filter, setFilter] = useState('');
  const scroll = useRef<HTMLDivElement>(null);
  const go = (name: EvidenceTab, ids: string[] = [], from = '') => {
    onRead();
    setTab(name);
    setSelected(ids);
    setFilter(from);
    if (scroll.current) scroll.current.scrollTop = 0;
    if (ids.length || selected.length) scroll.current?.focus({ preventScroll: true });
  };
  const patents = selected.length ? s.patents.filter((p) => selected.includes(p.id)) : s.patents;
  return (
    <div className="ev-detail" onPointerDownCapture={onRead} onWheelCapture={onRead} onFocusCapture={onRead}>
      <div className="ev-tabs" role="group" aria-label="依据类别">
        <button aria-pressed={tab === 'plan'} onClick={() => go('plan')}>
          <FlaskConical />
          条件预测
        </button>
        <button aria-pressed={tab === 'patents'} onClick={() => go('patents')}>
          专利 <small>{count(s)}</small>
        </button>
        <button aria-pressed={tab === 'papers'} onClick={() => go('papers')}>
          论文 <small>{s.papers.length}</small>
        </button>
      </div>
      <div
        className="ev-scroll"
        ref={scroll}
        onScroll={onRead}
        tabIndex={0}
        role="region"
        aria-label={
          humanTopic(s) + ' · ' + { plan: '条件预测', patents: '专利依据', papers: '论文题录' }[tab]
        }
      >
        {tab === 'plan' ? (
          <>
            <div className="ev-note" data-weak={s.state !== 'ok'}>
              <ShieldCheck />
              <div>
                <strong>
                  {s.state === 'unavailable'
                    ? '本地索引不可用'
                    : s.state === 'empty'
                      ? '未检索到相似记录'
                      : s.state === 'weak'
                        ? '邻域支持较弱'
                        : '模型候选 · 需要复核'}
                </strong>
                <p>
                  {exact(s)
                    ? '有 ' + exact(s) + ' 条记录的输入与产物结构相同，仍需核对原文。'
                    : count(s)
                      ? '仅匹配到结构类似的反应，不构成当前步骤的直接验证。'
                      : '未找到足以支持直接引用的实验记录。'}
                </p>
              </div>
            </div>
            <div className="ev-line">
              <b>分项建议</b>
              <span>{s.neighbors} 件专利参与检索</span>
            </div>
            {s.predictions.length > 0 && (
              <small className="ev-role-hint">比值显示支持该项建议的专利占比。点击查看来源。</small>
            )}
            {(Object.keys(labels) as ConditionRole[]).map((role) => {
              const row = s.predictions.find((r) => r.role === role);
              return (
                <div className="ev-role" key={role}>
                  <span>{labels[role]}</span>
                  {row ? (
                    <>
                      <code>{row.value}</code>
                      <button
                        aria-label={'查看' + labels[role] + '支持来源'}
                        title={row.support + ' 件支持 · 查看 ' + row.sources.length + ' 条可追溯记录'}
                        onClick={() =>
                          go('patents', row.sources, labels[role] + '预测 · ' + row.support + ' 件专利支持')
                        }
                      >
                        {row.support}/{s.neighbors}
                        <ArrowUpRight />
                      </button>
                    </>
                  ) : (
                    <span>证据不足，待确认</span>
                  )}
                </div>
              );
            })}
            <div className="ev-limit">
              各项分别预测，不代表已经共同验证。温度、时长、用量、顺序和设备均未知。未经专业复核，不能据此执行实验。
            </div>
            {s.patents.length > 0 && (
              <>
                <div className="ev-line">
                  <b>依据范围</b>
                  <span>结构相似度</span>
                </div>
                <div className="ev-meter">
                  {s.patents.map((p, i) => (
                    <button
                      key={p.id}
                      onClick={() => go('patents', [p.id], '相似度图 · 记录 ' + format(i))}
                      title={p.id + ' · ' + (p.similarity * 100).toFixed(1) + '%'}
                      aria-label={'打开记录 ' + p.id}
                      data-exact={p.match === 'exact'}
                    >
                      <i style={{ height: Math.max(3, p.similarity * 100) + '%' }} />
                      <span>{format(i)}</span>
                    </button>
                  ))}
                </div>
              </>
            )}
            <small className="ev-meta">
              {s.model} · {s.retrievedAt.slice(0, 10)}
              <br />
              数值表示检索相似度，不能解释为成功率。组分按原始 SMILES 展示。
            </small>
          </>
        ) : tab === 'patents' ? (
          <>
            <p className="ev-limit">
              USPTO_Condition 训练集 ·
              按专利号去重。相同结构指规范化后输入和产物均匹配。行号从第一条数据起算。
            </p>
            {selected.length > 0 && (
              <div className="ev-filter">
                <span>
                  {filter} · 显示 {patents.length} 条
                </span>
                <button className="ev-reset" onClick={() => go('patents')}>
                  显示全部专利
                </button>
              </div>
            )}
            {patents.length === 0 && <p className="ev-empty">本步没有可引用的专利记录。</p>}
            {patents.map((p) => (
              <article key={p.id} className="ev-patent">
                <div className="ev-line">
                  <b>
                    {p.match === 'exact' ? '相同结构' : '类似反应'} · {(p.similarity * 100).toFixed(1)}%
                  </b>
                  <small>第 {p.row} 行</small>
                </div>
                <Sources id={p.id} label="专利号" />
                {Object.entries(p.conditions).map(([role, label]) => (
                  <div className="ev-raw" key={role}>
                    <span>{labels[role as ConditionRole]}</span>
                    <code>{label}</code>
                  </div>
                ))}
                {!Object.keys(p.conditions).length && <p>未记录可展示条件。</p>}
              </article>
            ))}
          </>
        ) : (
          <>
            <p className="ev-limit">
              按反应主题从内网题录快照检索，仅供背景阅读。题名相关不表示论文验证过当前分子。
            </p>
            {s.papers.map((p) => (
              <article className="ev-paper" key={p.doi}>
                <small>
                  {p.year} · {p.journal}
                </small>
                <h3 lang="en">{p.title}</h3>
                <Sources id={p.doi} label="DOI" />
                <small>{p.provider} · 离线题录</small>
              </article>
            ))}
            {!s.papers.length && (
              <p className="ev-empty">
                {s.literature === 'offline' ? '本地题录未就绪。请检查数据包。' : '当前快照未收录该主题。'}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}

interface DialogProps {
  bundle: EvidenceBundle;
  title: string;
  initial?: number;
  beforeOpen?: () => void;
  label?: string;
}
export function EvidenceDialog({ bundle, title, initial = 0, beforeOpen, label = '实验方案' }: DialogProps) {
  const [selectedIndex, setIndex] = useState(initial);
  const [playing, setPlaying] = useState(false);
  const [tab, setTab] = useState<EvidenceTab>('plan');
  const index = Math.max(0, Math.min(selectedIndex, bundle.steps.length - 1));
  const current = bundle.steps[index];
  const pause = () => setPlaying(false);
  const followChapter = (chapter: HTMLButtonElement | null) => {
    if (!chapter) return;
    const track = chapter.parentElement!;
    const bounds = track.getBoundingClientRect(),
      item = chapter.getBoundingClientRect();
    if (item.right > bounds.right) track.scrollLeft += item.right - bounds.right;
    else if (item.left < bounds.left) track.scrollLeft -= bounds.left - item.left;
  };
  return (
    <Dialog.Root
      onOpenChange={(open) => {
        pause();
        if (open) {
          beforeOpen?.();
          setIndex(Math.min(initial, bundle.steps.length - 1));
        }
      }}
    >
      <Dialog.Trigger type="button" className="ev-open" aria-label={label}>
        <BookOpen size={15} />
        {label}
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="ev-overlay" />
        <Dialog.Content className="ev-sheet" aria-describedby={undefined}>
          <header>
            <span>
              <Layers />
            </span>
            <div>
              <Dialog.Title>实验方案与依据</Dialog.Title>
              <small>{title} · 仅供评审</small>
            </div>
            <span className="ev-offline">
              <i />
              离线检索
            </span>
            <Dialog.Close aria-label="关闭实验方案">
              <X />
            </Dialog.Close>
          </header>
          <div className="ev-layout">
            <section className="ev-stage">
              <div className="ev-top" aria-live="polite" aria-atomic="true">
                <strong>
                  {format(index)} · {humanTopic(current)}
                </strong>
                <span>{tone(current)}</span>
              </div>
              <Player
                bundle={bundle}
                index={index}
                setIndex={setIndex}
                playing={playing}
                onRun={setPlaying}
              />
              <p>查看依据时自动暂停。通用装置的颜色与动画时长仅作示意。</p>
              <div className="ev-chapters" role="group" aria-label="切换反应步骤">
                {bundle.steps.map((step, i) => (
                  <button
                    key={step.reactionId}
                    ref={i === index ? followChapter : undefined}
                    aria-pressed={i === index}
                    onClick={() => {
                      pause();
                      setIndex(i);
                    }}
                  >
                    <span>{format(i)}</span>
                    {humanTopic(step)}
                  </button>
                ))}
              </div>
            </section>
            <Detail key={current.reactionId} s={current} tab={tab} setTab={setTab} onRead={pause} />
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function SavedEvidence({ document }: { document: WorkflowDocument }) {
  const bundle = useMemo(() => readEvidence(document), [document]);
  return bundle ? <EvidenceDialog bundle={bundle} title={document.name} /> : null;
}

export function LiveEvidence({
  bundle,
  playing,
  onRun,
  onFinish,
  fast,
  review,
  pause,
}: {
  bundle: EvidenceBundle;
  playing: boolean;
  onRun: (v: boolean) => void;
  onFinish: () => void;
  fast: boolean;
  review: boolean;
  pause: () => void;
}) {
  const [index, setIndex] = useState(0);
  const [playingReview, setPlayingReview] = useState(false);
  const s = bundle.steps[index] ?? bundle.steps[0];
  return (
    <section className="ev-live">
      <Player
        bundle={bundle}
        index={index}
        setIndex={setIndex}
        playing={review ? playingReview : playing}
        fast={fast}
        onRun={review ? setPlayingReview : onRun}
        onFinish={review ? undefined : onFinish}
      />
      <div className="ev-strip">
        <div>
          <strong>
            {format(index)} · {humanTopic(s)}
          </strong>
          <span>
            {tone(s)} · {count(s)} 件专利 · {s.papers.length} 篇题录 · {s.predictions.length} 项候选
          </span>
        </div>
        <EvidenceDialog
          bundle={bundle}
          title="当前路线"
          initial={index}
          beforeOpen={() => {
            setPlayingReview(false);
            pause();
          }}
          label="查看依据"
        />
      </div>
      <p>仅为装置与过程示意，不代表实测条件</p>
    </section>
  );
}
