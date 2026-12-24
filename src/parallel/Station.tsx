import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  CircleAlert,
  GitBranch,
  History,
  Layers,
  LogOut,
  MessageCircle,
  Orbit,
  Plus,
  Radio,
  Server,
  ShieldCheck,
} from 'lucide-react';
import type { View } from '../components/StudioHeader';
import { useLens, openLens, type LensTools } from '../research-lens/launch';
import { useAssistant } from '../assistant/bridge';
import { retain } from '../assistant/mission/handoff';
import { AutonomyReport } from './AutonomyReport';
import { AutonomyDialog } from './AutonomyPanel';
import type { AutonomyCommand, AutonomySettings, StationReviewData } from './station-types';
import { StationReview } from './StationReview';
import { CampaignDesk, campaignBrief, type CampaignAction } from './CampaignDesk';
import { ProgramLaunch } from './ProgramLaunch';
import { ProgramDesk, programBrief, type ProgramAction } from './ProgramDesk';
import type { ProgramInput } from './program-types';
import { CampaignLaunch } from './CampaignLaunch';
import type { CampaignInput } from './campaign-types';
import { StationSpace } from './StationSpace';
import { WatchDialog } from './WatchDialog';
import { stateText, metrics, stationPage } from './spatial-station';
import { station, stationInfo, StationFailure, subscribeStation } from './station-client';
import type { StationData, StationInfo, StationJob, StationFrame, StationNode } from './station-types';
import { useLoops } from './loop-store';
import { useEvolution } from './evolution-book';
import { useParallel } from './engine';
import { directions, type Direction, type LoopSeed, type WatchRequest } from './loop-types';
import { seedsFor } from './loop-research';
import { restorePlan, type compact } from './loop-archive';
import { StationJobPanel, type StationActionRequest } from './station/StationJobPanel';
import { StationGate } from './station/StationGate';
import { StationInboxPanel } from './station/StationInboxPanel';
import { StationHistoryPanel } from './station/StationHistoryPanel';
import { StationConfirmModal } from './station/StationConfirmModal';
import './session';
import './parallel.css';
import './station.css';

const problem = (e: unknown) => (e instanceof StationFailure ? e.message : '无法连接值守服务器，正在重试。');
const branches = () => openLens({ parallel: {} });
type Intent = { parent?: StationJob; transfer?: string };
type Request = StationActionRequest;

