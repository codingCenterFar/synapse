import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Clock3,
  Database,
  History,
  Layers,
  LockKeyhole,
  LogOut,
  MessageCircle,
  Network,
  Pause,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Server,
  SkipForward,
  Square,
  Timer,
  Users,
  X,
} from 'lucide-react';
import { Modal } from '../components/ui/Modal';
import { openLens, type LensTools } from '../research-lens/launch';
import { useAssistant } from '../assistant/bridge';
import { station, stationInfo, StationFailure, subscribeStation } from '../parallel/station-client';
import type { StationInfo } from '../parallel/station-types';
import type { Program } from '../parallel/program-types';
import { loadBook } from '../frontier/book';
import type { Source } from '../frontier/types';
import { Grant } from './Grant';
import { Discussion } from './Discussion';
import { SeminarSpace } from './SeminarSpace';
import { phaseNames, type Agent, type Seminar, type SeminarInput, type SeminarAction } from './types';
import '../parallel/parallel.css';
import './desk.css';

type Card = Pick<Seminar, 'id' | 'goal' | 'title' | 'rev' | 'phase'>;
type Catalogue = { items: Card[]; agents: Agent[]; programs: Program[]; enabled: boolean };
type Dialog = 'grant' | 'history' | 'steer' | 'append' | 'extend' | 'stop';
type Props = { initial?: string; design: (smiles: string) => void };
const time = (t: number) =>
  new Date(t).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
