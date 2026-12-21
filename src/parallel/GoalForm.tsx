import { EvolutionSwitch } from './EvolutionDesk';
import { PoolEntryButton } from './PoolSettings';
import type { PoolEntry } from './pool-types';
import { Network, Boxes } from 'lucide-react';
import { FleetEntry } from './Arbitration';
import type { SeatRef } from './council-types';
import { ArrowUpRight, GitFork, Check, FlaskConical, BookOpen, Route } from 'lucide-react';
import { planGoal, type Goal } from '../assistant/mission/intent';
import { begin, inferenceSettings, preferenceNames } from '../assistant/mission/engine';
import { routeLabel, type ResearchSource } from '../assistant/providers';
import { intranetRouteEnabled } from '../services/network';
import { EXAMPLES } from '../data/examples';
import type { ParallelProject } from './types';

export function readGoal(text: string, target: string | undefined, source: ResearchSource) {
  if (
    /(?:不要|先别|取消|停止|暂停|不用|请勿|暂不)(?:启动|开始|进行|创建|自动|多分支|并行|自主|这个|此次)*(?:研究|推理|分支)|^(?:如果|假设|假如)/.test(
      text.trim(),
    )
  )
    throw Error('未启动研究。请提供一个明确的目标。');
  const normalized = text
    .replace(
      /(?:让|请|由|启动|开始)?(?:多角色|多智能体|研究组|智能体团队)(?:共同|协作|协同|研讨|讨论)?(?:研究)?[，,：:]?/g,
      '研究',
    )
    .replace('五策略模式', '')
    .replace(/(?:请|让|用|通过|使用)?(?:模型池|自动组队|自主组队)(?:自动组队|自主组队)?[，,：:]?/g, '')
    .replace(/^(?:请|帮我|我想)?(?:自主探索|自主研究|智能研究|动态研究|自主分析|自动研究|探索)/, '研究')
    .replace(
      /^(?:帮我|请|我想)?(?:给|为)(.+?)(?:创建|建立|开设)(?:[一二两三四五1-5]|多)[个条]?分支/,
      '研究$1',
    )
    .replace(
      /(?:开启|创建|开始|做|启动|开设)?(?:多|[一二两三四五1-5]个?|并行|多个)(?:个|条|种)?(?:研究)?(?:分支|策略|方向)(?:研究)?[，,：:]?/g,
      '研究',
    )
    .replace(/研究研究/g, '研究');
  const parsed = planGoal(normalized, target, true, source);
  if (!parsed || 'error' in parsed)
    throw Error(parsed?.error || '请提供一个明确的研究目标，如“研究阿司匹林”或单分子 SMILES。');
  if (parsed.scope !== 'full')
    throw Error('多分支研究包含实验评审。如仅需结构或路线，请使用自主研究的单项任务。');
  return { ...parsed, text };
}
export function previewGoal(
  text: string,
  current: string | undefined,
  source: ResearchSource,
  adaptive = false,
): ParallelProject {
  let goal: Goal;
  try {
    goal = readGoal(text, current, source);
  } catch {
    goal = { text: '', scope: 'full', preference: 'score', routeSource: source, target: EXAMPLES[0] };
  }
  return {
    id: '',
    startedAt: '',
    updatedAt: '',
    goal,
    branches: adaptive
      ? []
      : (['score', 'shortest', 'available'] as const).map((preference, i) => ({
          id: 'ABC'[i],
          name: preferenceNames[preference],
          startedAt: '',
          updatedAt: '',
          options: inferenceSettings(goal),
          run: { ...begin({ ...goal, preference }), status: 'paused' },
        })),
  };
}
interface Props {
  seats: SeatRef[];
  pool: PoolEntry[];
  poolActive: boolean;
  openPool: () => void;
  openModels: () => void;
  adaptive: boolean;
  council: boolean;
  setCouncil: (next: boolean) => void;
  setAdaptive: (flag: boolean) => void;
  text: string;
  edit: (text: string) => void;
  source: ResearchSource;
  setSource: (source: ResearchSource) => void;
  onSubmit: () => void;
  error: string;
  replace?: boolean;
  current?: string;
}
export function GoalForm({
  seats,
  pool,
  poolActive,
  openPool,
  openModels,
  adaptive,
  council,
  setCouncil,
  setAdaptive,
  text,
  edit,
  source,
  setSource,
  onSubmit,
  error,
  replace,
  current,
}: Props) {
  return (
    <form
      className="ps-goal"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <div className="ps-prompt">
        <GitFork size={22} />
        <h2>{adaptive ? '从一个目标开始探索' : '三个方向独立对照'}</h2>
      </div>
      <p>
        {adaptive
          ? council
            ? poolActive
              ? '按目标匹配专长、组建主研团队。出现分歧或证据缺口时，自动邀请待命模型复核。'
              : seats.length
                ? '第一席负责组队。每位成员独立选择候选，讨论后分别提交评审意见。'
                : '模型按目标组建研究组，成员各自设计选路策略、提出质疑，再逐步复查文献和草稿。'
            : '让大模型按目标组合策略，根据推理与文献动态调整分支，最后给出可追溯的推荐。'
          : source === 'demo'
            ? '演示使用内置路线与参考模板，按三种固定策略运行。'
            : '分别按评分、步数与原料可得性推理并搭建实验草稿。'}
      </p>
      {source !== 'demo' && (
        <div className="ps-tabs gd-toggle cv-modes" role="group" aria-label="研究模式">
          <button
            type="button"
            className="ps-button"
            aria-pressed={council}
            onClick={() => {
              setAdaptive(true);
              setCouncil(true);
            }}
          >
            多角色研讨
          </button>
          <button
            type="button"
            className="ps-button"
            aria-pressed={adaptive && !council}
            onClick={() => {
              setAdaptive(true);
              setCouncil(false);
            }}
          >
            五策略决策
          </button>
          <button
            type="button"
            className="ps-button"
            aria-pressed={!adaptive}
            onClick={() => setAdaptive(false)}
          >
            固定三策略
          </button>
        </div>
      )}
      {council && (
        <div className="pt-launch">
          {seats.length && !poolActive ? (
            <>
              <FleetEntry seats={seats} open={openModels} />
              <button className="ps-button" type="button" aria-label="模型池" onClick={openPool}>
                <Boxes size={16} />
                模型池
              </button>
            </>
          ) : (
            <>
              <PoolEntryButton entries={pool} open={openPool} active={poolActive} />
              {!poolActive && (
                <button
                  type="button"
                  className="ps-button"
                  aria-label="成员模型"
                  title="手动配置成员模型"
                  onClick={openModels}
                >
                  <Network size={15} />
                  成员模型
                </button>
              )}
            </>
          )}
        </div>
      )}
      <label>
        研究目标
        <textarea
          aria-label="多分支研究目标"
          rows={3}
          required
          maxLength={2000}
          value={text}
          placeholder="例如，研究阿司匹林，重视文献和原料可得性"
          onChange={(e) => edit(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
        />
      </label>
      <div className="ps-samples">
        {current && (
          <button className="ps-button" type="button" onClick={() => edit('研究当前分子')}>
            当前分子
          </button>
        )}
        {EXAMPLES.slice(0, 3)
          .filter((x) => x.id !== 'benzene')
          .map((x) => (
            <button type="button" className="ps-button" key={x.id} onClick={() => edit('研究' + x.name)}>
              {x.name}
            </button>
          ))}
      </div>
      <label>
        推理来源
        <select
          aria-label="多分支推理来源"
          value={source}
          onChange={(e) => setSource(e.target.value as ResearchSource)}
        >
          <option value="local">{routeLabel('local')} · AiZynthFinder</option>
          {intranetRouteEnabled() && <option value="intranet">内网模型 · 企业路线服务</option>}
          <option value="demo">内置演示 · 仅示例</option>
        </select>
      </label>
      <div className="ps-journey">
        <Route size={15} />
        路线推理
        <i />
        {source !== 'demo' && (
          <>
            <BookOpen size={15} />
            文献检索
            <i />
          </>
        )}
        <FlaskConical size={15} />
        实验草稿
      </div>
      {error && (
        <div role="alert" className="ps-error">
          {error}
        </div>
      )}
      {replace && <p className="ps-caution">启动后将停止并替换本轮研究。请先保留需要的分支。</p>}
      {adaptive && council && poolActive && <EvolutionSwitch />}
      <button className="ps-button ps-primary" disabled={!text.trim()}>
        {replace ? '确认替换并启动' : '启动多分支研究'}
        <ArrowUpRight size={17} />
      </button>
      <small>
        <Check size={14} />
        {source === 'demo'
          ? '演示使用参考模板，不检索文献。'
          : source === 'intranet'
            ? '目标与推理设置将提交至内网路线服务。'
            : '逆合成在本机运行，失败时不切换来源。'}
        <br />
        {adaptive
          ? council
            ? poolActive
              ? '结论确认后可自动发送匿名挑战给参研模型，每次最多 3 题。'
              : seats.length
                ? '各模型分开选路与投票，交换讨论和证据摘要。意见不一致时由你裁决。'
                : '共用同一个模型。如需分别连接内网模型，请打开「成员模型」。'
            : '本机或内网模型将收到研究目标和指标摘要。首轮 1–5 条，累计最多 8 条。'
          : '草稿仅供评审，确认保留后才写入工作台。'}
      </small>
    </form>
  );
}