export default function Station({ onClose, navigate }: { onClose: () => void; navigate: (v: View) => void }) {
  const project = useParallel((s) => s.project),
    watches = useLoops((s) => s.items),
    history = useEvolution((s) => s.book.outcomes);
  const seeds = useMemo(
    () => [
      ...new Map(
        [...seedsFor(project), ...watches.flatMap((w) => (w.seed ? [w.seed] : []))].map((s) => [
          s.target.id,
          s,
        ]),
      ).values(),
    ],
    [project, watches],
  );
  const control = useRef<(text: string) => boolean>(() => false);
  const lensTicket = useLens((s) => s.ticket);
  const [directionLaunch, showDirection] = useState<{
    id: string;
    text: string;
    selection?: import('../frontier/types').Handoff;
  }>();
  const beginProgram = (text = '') => {
    setLaunch(undefined);
    setCampaignError('');
    showDirection({ id: crypto.randomUUID(), text, selection: useLens.getState().request?.selection });
  };
  const [launch, setLaunch] = useState<{ id: string; text: string }>();
  const [campaignError, setCampaignError] = useState('');
  const [campaignId, setCampaignId] = useState<string>();
  const newCampaign = (text = '') => {
    showDirection(undefined);
    setCampaignError('');
    setLaunch({ id: crypto.randomUUID(), text });
  };
  useEffect(() => {
    const direction = useLens.getState().request?.programText;
    if (direction !== undefined) {
      beginProgram(direction);
      useLens.setState({ request: { station: true } });
      return;
    }
    const text = useLens.getState().request?.campaignText;
    if (text !== undefined) {
      newCampaign(text);
      useLens.setState({ request: { station: true } });
    }
  }, [lensTicket]);
  const [info, connect] = useState<StationInfo>(),
    [data, display] = useState<StationData>(),
    [offline, setOffline] = useState(''),
    [error, warn] = useState(''),
    [busy, lock] = useState(false);
  const [id, select] = useState<string>(),
    [cursor, seek] = useState<string>(),
    [inbox, showInbox] = useState(false),
    [intent, setup] = useState<Intent>(),
    [request, ask] = useState<Request>();
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [grantJob, configure] = useState<StationJob>();
  const [grantError, reportGrant] = useState('');
  const [review, preview] = useState<StationReviewData & { ticket: string }>();
  const [reviewError, setReviewError] = useState('');
  const signing = useRef(false);
  const [archive, older] = useState<StationFrame[]>([]),
    [before, mark] = useState<number>();
  const aside = useRef<HTMLElement>(null),
    main = useRef<HTMLElement>(null),
    session = useRef(0),
    version = useRef(''),
    attempt = useRef(0);
  const retainHistory = useRef(false);
  retainHistory.current = !!cursor || archive.length > 0;
  const frames = useMemo(() => {
    if (!data?.frames.length) return [];
    const structures = new Map(data.jobs.map((j) => [j.id, j.smiles]));
    const all = [...archive, ...data.frames].map((f) => ({
      ...f,
      nodes: f.nodes.map((n) => ({ ...n, smiles: structures.get(n.id) })),
    }));
    const latest = all.at(-1)!;
    return [...all.slice(0, -1), { ...latest, nodes: data.jobs }];
  }, [archive, data]);
  const index = cursor ? frames.findIndex((f) => f.id === cursor) : frames.length - 1;
  const current = stationPage(frames[index], id).current;
  const freshSelection = useRef<string>();
  useLayoutEffect(() => {
    if (!data || cursor || id || freshSelection.current) return;
    const focus =
      data.jobs.find((j) => j.phase === 'decision' && !j.paused) ??
      data.jobs.find((j) => j.dispatch === 'pending' && !j.paused) ??
      data.jobs.find((j) => j.unread > 0) ??
      current;
    if (focus) {
      freshSelection.current = focus.id;
      select(focus.id);
    }
  }, [data, cursor, id, current]);
  const job = !cursor ? data?.jobs.find((j) => j.id === current?.id) : undefined;
  const local = watches.find((w) => w.id === intent?.transfer);
  const authorized = !!info?.authenticated;
  const projects = data?.campaigns ?? [];
  const programs = data?.programs ?? [];
  const program =
    campaignId === undefined
      ? (programs.find((g) => g.state === 'attention') ?? programs[0])
      : programs.find((g) => g.id === campaignId);
  const tree = program && !inbox;
  const campaign =
    campaignId === '' || program
      ? undefined
      : (projects.find((p) => p.id === campaignId) ??
        projects.find((p) => p.state === 'attention') ??
        projects[0]);
  const viewing = campaign && !inbox;
  const liveResearch =
    programs.some((g) => ['searching', 'hypothesizing', 'screening'].includes(g.state)) ||
    projects.some(
      (p) =>
        ['reviewing', 'planning', 'exploring'].includes(p.state) ||
        p.branches.some((b) => ['sending', 'reserved', 'verifying', 'candidate'].includes(b.stage)),
    );
  const liveDispatch = !!data?.jobs.some(
    (j) =>
      !j.paused &&
      j.dispatch &&
      ['approved', 'sending', 'verifying'].includes(j.dispatch) &&
      !j.problem &&
      !j.submission?.nextCheck,
  );
  const effective = archive.length ? before : data?.before;
  const home = (target?: string) => {
    seek(undefined);
    select(target);
    showInbox(false);
  };
  function clear() {
    session.current++;
    setCampaignId(undefined);
    showDirection(undefined);
    setLaunch(undefined);
    freshSelection.current = undefined;
    version.current = '';
    preview(undefined);
    configure(undefined);
    setSummaryOpen(false);
    display(undefined);
    older([]);
    mark(undefined);
    home();
    setup(undefined);
    ask(undefined);
    connect({ enabled: true, authenticated: false });
  }
  async function refresh() {
    const n = ++attempt.current;
    const seq = session.current;
    try {
      if (!authorized) {
        const state = await stationInfo();
        if (seq !== session.current || attempt.current !== n) return;
        connect(state);
        setOffline('');
        return;
      }
      const snapshot = await station<StationData>('state?since=' + encodeURIComponent(version.current));
      if (seq !== session.current || n !== attempt.current) return;
      setOffline('');
      if (snapshot.jobs) {
        const changedServer =
          version.current && version.current.slice(0, 36) !== snapshot.version.slice(0, 36);
        if (changedServer) {
          void stationInfo()
            .then((latest) => {
              if (session.current === seq && latest.authenticated) connect(latest);
            })
            .catch(() => {});
          preview(undefined);
          configure(undefined);
          older([]);
          mark(undefined);
          ask(undefined);
          setup(undefined);
          seek(undefined);
        }
        version.current = snapshot.version;
        display((last) => {
          if (last && snapshot.sameHistory) return { ...snapshot, frames: last.frames, before: last.before };
          if (!changedServer && last?.frames.length && last.before !== snapshot.before) {
            const old = last.frames.filter(
              (frame) =>
                !snapshot.frames.some((f) => f.id === frame.id) && frame.at <= snapshot.frames[0]?.at,
            );
            if (
              old.length &&
              retainHistory.current &&
              snapshot.frames.some((f) => f.id === last.frames.at(-1)?.id)
            )
              return { ...snapshot, frames: [...old, ...snapshot.frames], before: last.before };
          }
          return snapshot;
        });
      }
    } catch (e) {
      if (seq === session.current && n === attempt.current) {
        if (e instanceof StationFailure && e.status === 401) clear();
        else setOffline(problem(e));
      }
    }
  }
  useLayoutEffect(() => {
    if (aside.current) aside.current.scrollTop = 0;
  }, [inbox, current?.id, !!cursor]);
  useLayoutEffect(() => {
    main.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
    return () => {
      session.current++;
    };
  }, []);
  const [streamLive, setStreamLive] = useState(false);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const clearRef = useRef(clear);
  clearRef.current = clear;
  useEffect(() => {
    if (!authorized) {
      setStreamLive(false);
      return;
    }
    return subscribeStation({
      onUpdate: (ev) => {
        if (ev.version !== version.current) void refreshRef.current();
      },
      onAuthExpired: () => clearRef.current(),
      onStatus: setStreamLive,
    });
  }, [authorized]);
  useEffect(() => {
    let running = true,
      timer = 0;
    async function cycle() {
      await refresh();
      if (running)
        timer = window.setTimeout(
          cycle,
          authorized ? (streamLive ? 15000 : liveDispatch || liveResearch ? 360 : 1800) : 20000,
        );
    }
    void cycle();
    return () => {
      running = false;
      clearTimeout(timer);
    };
  }, [authorized, streamLive, liveDispatch, liveResearch]);
  async function act(task: () => Promise<void>) {
    if (busy) return;
    const seq = session.current;
    lock(true);
    warn('');
    try {
      await task();
    } catch (e) {
      if (e instanceof StationFailure && e.status === 401 && authorized) clear();
      warn(e instanceof Error ? e.message : '操作未完成。');
    } finally {
      lock(false);
      if (authorized && session.current === seq) void refresh();
    }
  }
  async function startProgram(input: ProgramInput) {
    if (!directionLaunch || busy || offline || signing.current || !authorized) return;
    const seq = session.current;
    signing.current = true;
    lock(true);
    setCampaignError('');
    warn('');
    try {
      const r = await station<{ id: string }>(directionLaunch.selection ? 'discoveries' : 'programs', {
        selection: directionLaunch.selection?.seed,
        id: directionLaunch.id,
        input,
        price: info?.roundCents,
        confirmed: true,
      });
      if (seq !== session.current) return;
      setCampaignId(r.id);
      if (directionLaunch.selection)
        try {
          const { connectBook } = await import('../frontier/book');
          await connectBook(r.id, directionLaunch.selection.seed.findingId);
        } catch {
          warn('方向已启动，本机未能保存自动回传关联。');
        }
      showDirection(undefined);
      showInbox(false);
      await refresh();
    } catch (e) {
      if (seq !== session.current) return;
      if (e instanceof StationFailure && e.status === 401) clear();
      else setCampaignError(e instanceof StationFailure ? e.message : '未收到确认，请先检查已有方向。');
      void refresh();
    } finally {
      signing.current = false;
      lock(false);
    }
  }
  async function sendProgram(key: string, rev: number, cmd: ProgramAction) {
    await act(async () => {
      await station('programs/' + key, { ...cmd, rev, confirmed: true });
    });
  }
  async function startCampaign(input: CampaignInput) {
    if (!launch || busy || offline || signing.current || !authorized) return;
    const seq = session.current;
    signing.current = true;
    lock(true);
    setCampaignError('');
    warn('');
    try {
      const r = await station<{ id: string }>('campaigns', {
        id: launch.id,
        input,
        price: info?.roundCents,
        confirmed: true,
      });
      if (seq !== session.current) return;
      setCampaignId(r.id);
      setLaunch(undefined);
      showInbox(false);
      await refresh();
    } catch (e) {
      if (seq !== session.current) return;
      if (e instanceof StationFailure && e.status === 401) clear();
      else setCampaignError(e instanceof StationFailure ? e.message : '未收到确认，请先核对已创建的项目。');
      void refresh();
    } finally {
      signing.current = false;
      lock(false);
    }
  }
  async function sendCampaign(key: string, rev: number, cmd: CampaignAction) {
    await act(async () => {
      const seq = session.current;
      const response = await station<{ seed: LoopSeed; data: ReturnType<typeof compact> }>(
        'campaigns/' + key,
        { ...cmd, rev, confirmed: true },
      );
      if (seq !== session.current) return;
      if (cmd.action === 'plan') {
        const plan = restorePlan(response.data, response.seed);
        const { run } = plan;
        if (!retain(run.result!, run.ranking!.chosen!, run.draft, plan.options).draftId)
          throw Error('无法在本机保留草稿。');
        navigate('workflow');
      }
    });
  }
  function inspect(key: string) {
    const selected = data?.jobs.find((j) => j.id === key);
    if (!selected || cursor || busy || offline || selected.paused || selected.dispatch !== 'pending') return;
    home(key);
    const seq = session.current;
    void act(async () => {
      const details = await station<StationReviewData & { ticket: string }>('jobs/' + key, {
        action: 'inspect',
        rev: selected.rev,
      });
      if (seq !== session.current) return;
      setReviewError('');
      preview(details);
      if (selected.offerId) void station('notices', { id: selected.offerId, action: 'ack' }).catch(() => {});
    });
  }
  async function confirmReview(action: 'approve' | 'withdraw') {
    if (!review || signing.current || busy || reviewError || offline || info?.canApprove === false) return;
    signing.current = true;
    const { id, rev, planId, ticket, fingerprint } = review;
    const seq = session.current;
    lock(true);
    try {
      await station('jobs/' + id, {
        action,
        rev,
        planId,
        ticket,
        fingerprint,
        confirmed: action === 'approve',
      });
      if (seq === session.current) {
        preview(undefined);
        home(id);
      }
    } catch (e) {
      if (e instanceof StationFailure && e.status === 401) clear();
      else if (seq === session.current)
        setReviewError(
          e instanceof StationFailure && e.status === 409
            ? e.message
            : '未取得明确结果，请关闭后核对提交状态，请勿重复提交。',
        );
    } finally {
      signing.current = false;
      lock(false);
      if (session.current === seq) void refresh();
    }
  }
  function openAutonomy(key: string) {
    const source = data?.jobs.find((j) => j.id === key);
    const target = source?.autonomy ? data?.jobs.find((j) => j.id === source.autonomy!.currentId) : source;
    if (!target || cursor || busy || offline) return;
    home(target.id);
    if (
      target.autonomy &&
      (['revoked', 'achieved'].includes(target.autonomy.state) || info?.canApprove === false)
    ) {
      setSummaryOpen(true);
      return;
    }
    if (
      info?.canApprove === false ||
      !info?.roundCents ||
      (target.submission && !target.autonomy) ||
      target.hasChild ||
      target.paused ||
      target.problem ||
      ['approved', 'sending', 'uncertain', 'verifying'].includes(target.dispatch ?? '')
    ) {
      aside.current?.scrollIntoView({ block: 'nearest' });
      return;
    }
    reportGrant('');
    configure(target);
  }
  async function manage(j: StationJob, action: AutonomyCommand, settings?: AutonomySettings) {
    if (busy || offline || signing.current || info?.canApprove === false) return;
    if (!settings && (action === 'authorize' || action === 'amend')) return openAutonomy(j.id);
    const seq = session.current;
    signing.current = true;
    lock(true);
    warn('');
    reportGrant('');
    try {
      await station('jobs/' + j.id, {
        action,
        settings,
        confirmed: true,
        roundCents: info?.roundCents,
        rev: j.rev,
        grantVersion: j.autonomy?.version,
        grantId: j.autonomy?.id,
      });
      if (seq === session.current) {
        configure(undefined);
        home(j.id);
        await refresh();
      }
    } catch (e) {
      if (seq !== session.current) return;
      if (e instanceof StationFailure && e.status === 401) clear();
      const text = e instanceof StationFailure ? e.message : '操作回执未确认，请核对服务器最新进度。';
      if (settings) reportGrant(text);
      else warn(text);
      void refresh();
    } finally {
      signing.current = false;
      lock(false);
    }
  }
  async function add(binding: WatchRequest) {
    const parent = intent?.parent;
    const seed = seeds.find((s) => s.target.id === binding.targetId);
    const branch = project?.branches.find(
      (b) => b.run.result?.id === seed?.target.resultId && b.run.ranking?.chosen?.id === seed?.target.routeId,
    );
    const route = branch?.run.ranking?.chosen;
    const result = await station<{ id: string }>('jobs', {
      initialRoute:
        !parent && info?.roundCents && route && new Blob([JSON.stringify(route)]).size < 320 * 1024
          ? route
          : undefined,
      binding,
      seed: parent ? undefined : seed,
      reuseId: parent || seed ? undefined : reusable.find((j) => j.target.id === binding.targetId)?.id,
      parentId: parent?.id,
      parentRev: parent?.rev,
    });
    for (const w of watches)
      if (
        w.latest.experimentId === binding.snapshot.experimentId &&
        w.binding.metric === binding.metric &&
        w.latest.version === binding.snapshot.version &&
        w.batch === binding.snapshot.batchId &&
        !w.paused
      )
        useLoops.getState().pause(w.id);
    setCampaignId('');
    home(result.id);
    await refresh();
  }
  async function send(j: StationJob, action: string, direction?: Direction) {
    await act(async () => {
      const ticket = session.current;
      const payload = await station<{ data: ReturnType<typeof compact>; seed: LoopSeed }>('jobs/' + j.id, {
        action,
        rev: j.rev,
        direction,
      });
      if (ticket !== session.current) return;
      if (action === 'plan') {
        const plan = restorePlan(payload.data, payload.seed);
        const { run } = plan;
        if (!retain(run.result!, run.ranking!.chosen!, run.draft, plan.options).draftId)
          throw Error('未能保留独立草稿。');
        navigate('workflow');
      }
    });
  }
  useLayoutEffect(() => {
    const answer = (q: string) => {
      if (!authorized || !data) return { title: '服务器值守', text: '请先进入已启用的值守台。' };
      if (
        program &&
        tree &&
        /方向|实测|项目|研究|目标|分配|额度|假设|文献|候选|依据|进度|实验|收率|预算|达标|分子|论文|检索|来源|筛选/.test(
          q,
        )
      )
        return { title: program.topic, text: programBrief(program, q) };
      if (
        campaign &&
        viewing &&
        /项目|团队|研究|分支|实验|复盘|策略|预算|进度|淘汰|成员|计划|来源|结果|收率|决策|衍生|路线/.test(q)
      )
        return { title: '自主项目 · ' + campaign.target.name, text: campaignBrief(campaign) };
      if (/预算|授权|自主研究|剩余|几轮|达标/.test(q)) {
        const a = current?.autonomy;
        if (!a)
          return {
            title: '自主研究',
            text: '请选择一个已绑定 ACCS 的实验，点击「设置自主授权」。未确认授权时不会自动提交。',
          };
        return {
          title: cursor ? '当时的研究授权' : '自主研究进展',
          text: [
            a.message,
            '目标 ' +
              metrics[current!.metric] +
              ' ' +
              (a.goal.operator === 'gte' ? '≥' : '≤') +
              a.goal.value +
              current!.unit +
              '，最近实测 ' +
              (a.latest === undefined ? '待测' : a.latest + current!.unit),
            '已新增 ' + a.usedRounds + ' / ' + a.maxRounds + ' 轮，预留 ' + a.reservedRounds + ' 轮。',
            '已占用 ¥' +
              (a.committedCents / 100).toFixed(2) +
              '，预留 ¥' +
              (a.reservedCents / 100).toFixed(2) +
              '，可用 ¥' +
              ((a.budgetCents - a.committedCents - a.reservedCents) / 100).toFixed(2) +
              '。按单轮上限记账。',
            '允许方向 · ' + a.directions.map((k) => directions[k]).join('、'),
          ].join('\n'),
        };
      }
      if (/通知|待办|裁决|审核/.test(q))
        return {
          title: '待处理事件',
          text:
            '未读 ' +
            data.unread +
            ' 条。' +
            (data.jobs
              .filter(
                (j) =>
                  (j.autonomy?.state === 'attention' && j.autonomy.currentId === j.id) ||
                  j.phase === 'decision' ||
                  j.phase === 'blocked' ||
                  j.dispatch === 'pending' ||
                  j.dispatch === 'uncertain',
              )
              .map((j) => '#' + j.experimentId + ' · ' + j.last)
              .join('\n') || '暂无待审、待裁决或受阻任务。'),
        };
      if (!current) return { title: '服务器值守', text: '选择已完成的真实路线，接入一个 ACCS 实验。' };
      return {
        title: cursor ? '历史快照' : '实验 #' + current.experimentId,
        text: [
          offline,
          current.status,
          stateText(current),
          job?.problem || job?.last || frames[index]?.title,
          job?.description,
          job?.team.map((m) => m.role + ' · ' + (m.text || '等待意见')).join('\n'),
          job?.proposal?.description,
        ]
          .filter(Boolean)
          .join('\n'),
      };
    };
    const tools: LensTools = {
      key: 'station-' + (current?.id || '') + '-' + (cursor || 'now'),
      title: '服务器值守',
      campaignCommand: tree || viewing ? (text) => control.current(text) : undefined,
      hint: '查询值守记录、分歧与草稿',
      context: '企业值守记录仅在本界面查询。',
      suggestions: tree
        ? ['研究方向进度', '跨项目预算如何分配？', '候选分子有什么依据？']
        : campaign && viewing
          ? ['当前研究进度', '项目预算还剩多少？', '为什么淘汰分支？']
          : [
              current?.autonomy ? '自主研究还剩多少预算？' : '有哪些待审核的方案？',
              '当前实验进度',
              '复盘意见是什么？',
            ],
      answer,
      submit: (q) => {
        if (/^(?:打开|查看)?(?:自主)?研究简报$/.test(q) && data?.jobs.some((j) => j.autonomy)) {
          setSummaryOpen(true);
          return { title: '研究简报', text: '已汇总最新实测、分歧和预算，可直接定位各轮实验。' };
        }
        if (/^(?:打开|查看)?(?:通知中心|值守通知)$/.test(q) && authorized) showInbox(true);
        return /项目|方向|假设|文献|候选|依据|目标|收率|分子|论文|检索|筛选|来源|分支|淘汰|衍生|预算|授权|达标|自主研究|值守|实测|复盘|进度|裁决|审核|分歧|草稿|通知|预测|偏差|下一轮/.test(
          q,
        )
          ? answer(q)
          : null;
      },
      execute: () => '请在值守台核对当前版本后操作。',
    };
    useAssistant.setState({ lens: tools });
    return () => {
      if (useAssistant.getState().lens === tools) useAssistant.setState({ lens: undefined });
    };
  }, [authorized, data, cursor, current, offline, frames, index, job, campaign, viewing, tree, program]);
  const disabled = busy || !!offline;
  const active =
    (data?.jobs.filter((j) => !j.paused).length ?? 0) +
    projects.reduce((n, p) => n + Number(!['achieved', 'stopped', 'paused'].includes(p.state)), 0);
  const reusable = data?.jobs.filter((j) => j.round === 1 && j.phase !== 'archived' && !j.problem) ?? [];
  const targets = [
    ...new Map(
      [...seeds.map((s) => s.target), ...reusable.map((j) => j.target)].map((t) => [t.id, t]),
    ).values(),
  ];
  const allowed = !!info?.accs && !!targets.length;
  const pending = data?.jobs.filter((j) => j.dispatch === 'pending' && !j.paused) ?? [];
  const changed = review && data?.jobs.find((j) => j.id === review.id)?.rev !== review.rev;
  return (
    <main ref={main} tabIndex={-1} className="studio-main lens-host ps-host" aria-label="服务器值守">
      <div className="ps-shell sv-shell" data-campaign={!!viewing || !!tree}>
        <header className="ps-header">
          <button className="ps-button ps-back" aria-label="收起服务器值守" onClick={onClose}>
            <ArrowLeft size={16} />
          </button>
          <div className="ps-title">
            <h1>{tree ? '科研知识树' : viewing ? '自主研究' : '服务器值守'}</h1>
            {authorized && (projects.length > 0 || programs.length > 0) && (
              <select
                className="cp-project"
                aria-label="切换研究项目"
                value={program?.id ?? campaign?.id ?? ''}
                onChange={(e) => {
                  setCampaignId(e.target.value);
                  showInbox(false);
                }}
              >
                <option value="">实验值守台</option>
                {programs.map((g) => (
                  <option key={g.id} value={g.id}>
                    方向 · {g.topic}
                  </option>
                ))}
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.target.name} · {p.id.slice(0, 6).toUpperCase()}
                  </option>
                ))}
              </select>
            )}
            <span data-warn={!!offline || !info?.enabled}>
              {offline
                ? '连接中断'
                : authorized
                  ? tree && program
                    ? program.papers.length + ' 篇 · ' + program.hypotheses.length + ' 条假设'
                    : viewing && campaign
                      ? '第 ' + campaign.round + ' 代 · ' + campaign.branches.length + ' 条分支'
                      : '在线 · ' + active + ' 项跟踪中'
                  : info?.enabled
                    ? '待登录'
                    : info
                      ? '未启用'
                      : '连接中'}
            </span>
          </div>
          <div className="ps-actions">
            <button className="ps-button" onClick={branches}>
              <GitBranch size={14} />
              多分支研究
            </button>
            <button className="ps-button" onClick={() => openLens({ seminar: true })}>
              <Radio size={14} />
              持续研讨
            </button>
            {campaign?.programId && (
              <button className="ps-button" onClick={() => setCampaignId(campaign.programId)}>
                返回知识树
              </button>
            )}
            <button
              className="ps-button uf-discover"
              onClick={() => openLens({ frontier: true })}
              disabled={busy}
            >
              <GitBranch size={15} />
              自主发现
            </button>
            <button className="ps-button kp-start" onClick={() => beginProgram()} disabled={busy}>
              <Layers size={15} />
              方向探索
            </button>
            <button className="ps-button cp-start" disabled={busy} onClick={() => newCampaign()}>
              <Orbit size={15} />
              一句话研究
            </button>
            {authorized && (
              <>
                {data?.jobs.some((j) => !!j.autonomy) && (
                  <button
                    className="ps-button sv-report"
                    aria-label="研究简报"
                    title="查看所有自主研究进度"
                    onClick={() => setSummaryOpen(true)}
                  >
                    <Layers size={14} />
                    <span>研究简报</span>
                  </button>
                )}
                <button
                  className="ps-button"
                  aria-label="通知中心"
                  aria-pressed={inbox}
                  onClick={() => {
                    showInbox(!inbox);
                    if (!inbox && window.innerWidth <= 930) aside.current?.scrollIntoView({ block: 'start' });
                  }}
                >
                  <Bell size={15} />
                  通知中心{!!data?.unread && <b className="sv-count">{data.unread}</b>}
                </button>
                {!viewing && !tree && (
                  <button
                    className="ps-button ps-primary"
                    disabled={disabled || !allowed}
                    title={allowed ? '选择研究分支与 ACCS 实验' : '需已完成的真实研究分支与已配置的 ACCS'}
                    onClick={() => setup({})}
                  >
                    <Plus size={15} />
                    接入实验
                  </button>
                )}
                <button
                  className="ps-button"
                  aria-label="退出值守台"
                  title="退出登录，后台继续运行"
                  disabled={busy}
                  onClick={() =>
                    act(async () => {
                      await station('logout', {});
                      clear();
                    })
                  }
                >
                  <LogOut size={15} />
                </button>
              </>
            )}
          </div>
        </header>
        {(offline || error) && (
          <div className="sv-error" role="alert">
            <CircleAlert size={16} />
            {offline || error}
            <button
              className="sv-link"
              onClick={() => {
                warn('');
                void refresh();
              }}
            >
              {offline ? '重连' : '知道了'}
            </button>
          </div>
        )}
        {tree && program ? (
          <ProgramDesk
            key={program.id}
            program={program}
            disabled={disabled}
            reviewer={!!info?.canApprove}
            control={control}
            send={sendProgram}
            onProject={(target) => setCampaignId(target)}
          />
        ) : viewing && campaign ? (
          <CampaignDesk
            key={campaign.id}
            project={campaign}
            control={control}
            disabled={disabled}
            reviewer={!!info?.canApprove && !campaign.programId}
            send={sendCampaign}
          />
        ) : (
          <div className="sv-grid">
            <div className="ps-visual">
              <div className="ps-stage">
                <StationSpace
                  onAutonomy={
                    !disabled && !cursor && info?.canApprove && info?.roundCents ? openAutonomy : undefined
                  }
                  onReview={disabled || cursor ? undefined : inspect}
                  frames={frames}
                  selected={current?.id}
                  index={index < 0 ? frames.length - 1 : index}
                  onIndex={(i) => {
                    seek(i === frames.length - 1 ? undefined : frames[i]?.id);
                    showInbox(false);
                  }}
                  onSelect={(key) => {
                    select(key);
                    showInbox(false);
                  }}
                />
              </div>
              <footer className="sv-bottom">
                <span>
                  <Server size={14} />
                  {authorized ? (info.models?.length || 0) + ' 个常驻模型' : '团队共享空间'}
                </span>
                <span>
                  <ShieldCheck size={14} />
                  {info?.submissionEnabled
                    ? info.canApprove
                      ? info.roundCents
                        ? 'ACCS · 依授权创建草稿'
                        : 'ACCS · 审核后建草稿'
                      : 'ACCS · 仅查看方案'
                    : 'ACCS 只读'}
                </span>
                {!!pending.length && (
                  <button
                    className="sv-link"
                    disabled={disabled}
                    onClick={() => {
                      const i = (pending.findIndex((j) => j.id === id) + 1) % pending.length;
                      home(pending[i].id);
                    }}
                  >
                    待审核 {pending.length} 项<ArrowRight size={13} />
                  </button>
                )}
                {!!effective && (
                  <button
                    className="sv-link"
                    disabled={disabled}
                    onClick={() =>
                      act(async () => {
                        const rows = await station<Pick<StationData, 'frames' | 'before'>>(
                          'state?before=' + effective,
                        );
                        older((a) => [...rows.frames, ...a]);
                        mark(rows.before);
                        seek(rows.frames[0]?.id);
                      })
                    }
                  >
                    <History size={13} />
                    更早记录
                  </button>
                )}
                <button className="sv-link" onClick={() => useAssistant.getState().show()}>
                  <MessageCircle size={14} />
                  问助理
                </button>
              </footer>
            </div>
            <aside ref={aside} className="sv-aside" aria-label="值守详情">
              {(launch || directionLaunch) && info?.enabled && !authorized && (
                <p role="status" className="sv-summary">
                  目标已留在本机。登录后核对授权范围，当前尚未启动。
                </p>
              )}
              {!authorized ? (
                <StationGate
                  info={info}
                  disabled={busy}
                  onBranches={branches}
                  login={(token, keep) =>
                    act(async () => {
                      const next = await station<StationInfo>('login', { token, keep });
                      session.current++;
                      connect(next);
                    })
                  }
                />
              ) : !data ? (
                <p>正在读取值守记录…</p>
              ) : inbox ? (
                <StationInboxPanel
                  data={data}
                  info={info}
                  projects={projects}
                  programs={programs}
                  cursor={cursor}
                  disabled={disabled}
                  onClose={() => showInbox(false)}
                  onInspect={inspect}
                  onSelectCampaign={setCampaignId}
                  onFocusJob={home}
                  onAck={(noticeId) =>
                    void act(async () => {
                      await station('notices', { action: 'ack', id: noticeId });
                    })
                  }
                  onRetry={(noticeId) =>
                    void act(async () => {
                      await station('notices', { action: 'retry', id: noticeId });
                    })
                  }
                />
              ) : cursor ? (
                <StationHistoryPanel
                  current={current}
                  frames={frames}
                  index={index}
                  selectedId={id}
                  onReturnLive={home}
                  onSelectFrame={(frameId, watchId) => {
                    seek(frameId);
                    select(watchId);
                  }}
                />
              ) : (
                <>
                  {job ? (
                    <StationJobPanel
                      key={job.id}
                      job={job}
                      info={info}
                      manage={(cmd) => void manage(job, cmd)}
                      disabled={disabled}
                      onAct={(a) => void send(job, a)}
                      onBind={() => setup({ parent: job })}
                      onInspect={() => inspect(job.id)}
                      openChild={home}
                      onRequest={ask}
                    />
                  ) : (
                    <>
                      <div className="sv-symbol">
                        <Orbit size={30} />
                      </div>
                      <h2>从目标开始研究</h2>
                      <button className="ps-button ps-primary" onClick={() => newCampaign()}>
                        <Orbit size={15} />
                        输入研究目标和预算
                      </button>
                      <p>
                        {!info.accs
                          ? '尚未配置 ACCS 只读服务。请在服务器设置企业入口与认证。'
                          : !seeds.length
                            ? '如需接入已有实验，可先在多分支研究完成一条本机或内网真实路线。'
                            : '已有 ' +
                              seeds.length +
                              ' 条可关联路线。选择实验并核对批次后，即可关掉浏览器。'}
                      </p>
                      {!seeds.length && (
                        <button className="ps-button" onClick={branches}>
                          <GitBranch size={14} />
                          创建研究分支
                        </button>
                      )}
                    </>
                  )}
                  {watches
                    .filter((w) => w.seed && !w.paused && info.accs)
                    .map((w) => (
                      <button className="sv-link" key={w.id} onClick={() => setup({ transfer: w.id })}>
                        接管本机 #{w.latest.experimentId}
                        <ArrowRight size={14} />
                      </button>
                    ))}
                  <details className="sv-status">
                    <summary>
                      <Radio size={14} />
                      服务与通知
                    </summary>
                    <p>
                      {info.webhook ? '已接入内网通知网关' : '仅站内通知，未配置推送网关'} ·{' '}
                      {info.accs ? '已配置 ACCS' : 'ACCS 未配置'}
                    </p>
                    <p>{info.models?.map((m) => m.id + ' · ' + m.model).join(' / ') || '未配置复盘模型'}</p>
                    <p>
                      每项任务独立核对。退出和关页不影响后台运行。
                      {info.submissionEnabled
                        ? info.roundCents
                          ? '逐轮审核或授权内创建 ACCS 草稿，不执行实验。'
                          : '逐轮确认后仅创建 ACCS 草稿并接续，不执行实验。'
                        : '未启用草稿创建，当前仅能读取企业实验。'}
                    </p>
                  </details>
                </>
              )}
            </aside>
          </div>
        )}
        {directionLaunch && info && (authorized || !info.enabled) && (
          <ProgramLaunch
            key={directionLaunch.id}
            info={info}
            text={directionLaunch.text}
            selection={directionLaunch.selection}
            busy={busy || !!offline}
            error={campaignError || offline}
            onClose={() => showDirection(undefined)}
            onStart={startProgram}
          />
        )}
        {launch && info && (authorized || !info.enabled) && (
          <CampaignLaunch
            key={launch.id + (authorized ? 'auth' : 'guest')}
            text={launch.text}
            info={info}
            busy={busy || !!offline}
            error={campaignError || offline}
            onStart={startCampaign}
            onClose={() => setLaunch(undefined)}
          />
        )}
        {authorized && data && summaryOpen && (
          <AutonomyReport
            jobs={data.jobs}
            open
            onClose={() => setSummaryOpen(false)}
            focus={(target) => {
              setSummaryOpen(false);
              home(target);
            }}
          />
        )}
        {authorized && info && grantJob && (
          <AutonomyDialog
            job={grantJob}
            info={info}
            busy={busy}
            error={grantError}
            onClose={() => configure(undefined)}
            onSave={(settings) => void manage(grantJob, grantJob.autonomy ? 'amend' : 'authorize', settings)}
          />
        )}
        {review && authorized && (
          <StationReview
            key={review.ticket}
            review={review}
            busy={busy}
            error={
              reviewError ||
              (info?.canApprove === false ? '当前仅查看，请使用审核口令重新登录后提交。' : '') ||
              (!busy && (offline || changed) ? '审核依据或连接已变化，请关闭后重新核对。' : '')
            }
            onClose={() => preview(undefined)}
            onConfirm={(a) => void confirmReview(a)}
          />
        )}
        <WatchDialog
          station
          open={!!intent && authorized}
          history={history}
          options={
            intent?.parent?.nextTarget
              ? [intent.parent.nextTarget]
              : local?.seed
                ? [local.seed.target]
                : targets
          }
          initialExperiment={local?.latest.experimentId}
          onSave={add}
          onClose={() => setup(undefined)}
        />
        <StationConfirmModal
          request={request}
          disabled={disabled}
          onClose={() => ask(undefined)}
          onConfirm={(req) => {
            ask(undefined);
            void send(req.j, req.action, req.direction);
          }}
        />
      </div>
    </main>
  );
}