const back = () => openLens({ frontier: true });
function welcome(info?: StationInfo, catalog?: Catalogue) {
  if (!info) return '正在连接值守服务器';
  if (!info.enabled) return '当前未启用服务器值守';
  if (!info.authenticated) return '登录团队值守台';
  if (!catalog?.enabled) return '等待配置独立内网模型';
  return '从原文开始一场研讨';
}
function pendingText(s: Seminar) {
  const r = s.rounds.at(-1);
  if (!r) return s.title;
  if (s.phase === 'attention') return s.title;
  if (s.phase === 'waiting' && s.due) return '下轮 ' + time(s.due) + ' · 新实测可提前唤醒';
  return s.title;
}
export default function SeminarDesk({ initial, design }: Props) {
  const [info, connect] = useState<StationInfo>(),
    [catalog, list] = useState<Catalogue>();
  const [seminar, show] = useState<Seminar>(),
    [selected, pick] = useState<string>(),
    [cursor, seek] = useState<number>();
  const [sources, collect] = useState<Source[]>([]),
    [dialog, open] = useState<Dialog>();
  const [input, edit] = useState(''),
    [marked, mark] = useState<string[]>([]);
  const [error, warn] = useState(''),
    [offline, disconnect] = useState(false),
    [busy, lock] = useState(false);
  const [playing, play] = useState(false);
  const current = useRef(initial),
    epoch = useRef(0),
    stable = useRef<Seminar>(),
    submitting = useRef(false),
    lastInput = useRef<SeminarInput>();
  const main = useRef<HTMLElement>(null);
  const account = !!info?.authenticated;
  const write = account && !!info?.canApprove && !offline;
  const all = seminar?.rounds ?? [],
    last = all.length - 1;
  const index = cursor === undefined ? last : all.findIndex((r) => r.number === cursor);
  const past = cursor !== undefined && index !== last;
  const r = all[index],
    readonly = busy || !write || past || playing;
  const ended = seminar?.phase === 'complete' || seminar?.phase === 'stopped';
  const blocked = seminar?.phase === 'attention';
  const paused = seminar?.phase === 'paused';
  const available = sources.filter((x) => !seminar?.sources.some((y) => y.id === x.id));
  const summarize = (e: unknown) =>
    e instanceof StationFailure ? e.message : '值守服务连接失败，请检查后重试。';
  function clear() {
    epoch.current++;
    stable.current = undefined;
    show(undefined);
    list(undefined);
    open(undefined);
    pick(undefined);
    seek(undefined);
    play(false);
    connect({ enabled: true, authenticated: false });
  }
  function assign(s: Seminar) {
    const previous = stable.current;
    if (previous?.id !== s.id) {
      seek(undefined);
      pick(undefined);
      play(false);
    } else if (previous.rounds.at(-1)?.number !== s.rounds.at(-1)?.number && !cursor) pick(undefined);
    stable.current = s;
    show(s);
    current.current = s.id;
  }
  async function refresh(force = false) {
    const sequence = ++epoch.current;
    try {
      const access = await stationInfo();
      if (epoch.current !== sequence) return;
      connect(access);
      disconnect(false);
      if (!access.authenticated) {
        if (stable.current) clear();
        return;
      }
      const grouping = await station<Catalogue>('seminars');
      if (epoch.current !== sequence) return;
      list(grouping);
      const card =
        grouping.items.find((x) => x.id === current.current) ??
        grouping.items.find((x) => x.phase === 'attention') ??
        grouping.items[0];
      if (!card) return;
      const old = stable.current;
      if (!force && old && old.id === card.id && old.rev === card.rev) return;
      const data = await station<Seminar>('seminars/' + card.id);
      if (epoch.current !== sequence) return;
      if (
        old?.id === data.id &&
        data.rounds.length &&
        (old.rounds.at(-1)?.number ?? 0) + 1 >= data.rounds[0].number
      ) {
        const first = data.rounds[0].number;
        data.rounds = [...old.rounds.filter((x) => x.number < first && x.completedAt), ...data.rounds];
      }
      if (cursor !== undefined && !data.rounds.some((x) => x.number === cursor)) seek(undefined);
      assign(data);
    } catch (e) {
      if (epoch.current !== sequence) return;
      if (e instanceof StationFailure && e.status === 401) clear();
      else disconnect(true);
      warn(summarize(e));
    }
  }
  async function updateSources() {
    try {
      const b = await loadBook();
      const f = b.frames.at(-1);
      collect(b.sources.filter((x) => f?.marks[x.id] !== 'exclude'));
    } catch {
      warn('本机资料库读取失败，请检查浏览器权限。');
    }
  }
  useEffect(() => {
    main.current?.focus({ preventScroll: true });
    void updateSources();
    void refresh();
    return () => {
      epoch.current++;
    };
  }, []);
  const [streamLive, setStreamLive] = useState(false);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const clearRef = useRef(clear);
  clearRef.current = clear;
  const busyRef = useRef(busy);
  busyRef.current = busy;
  useEffect(() => {
    if (!account) {
      setStreamLive(false);
      return;
    }
    return subscribeStation({
      onUpdate: (ev) => {
        if (
          !document.hidden &&
          !busyRef.current &&
          ['seminar', 'campaign', 'station'].includes(ev.scope)
        ) {
          void refreshRef.current();
        }
      },
      onAuthExpired: () => clearRef.current(),
      onStatus: setStreamLive,
    });
  }, [account]);
  useEffect(() => {
    if (!account || busy) return;
    let dead = false;
    let timer: number;
    const next = () => {
      if (!dead)
        timer = window.setTimeout(
          async () => {
            if (!document.hidden) await refresh();
            next();
          },
          offline ? 7000 : streamLive ? 15000 : !seminar || ended || paused ? 4500 : 1150,
        );
    };
    next();
    const onShow = () => {
      if (!document.hidden) void refresh();
    };
    document.addEventListener('visibilitychange', onShow);
    return () => {
      dead = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onShow);
    };
  }, [account, busy, offline, streamLive, !!seminar, ended, paused, cursor]);
  async function act(task: () => Promise<void>) {
    if (submitting.current) return;
    submitting.current = true;
    epoch.current++;
    lock(true);
    warn('');
    try {
      await task();
      await refresh(true);
    } catch (e) {
      if (e instanceof StationFailure && e.status === 401) clear();
      warn(summarize(e));
      void refresh();
    } finally {
      lock(false);
      submitting.current = false;
    }
  }
  function begin(mode: Dialog, text = '') {
    warn('');
    edit(text);
    mark([]);
    play(false);
    if (mode === 'grant' || mode === 'append') void updateSources();
    if (mode === 'grant') lastInput.current = undefined;
    open(mode);
  }
  function start(data: SeminarInput) {
    if (!write || !catalog?.enabled) return;
    const old = lastInput.current;
    if (old && JSON.stringify({ ...old, id: '' }) === JSON.stringify({ ...data, id: '' })) data.id = old.id;
    lastInput.current = data;
    void act(async () => {
      const { id } = await station<{ id: string }>('seminars', data);
      current.current = id;
      open(undefined);
    });
  }
  function command(action: SeminarAction) {
    if (!seminar || readonly) return;
    void act(async () => {
      await station('seminars/' + seminar.id, { ...action, confirmed: true, rev: seminar.rev });
      open(undefined);
      pick(undefined);
    });
  }
  function navigate(i: number) {
    if (!all[i]) return;
    seek(i === last ? undefined : all[i].number);
    pick(undefined);
  }
  function older() {
    if (!seminar || !all.length || busy) return;
    void act(async () => {
      const earlier = await station<Seminar>('seminars/' + seminar.id + '?before=' + all[0].number);
      if (!earlier.rounds.length) return;
      assign({ ...seminar, rounds: [...earlier.rounds, ...all] });
      seek(earlier.rounds.at(-1)?.number);
      pick(undefined);
    });
  }
  useEffect(() => {
    if (!playing) return;
    if (index >= last) {
      play(false);
      return;
    }
    const t = setTimeout(() => navigate(index + 1), 2000);
    return () => clearTimeout(t);
  }, [index, playing, last]);
  useLayoutEffect(() => {
    const answer = (q: string) => {
      if (!r || !seminar)
        return {
          title: '持续研讨',
          text: '请先从自主发现导入论文、专利和历史记录，再选择站点模型与授权范围。',
        };
      const thead = '第 ' + r.number + ' 轮 · ' + (past ? '历史记录' : phaseNames[seminar.phase]);
      const text = /引文|文献|专利|原文|依据/.test(q)
        ? (r.revisions.length ? r.revisions : r.proposals)
            .flatMap((p) => p.citations.map((c) => p.agent + ' · ' + c.passageId + '　“' + c.quote + '”'))
            .join('\n')
        : /质疑|分歧|反对/.test(q)
          ? r.challenges.map((c) => c.agent + ' → ' + c.proposalId + '　' + c.text).join('\n')
          : /实验|实测|结果|读数/.test(q)
            ? r.observations
                .map(
                  (o) =>
                    (o.experimentId ? '#' + o.experimentId : '历史导入 ' + o.id) +
                    ' · ' +
                    o.metric +
                    ' ' +
                    o.value +
                    o.unit,
                )
                .join('\n')
            : [
                r.reason,
                ...(r.revisions.length ? r.revisions : r.proposals).map(
                  (p) => p.agent + ' · ' + p.hypothesis + ' ' + p.test,
                ),
                ...r.votes.map((v) => v.agent + ' 支持 ' + v.proposalId + ' · ' + v.reason),
              ]
                .filter(Boolean)
                .join('\n');
      return { title: thead, text: text || '本轮还没有相应记录。' };
    };
    const tools: LensTools = {
      key: 'seminar-' + (seminar?.id ?? '') + '-' + r?.number,
      title: '持续研讨',
      hint: '询问引文、分歧或输入“加入讨论 …”',
      context: '仅查询本站研讨记录。',
      suggestions: ['本轮有哪些分歧？', '假设的原文依据是什么？', '哪些实测参与了讨论？'],
      answer,
      submit: answer,
      campaignCommand: (q) => {
        const m = /^(?:加入讨论|调整研讨方向|我的意见)[：:，,\s]+(.+)/.exec(q);
        if (m && canSteer()) {
          begin('steer', m[1]);
          return true;
        }
        return false;
      },
      execute: () => '请在持续研讨中核对当前进展。',
    };
    function canSteer() {
      return !readonly && !!seminar && !ended;
    }
    useAssistant.setState({ lens: tools });
    return () => {
      if (useAssistant.getState().lens === tools) useAssistant.setState({ lens: undefined });
    };
  });
  const enabled = !!catalog?.enabled && write;
  const title = welcome(info, catalog);
  const slots = seminar?.limit ?? 0;
  return (
    <main className="studio-main lens-host ps-host" aria-label="持续研讨" ref={main} tabIndex={-1}>
      <div className="ps-shell sr-shell">
        <header className="sr-header">
          <button className="ps-button" aria-label="返回自主发现" onClick={back}>
            <ArrowLeft size={16} />
          </button>
          <h1>持续研讨</h1>
          {catalog?.items.length ? (
            <select
              aria-label="切换研讨"
              value={seminar?.id ?? ''}
              onChange={(e) => {
                current.current = e.target.value;
                warn('');
                void refresh(true);
              }}
            >
              {catalog.items.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.goal}
                </option>
              ))}
            </select>
          ) : null}
          <small className="sr-state" data-warn={blocked || offline}>
            <Radio size={14} />
            {offline
              ? '连接中断'
              : past
                ? '历史回看'
                : seminar
                  ? phaseNames[seminar.phase]
                  : account
                    ? '已登录'
                    : '内网值守'}
          </small>
          <div className="sr-actions">
            <button className="ps-button" onClick={() => useAssistant.getState().show()}>
              <MessageCircle size={14} />
              问助理
            </button>
            <button className="ps-button" onClick={back}>
              <Database size={14} />
              自主发现
            </button>
            {seminar && (
              <button className="ps-button" onClick={() => begin('history')}>
                <History size={14} />
                活动记录
              </button>
            )}
            {account && (
              <button
                className="ps-button ps-primary"
                disabled={!enabled || busy}
                onClick={() => begin('grant')}
              >
                <Plus size={14} />
                新建研讨
              </button>
            )}
            {account && (
              <button
                className="ps-button"
                aria-label="退出值守登录"
                title="退出登录，研讨继续"
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    await station('logout', {});
                    clear();
                  })
                }
              >
                <LogOut size={14} />
              </button>
            )}
          </div>
        </header>
        {(offline || error) && !dialog && (
          <div className="sr-alert" role="alert">
            <CircleAlert size={16} />
            <span>{error || '研讨服务连接中断。'}</span>
            <button
              className="ps-button"
              onClick={() => {
                warn('');
                void refresh(true);
              }}
            >
              重新连接
            </button>
          </div>
        )}
        {seminar && account ? (
          <div className="sr-grid">
            <div className="sr-work">
              <div className="sr-goal">
                <div>
                  <small>
                    <Server size={13} />
                    {past ? '历史记录' : '服务器值守'}　/　{r ? '第 ' + r.number + ' 轮' : '准备首轮'}
                    {slots ? ' · 上限 ' + slots : ' · 持续'}
                  </small>
                  <h2 title={seminar.goal}>{seminar.goal}</h2>
                </div>
                <div className="sr-actions">
                  {past ? (
                    <button
                      className="ps-button"
                      onClick={() => {
                        play(false);
                        navigate(last);
                      }}
                    >
                      返回实时
                    </button>
                  ) : (
                    write && (
                      <>
                        {!ended && !blocked && (
                          <button
                            className="ps-button"
                            disabled={busy}
                            onClick={() => command({ action: paused ? 'resume' : 'pause' })}
                          >
                            {paused ? <Play size={14} /> : <Pause size={14} />}
                            {paused ? '恢复研讨' : '暂停研讨'}
                          </button>
                        )}
                        {blocked && seminar.issue !== 'dispute' && (
                          <button
                            className="ps-button"
                            disabled={busy}
                            onClick={() => command({ action: 'resume' })}
                          >
                            核对后重试
                          </button>
                        )}
                        {!ended && (
                          <button
                            className="ps-button sr-join"
                            disabled={busy}
                            onClick={() => begin('steer')}
                          >
                            <MessageCircle size={14} />
                            加入讨论
                          </button>
                        )}
                        {seminar.phase !== 'stopped' && !!slots && (
                          <button
                            className="ps-button"
                            title="延长授权"
                            aria-label="延长授权"
                            disabled={busy}
                            onClick={() => begin('extend', String(slots + 12))}
                          >
                            <Timer size={15} />
                            {ended && '延长授权'}
                          </button>
                        )}
                        {!ended && (
                          <button
                            className="ps-button"
                            disabled={busy}
                            onClick={() => begin('stop')}
                            aria-label="终止研讨"
                            title="终止研讨"
                          >
                            <Square size={13} />
                          </button>
                        )}
                      </>
                    )
                  )}
                </div>
              </div>
              <div className="sr-stage">
                <SeminarSpace
                  seminar={seminar}
                  index={index}
                  selected={selected}
                  onSelect={pick}
                  onIndex={navigate}
                />
              </div>
              <footer className="sr-timeline">
                <div className="sr-line">
                  <Activity size={15} />
                  <span role="status">{past ? (r?.reason ?? '历史独立研读') : pendingText(seminar)}</span>
                  <small>{r && time(r.completedAt ?? r.at)}</small>
                </div>
                <div className="sr-line">
                  {all[0]?.number > 1 && (
                    <button className="ps-button" disabled={busy} onClick={older}>
                      更早轮次
                    </button>
                  )}
                  <button
                    className="ps-button"
                    aria-label={playing ? '暂停回看' : '回放研讨'}
                    disabled={last < 1}
                    onClick={() => {
                      if (!playing && index === last) navigate(0);
                      play(!playing);
                    }}
                  >
                    {playing ? <Pause size={14} /> : <Play size={14} />}
                  </button>
                  <button
                    aria-label="前一轮"
                    disabled={index <= 0}
                    onClick={() => {
                      play(false);
                      navigate(index - 1);
                    }}
                  >
                    <ChevronLeft size={15} />
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={Math.max(1, last)}
                    value={Math.max(0, index)}
                    disabled={last < 1}
                    aria-label="研讨时间轴"
                    aria-valuetext={'第 ' + (r?.number ?? 0) + ' 轮'}
                    onChange={(e) => {
                      play(false);
                      navigate(+e.target.value);
                    }}
                  />
                  <button
                    aria-label="后一轮"
                    disabled={!past}
                    onClick={() => {
                      play(false);
                      navigate(index + 1);
                    }}
                  >
                    <ChevronRight size={15} />
                  </button>
                  <small>
                    {r?.number ?? 0} / {all.at(-1)?.number ?? 0}
                  </small>
                  {!past && write && !ended && (
                    <>
                      <button className="ps-button" disabled={busy} onClick={() => begin('append')}>
                        <BookOpen size={14} />
                        补充资料
                      </button>
                      {seminar.phase === 'waiting' && !!seminar.due && (
                        <button
                          className="ps-button"
                          disabled={busy}
                          onClick={() => command({ action: 'advance' })}
                        >
                          <SkipForward size={14} />
                          立即下一轮
                        </button>
                      )}
                    </>
                  )}
                </div>
              </footer>
            </div>
            <aside className="sr-rail" aria-label="研讨详情">
              <Discussion
                seminar={seminar}
                index={index}
                selected={selected}
                onSelect={pick}
                disabled={readonly}
                onCommand={command}
                design={design}
              />
            </aside>
          </div>
        ) : (
          <section className="sr-start">
            <div className="sr-intro">
              <div className="sr-emblem">
                <Network size={48} />
              </div>
              <small>多模型协作　/　服务器值守</small>
              <h2>让每个假设经得起质疑</h2>
              <p>
                从论文和专利中核对原文，让不同模型独立提出结构，再相互质疑、修订和表决。已授权的研讨在关闭浏览器后仍会继续。
              </p>
              <div className="sr-process">
                {['原文研读', '交叉质疑', '回应修订', '独立表决', '路线复核'].map((n, i) => (
                  <span key={n}>
                    <b>0{i + 1}</b>
                    {n}
                  </span>
                ))}
              </div>
            </div>
            <div className="sr-entry">
              <Server size={25} />
              <h2>{title}</h2>
              {info?.enabled && !account ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const values = new FormData(e.currentTarget);
                    e.currentTarget.reset();
                    void act(async () => {
                      connect(
                        await station<StationInfo>('login', {
                          token: String(values.get('token')),
                          keep: !!values.get('keep'),
                        }),
                      );
                    });
                  }}
                >
                  <label>
                    值守口令
                    <input
                      type="password"
                      name="token"
                      aria-label="值守口令"
                      placeholder="输入值守或审核口令"
                      autoComplete="off"
                      required
                    />
                  </label>
                  <label>
                    <input type="checkbox" name="keep" />
                    在此设备保持登录
                  </label>
                  <button className="ps-button ps-primary" disabled={busy}>
                    进入研讨台
                    <ArrowRight size={15} />
                  </button>
                </form>
              ) : (
                <>
                  <p>
                    已载入 {sources.length} 条本机资料 · {catalog?.agents.length ?? 0} 个可用内网模型
                  </p>
                  {info && !enabled && (
                    <p>
                      {account && !write
                        ? '当前账号仅可查看研讨。'
                        : '请在内网值守配置中开启持续研讨，并接入至少两个不同的兼容模型部署。'}
                    </p>
                  )}
                  <button className="ps-button" onClick={back}>
                    <Database size={15} />
                    管理本机资料
                  </button>
                  {enabled && (
                    <button disabled={busy} className="ps-button ps-primary" onClick={() => begin('grant')}>
                      设置授权范围
                      <ArrowRight size={15} />
                    </button>
                  )}
                </>
              )}
              <small>
                <LockKeyhole size={12} />
                仅计算研究，不创建实验或控制设备。
              </small>
            </div>
          </section>
        )}
        {dialog === 'grant' && catalog && (
          <Grant
            agents={catalog.agents}
            sources={sources}
            programs={catalog.programs}
            busy={busy}
            error={error}
            onClose={() => open(undefined)}
            onStart={start}
          />
        )}
        {dialog && dialog !== 'grant' && seminar && (
          <Modal
            open
            title={
              {
                history: '活动记录',
                steer: '加入讨论',
                append: '补充资料',
                extend: '延长授权',
                stop: '终止研讨',
              }[dialog]
            }
            onClose={() => open(undefined)}
            className="ps-dialog sr-dialog"
          >
            {dialog === 'history' ? (
              <ol>
                {[...seminar.log].reverse().map((ev, i) => (
                  <li key={i}>
                    <small>
                      {time(ev.at)}　·　第 {ev.round} 轮
                    </small>
                    <p>{ev.text}</p>
                  </li>
                ))}
              </ol>
            ) : (
              <>
                {dialog === 'steer' && (
                  <>
                    <p>
                      让所有成员重新读入你的意见。若本轮尚未完成，已有的中间发言将被替换。暂停状态会保留。
                    </p>
                    <textarea
                      aria-label="研究者意见"
                      maxLength={400}
                      rows={4}
                      placeholder="例如，请比较材料的两项指标是否来自同一组样本"
                      value={input}
                      onChange={(e) => edit(e.target.value)}
                    />
                  </>
                )}
                {dialog === 'extend' && (
                  <>
                    <label>
                      新的总轮数
                      <input
                        aria-label="新的总轮数"
                        inputMode="numeric"
                        value={input}
                        onChange={(e) => edit(e.target.value)}
                      />
                    </label>
                    <p>可追加 1 至 100 轮。填 0 表示持续至手动停止，会持续使用所选模型。</p>
                  </>
                )}
                {dialog === 'append' && (
                  <>
                    <p>仅将勾选的本机资料追加到站点。相关片段会发往已授权的模型，未完成的轮次重新研读。</p>
                    {!available.length ? (
                      <button className="ps-button" onClick={back}>
                        去自主发现导入新资料
                      </button>
                    ) : (
                      <div className="sr-choices">
                        {available.map((x) => (
                          <label key={x.id}>
                            <input
                              type="checkbox"
                              checked={marked.includes(x.id)}
                              onChange={() =>
                                mark((m) => (m.includes(x.id) ? m.filter((k) => k !== x.id) : [...m, x.id]))
                              }
                            />
                            {x.title}
                          </label>
                        ))}
                      </div>
                    )}
                  </>
                )}
                {dialog === 'stop' && (
                  <p>将停止该研讨的全部后续推理，保留历史记录。关联的实验项目不受影响。此操作不可撤销。</p>
                )}
                {error && <p role="alert">{error}</p>}
                <div className="sr-actions">
                  <button className="ps-button" onClick={() => open(undefined)}>
                    取消
                  </button>
                  <button
                    className="ps-button ps-primary"
                    disabled={
                      busy ||
                      !write ||
                      (dialog === 'steer' && input.trim().length < 2) ||
                      (dialog === 'extend' && !/^\d+$/.test(input)) ||
                      (dialog === 'append' && !marked.length)
                    }
                    onClick={() =>
                      command(
                        dialog === 'extend'
                          ? { action: 'extend', limit: Number(input) }
                          : dialog === 'steer'
                            ? { action: 'steer', instruction: input.trim() }
                            : dialog === 'append'
                              ? { action: 'append', sources: available.filter((x) => marked.includes(x.id)) }
                              : { action: 'stop' },
                      )
                    }
                  >
                    确认
                    {
                      (
                        {
                          steer: '加入讨论',
                          stop: '终止研讨',
                          extend: '延长授权',
                          append: '补充资料',
                        } as const
                      )[dialog]
                    }
                  </button>
                </div>
              </>
            )}
          </Modal>
        )}
      </div>
    </main>
  );
}
