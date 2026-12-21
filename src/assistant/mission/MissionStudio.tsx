import { useStudyBadge } from '../../parallel/entry';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  Atom,
  Beaker,
  BookOpen,
  Boxes,
  Check,
  ChevronRight,
  CircleAlert,
  Database,
  Download,
  FastForward,
  FileText,
  FlaskConical,
  GitBranch,
  ListChecks,
  MessageCircle,
  Minus,
  Orbit,
  Pause,
  Play,
  Plus,
  Radar,
  RefreshCw,
  Search,
  Sparkles,
  Square,
  X,
  Undo2,
} from 'lucide-react';
import { serviceName } from '../client';
import { bundledLocation, modelLabel, replyLabel, routeLabel, type ResearchSource } from '../providers';
import { intranetRouteEnabled } from '../../services/network';
import { hasReference } from './analysis';
import { EXAMPLES } from '../../data/examples';
import Library from '../../evidence/Library';
import { EvidenceDialog, LiveEvidence } from '../../evidence/Desk';
import { LabView } from '../../lab/LabView';
import type { View } from '../../components/StudioHeader';
import type { OpenScenario } from '../actions';
import Thumbnail from '../../spatial/Thumbnail';
import { Orb } from '../Orb';
import { useResearch, type Research } from './useResearch';
import { preferenceNames, stages, type Step, type Run, scopeNames } from './engine';
import MoleculeStage from './MoleculeStage';
import './studio.css';

const glyphs = {
  structure: Atom,
  search: Search,
  rank: GitBranch,
  evidence: FileText,
  lab: FlaskConical,
  check: ListChecks,
  report: FileText,
};
const stateNames = {
  running: '研究中',
  paused: '已暂停',
  blocked: '需要调整',
  complete: '研究完成',
  stopped: '已停止',
  error: '执行中断',
};
const ordinal = (i: number) => String(i + 1).padStart(2, '0');
const initialSteps = Object.keys(stages) as Step[];

function stepLabel(step: Step, local: boolean) {
  if (local && step === 'search') return '逆合成预测';
  if (local && step === 'lab') return '路线评审';
  return stages[step][0];
}
function stepNote(step: Step, source: ResearchSource) {
  if (source === 'intranet' && step === 'search') return '正在通过内网路线服务预测候选';
  const local = source !== 'demo';
  if (local && step === 'search') return 'AiZynthFinder 正在预测候选并核对 PaRoutes 参考库';
  if (local && step === 'lab') return '按预测反应图生成待评审草稿';
  return stages[step][1];
}

function Controls({ s }: { s: Research }) {
  const parallel = useStudyBadge();
  const { run } = s;
  const [newTask, setNewTask] = useState(false);
  return (
    <header className="ms-head">
      <div className="ms-brand">
        <Orb small />
        <strong>自主研究</strong>
        <span>Synapse</span>
      </div>
      {!run && intranetRouteEnabled() ? (
        <select
          aria-label="研究推理来源"
          className="ms-source-choice"
          value={s.routeChoice ?? 'auto'}
          onChange={(e) =>
            s.setRouteChoice(e.target.value === 'auto' ? undefined : (e.target.value as ResearchSource))
          }
        >
          <option value="auto">自动 · 内网</option>
          <option value="intranet">内网模型</option>
          <option value="local">{routeLabel('local')}</option>
          <option value="demo">仅演示</option>
        </select>
      ) : (
        <span className="ms-badge" data-local={s.prediction} title={run?.result?.model?.name}>
          {run?.goal.scope === 'structure'
            ? '结构观察'
            : !run && !s.routeChoice
              ? '自动选源'
              : s.backend === 'local'
                ? 'AiZynth · ' + bundledLocation()
                : routeLabel(s.backend)}
        </span>
      )}
      {run && (
        <span className="ms-state" role="status">
          <i />
          {stateNames[run.status]} <em>R{run.revision}</em>
        </span>
      )}
      <div className="ms-run-tools">
        <button
          type="button"
          className="ms-fork-launch"
          title={parallel.total ? '回到多分支研究' : '让模型按目标规划分支'}
          aria-label="多分支研究"
          onClick={() => s.parallel(s.run ? undefined : s.input)}
        >
          <GitBranch />
          <span>{parallel.total ? '分支 ' + parallel.done + '/' + parallel.total : '多分支研究'}</span>
        </button>
        {!run && <Library />}
        {run && (
          <>
            {s.canUndo && (
              <button onClick={s.undo} aria-label="撤回调整" title="撤回调整">
                <Undo2 />
                <span>撤回调整</span>
              </button>
            )}
            {(s.playing || s.paused) && (
              <button
                aria-label="加速执行"
                title="切换浏览速度"
                className="ms-speed"
                aria-pressed={s.fast}
                onClick={() => s.setFast(!s.fast)}
              >
                <FastForward />
                {s.fast ? '4×' : '1×'}
              </button>
            )}
            {s.playing ? (
              <button aria-label="暂停任务" title="暂停任务" onClick={s.pause}>
                <Pause />
                <span>暂停</span>
              </button>
            ) : run.status === 'blocked' ? (
              <button onClick={() => (run.result?.routes.length ? s.change('取消限制') : s.ask('重新预测'))}>
                <RefreshCw />
                <span>{run.result?.routes.length ? '取消限制' : '重新预测'}</span>
              </button>
            ) : run.status !== 'complete' ? (
              <button aria-label="继续任务" title="继续任务" onClick={s.resume}>
                <Play />
                <span>继续</span>
              </button>
            ) : null}
            {(s.playing || s.paused) && (
              <button aria-label="停止任务" title="停止任务" onClick={s.stop}>
                <Square />
              </button>
            )}
            <button
              aria-label="新建研究"
              title="新建研究"
              onClick={() => {
                s.pause();
                setNewTask(true);
              }}
            >
              <Plus />
              <span>新研究</span>
            </button>
          </>
        )}
        <button title="收起研究" aria-label="收起研究" onClick={s.close}>
          <Minus />
        </button>
      </div>
      {newTask && (
        <div className="ms-reset" role="alert">
          <p>开启新研究会清空本次任务与对话。已保留的批次和草稿不受影响。</p>
          <div>
            <button onClick={() => setNewTask(false)}>取消</button>
            <button
              className="ms-primary"
              onClick={() => {
                s.clear();
                setNewTask(false);
              }}
            >
              开启新研究
            </button>
          </div>
        </div>
      )}
    </header>
  );
}

function Timeline({ s }: { s: Research }) {
  const { run } = s;
  return (
    <nav className="ms-timeline" aria-label="研究步骤">
      {(run?.plan ?? initialSteps).map((step, i) => {
        const done = !!run?.logs[step] && !(step === 'rank' && run.status === 'blocked');
        const live = run?.stage === step;
        const Icon = glyphs[step];
        return (
          <button
            key={step}
            disabled={!run || (!live && !done)}
            title={stepNote(step, s.backend)}
            aria-label={stepLabel(step, s.prediction)}
            data-done={done}
            data-live={live}
            aria-current={s.stage === step && run ? 'step' : undefined}
            onClick={() => s.inspect(step)}
          >
            <span>{done && !live ? <Check /> : <Icon />}</span>
            <b>{stepLabel(step, s.prediction)}</b>
          </button>
        );
      })}
    </nav>
  );
}

function SampleBar({ s }: { s: Research }) {
  return (
    <div className="ms-samples">
      {EXAMPLES.map((x) => (
        <button key={x.id} aria-pressed={s.target.id === x.id} onClick={() => s.chooseSample(x)}>
          <strong>{x.name}</strong>
          <small>{x.formula}</small>
        </button>
      ))}
    </div>
  );
}

function Candidates({ s, run }: { s: Research; run: Run }) {
  return (
    <div className="ms-candidates" data-model={s.prediction} aria-label="当前批次的路线">
      {run.result?.routes.map((r, i) => {
        const blocked = run.ranking?.blocked.some((b) => b.id === r.id);
        const selected = run.ranking?.chosen?.id === r.id;
        return (
          <button
            key={r.id}
            aria-pressed={selected ?? false}
            aria-label={'改用第 ' + (i + 1) + ' 条 · ' + r.name}
            disabled={blocked || selected}
            title={run.ranking?.comparisons.find((x) => x.route.id === r.id)?.note ?? r.name}
            onClick={() => s.change('改用第 ' + (i + 1) + ' 条')}
          >
            <span className="ms-number">{ordinal(i)}</span>
            <div>
              <strong>{r.name}</strong>
              <small>
                {r.model
                  ? r.score + ' 分 · 库命中 ' + r.model.matched + '/' + r.model.total
                  : r.steps + ' 步 · ' + r.score + ' 分 · 可得性 ' + r.availability + '%'}
              </small>
            </div>
            {selected ? <Check /> : blocked ? <CircleAlert /> : <ArrowUpRight />}
          </button>
        );
      })}
    </div>
  );
}

function subscriptName(name: string) {
  return name.replace(/^([A-Za-z0-9]+)(?= · M\d+$)/, (part) => part.replace(/\d/g, (n) => '₀₁₂₃₄₅₆₇₈₉'[+n]));
}
function Nodes({ s }: { s: Research }) {
  const route = s.run?.ranking?.chosen;
  if (!route) return null;
  const current = s.reaction;
  const nodes = current
    ? [...current.inputs, current.output].map((id) => route.nodes.find((n) => n.id === id)!)
    : [...route.nodes].sort((a, b) => Number(a.kind === 'target') - Number(b.kind === 'target'));
  return (
    <div className="ms-nodes" data-reaction={!!current} role="group" aria-label="查看路线中的分子">
      {nodes.map((n) => (
        <button
          key={n.id}
          title={n.name + ' · ' + n.smiles}
          onClick={() => s.showNode(current ? n.id : n.kind === 'target' ? undefined : n.id)}
          aria-pressed={s.node ? n.id === s.node : n.kind === 'target'}
        >
          <Thumbnail smiles={n.smiles} />
          <span>
            {current ? (current.output === n.id ? '产物 · ' : '输入 · ') : ''}
            {subscriptName(n.name)}
          </span>
        </button>
      ))}
    </div>
  );
}

function ReviewSteps({ s }: { s: Research }) {
  const active = s.reaction;
  if (!active) return null;
  return (
    <section className="ms-review-steps" aria-label="预测反应评审">
      <div>
        {s.operations.map((op, i) => (
          <button
            key={op.id}
            aria-label={'评审转化 ' + (i + 1)}
            aria-pressed={s.operation?.id === op.id}
            onClick={() => s.showDevice(op.id)}
          >
            {ordinal(i)}
          </button>
        ))}
      </div>
      <div>
        <strong>{active.name} · 待核对</strong>
        <small>
          {active.prediction
            ? (s.backend === 'local' ? 'USPTO 模板 #' : '模型模板 #') +
              active.prediction.template +
              ' · 仅预测结构关系，未验证反应条件'
            : active.description}
        </small>
      </div>
    </section>
  );
}
function Stage({ s }: { s: Research }) {
  const { run, stage, target, focus, lab } = s;
  const picked = run?.ranking?.chosen;
  const routes = stage === 'rank' || stage === 'search';
  const scope =
    stage === 'evidence'
      ? '实验依据'
      : lab
        ? s.prediction
          ? '结构评审'
          : '三维实验台'
        : s.node
          ? '路线分子'
          : '目标分子';
  const headline =
    stage === 'evidence' ? '三维实验台' : lab && !s.prediction ? s.operation?.data.operationName : focus.name;
  const summary = stage === 'report';
  return (
    <section className="ms-visual" aria-label="联动研究视图">
      <div className="ms-caption">
        <div>
          <div className="ms-kicker">
            {lab ? <Beaker /> : <Atom />}
            {scope}
            <i />
            {s.prediction
              ? (s.reaction?.name ??
                (run?.goal.scope === 'structure'
                  ? '三维结构'
                  : run?.result
                    ? run.result.model?.name || routeLabel(s.backend)
                    : routeLabel(s.backend) + ' · 结构输入'))
              : lab
                ? '参考示意'
                : s.node
                  ? target.name
                  : target.englishName}
          </div>
          <h2 title={headline}>
            {headline && subscriptName(headline)}
            {stage !== 'evidence' && !lab && !s.node && (
              <span>{target.formula.replace(/\d/g, (n) => '₀₁₂₃₄₅₆₇₈₉'[+n])}</span>
            )}
          </h2>
        </div>
        {run ? (
          <div className="ms-vantage">
            <button onClick={() => s.inspect('structure')} aria-pressed={stage === 'structure'}>
              <Atom />
              结构
            </button>
            {run.result && (
              <button onClick={() => s.inspect(run.ranking ? 'rank' : 'search')} aria-pressed={routes}>
                <GitBranch />
                路线
              </button>
            )}
            {run.bundle && (
              <button onClick={() => s.inspect('evidence')} aria-pressed={stage === 'evidence'}>
                <BookOpen />
                依据
              </button>
            )}
            {run.draft && (
              <button onClick={() => s.inspect('lab')} aria-pressed={lab}>
                <FlaskConical />
                {s.prediction ? '评审' : '实验台'}
              </button>
            )}
          </div>
        ) : (
          <span className="ms-local">
            <i />
            本地计算
          </span>
        )}
      </div>
      <div className="ms-theater" data-lab={lab}>
        {stage === 'evidence' && run?.bundle ? (
          <LiveEvidence
            key={run.revision}
            bundle={run.bundle}
            playing={s.playing}
            onRun={(playing) => (playing ? s.resume() : s.pause())}
            onFinish={s.continueAfterAnimation}
            fast={s.fast}
            review={!!s.review || run.status === 'complete' || run.status === 'stopped'}
            pause={s.pause}
          />
        ) : lab && !s.prediction && run?.draft ? (
          <div className="ms-lab" key={run.draft.id}>
            <LabView
              nodes={run.draft.nodes}
              edges={run.draft.edges}
              choice={s.operation?.id}
              onSelect={s.showDevice}
            />
          </div>
        ) : (
          <MoleculeStage
            key={focus.smiles}
            name={focus.name}
            smiles={focus.smiles}
            model={s.model}
            error={s.error}
            paused={s.paused || run?.status === 'stopped'}
            lens={s.lens}
            onLens={s.setLens}
          />
        )}
        {(routes || s.reaction) && picked && <Nodes s={s} />}
      </div>
      <div className="ms-footprint" hidden={stage === 'evidence' && !!run?.bundle}>
        {!run ? (
          <SampleBar s={s} />
        ) : routes && run.result?.routes.length ? (
          <Candidates run={run} s={s} />
        ) : lab && stage === 'check' && run.audit ? (
          <div className="ms-materials">
            {run.audit.materials.map((m, i) => (
              <div key={i}>
                <strong>{m.name}</strong>
                <small>
                  {m.status} · {m.demand}
                </small>
              </div>
            ))}
          </div>
        ) : lab && s.reaction ? (
          <ReviewSteps s={s} />
        ) : summary && picked ? (
          <div className="ms-result">
            <div>
              <span>{picked.model && !picked.model.solved ? '部分路线 · 起点待核查' : '选定路线'}</span>
              <strong>{picked.name}</strong>
            </div>
            <div>
              <span>反应步数</span>
              <strong>{picked.steps}</strong>
            </div>
            <div>
              <span>综合评分</span>
              <strong>{picked.score}</strong>
            </div>
            <div>
              <span>{hasReference(run.result) || picked.model ? '参考库命中率' : '原料可得性'}</span>
              <strong>{picked.availability}%</strong>
            </div>
          </div>
        ) : (
          <div className="ms-statusline">
            {s.playing && !run.logs[stage] ? <i className="ms-pulse" /> : <Check />}
            <div>
              <strong>{stepLabel(stage, s.prediction)}</strong>
              <span>{run.error ?? run.logs[stage] ?? stepNote(stage, s.backend)}</span>
            </div>
          </div>
        )}
      </div>
      <Timeline s={s} />
    </section>
  );
}

function Welcome({ s }: { s: Research }) {
  const custom = s.sample.id === 'custom';
  const prompts = [
    { icon: Sparkles, name: '完整研究', label: '研究当前分子，完成实验规划' },
    { icon: GitBranch, name: '路线决策', label: '研究当前分子，只比较路线，优先步数最少' },
    { icon: Orbit, name: '空间结构', label: '研究当前分子，只看三维结构' },
  ];
  return (
    <div className="ms-intro">
      <h1>说出你的研究目标</h1>
      <p>从画布或 SMILES 出发，逐步检索本地文献、预测条件，生成可追溯的实验评审方案。</p>
      <div className="ms-examples">
        <button
          className="ms-fork-goal"
          aria-label="开启多分支研究"
          type="button"
          onClick={() => s.parallel(s.input)}
        >
          <span>
            <GitBranch />
          </span>
          <div>
            <b>多分支研究</b>
            <small>模型组建研究组，设计策略并交叉验证</small>
          </div>
          <ArrowUpRight />
        </button>
        {prompts.map(({ name, icon: Icon, label }) => (
          <button key={name} title={label} onClick={() => s.ask(label)}>
            <span>
              <Icon />
            </span>
            <div>
              <b>{name}</b>
              <small>{label}</small>
            </div>
            <ArrowRight />
          </button>
        ))}
      </div>
      <small className="ms-disclaimer">
        {custom ? '当前使用自定义结构。' : ''}
        {s.backend === 'intranet'
          ? '内网路线服务将接收目标结构与设置，失败时不会自动换源。'
          : s.backend === 'demo'
            ? '仅支持内置示例，不调用路线服务。'
            : '当前结构使用工作台内置 AiZynthFinder。'}
        结果仅在本页保留，确认后才写入工作台。
      </small>
    </div>
  );
}

function Feed({ s }: { s: Research }) {
  const ref = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [detached, setDetached] = useState(false);
  const previous = useRef(0);
  const { run } = s;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (previous.current !== run?.revision || s.entries.at(-1)?.role === 'user') {
      stick.current = true;
      setDetached(false);
    }
    previous.current = run?.revision ?? 0;
    if (stick.current) el.scrollTop = el.scrollHeight;
  }, [s.entries, s.stream, run?.status]);
  if (!run) return <Welcome s={s} />;
  return (
    <>
      <div className="ms-planline">
        <span>{scopeNames[run.goal.scope]}</span>
        <ChevronRight />
        <strong title={s.target.smiles}>{s.target.id === 'custom' ? s.target.formula : s.target.name}</strong>
        {run.goal.scope !== 'structure' && (
          <select
            value={run.preferred ? 'fixed' : run.goal.preference}
            aria-label="调整研究优先级"
            onChange={(e) =>
              s.change(
                (
                  { score: '优先综合评分', available: '优先原料可得性', shortest: '改成最短路线' } as Record<
                    string,
                    string
                  >
                )[e.target.value],
              )
            }
          >
            {run.preferred && (
              <option value="fixed" disabled>
                第 {run.preferred} 条
              </option>
            )}
            {Object.entries(preferenceNames).map(([k, v]) => (
              <option key={k} value={k}>
                {(s.backend === 'local' || hasReference(run.result)) && k === 'available'
                  ? '参考库命中率'
                  : v}
              </option>
            ))}
          </select>
        )}
      </div>
      <div
        className="ms-log"
        role="log"
        aria-label="任务与对话记录"
        ref={ref}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
          setDetached(!stick.current);
        }}
      >
        {s.entries.map((m) => (
          <div key={m.id} className={'ms-event ms-' + m.role} data-old={m.revision !== run.revision}>
            {m.role === 'user' ? null : m.step ? (
              <button onClick={() => s.inspect(m.step!)} disabled={m.revision !== run.revision}>
                <span>
                  {m.revision === run.revision ? ordinal(run.plan.indexOf(m.step)) : 'R' + m.revision}
                </span>
                {stepLabel(m.step, s.prediction)}
                <ArrowUpRight />
              </button>
            ) : (
              <b>
                {m.role === 'model'
                  ? replyLabel(m.provider)
                  : m.role === 'revision'
                    ? '研究计划 · R' + m.revision
                    : '研究助理'}
              </b>
            )}
            <p>{m.text}</p>
          </div>
        ))}
        {s.stream && (
          <div className="ms-event ms-model">
            <b>{modelLabel(s.service) || '问答模型'}</b>
            <p>{s.stream}</p>
          </div>
        )}
        {s.playing && !run.logs[run.stage] && (
          <div role="status" className="ms-thinking">
            <i className="ms-pulse" />
            {run.interpret && run.stage === 'structure' ? '正在解析研究偏好' : stepNote(run.stage, s.backend)}
          </div>
        )}
      </div>
      {detached && (
        <button
          className="ms-jump"
          aria-label="跳到最新消息"
          onClick={() => {
            if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
          }}
        >
          <ArrowDown />
        </button>
      )}
    </>
  );
}

function Report({ s }: { s: Research }) {
  return (
    <Dialog.Root>
      <Dialog.Trigger asChild>
        <button aria-label="查看研究报告">
          <FileText />
          查看报告
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="ms-paper-shade" />
        <Dialog.Content className="ms-paper" aria-describedby={undefined}>
          <header>
            <Dialog.Title>研究报告 · R{s.run?.revision}</Dialog.Title>
            <button onClick={s.download}>
              <Download size={15} />
              下载
            </button>
            <Dialog.Close aria-label="关闭报告">
              <X size={16} />
            </Dialog.Close>
          </header>
          <article>
            {s
              .fullReport()
              .split('\n')
              .map((text, i, lines) => {
                const line = text.replace(/\\([*#[\]<>_!|])/g, '$1');
                if (!line) return null;
                if (line.startsWith('# ')) return <h2 key={i}>{line.slice(2)}</h2>;
                if (line.startsWith('## ')) return <h3 key={i}>{line.slice(3)}</h3>;
                if (line.startsWith('### ')) return <h4 key={i}>{line.slice(4)}</h4>;
                if (line === '---') return null;
                if (line.startsWith('> ')) return <aside key={i}>{line.slice(2)}</aside>;
                if (line.startsWith('|')) {
                  if (lines[i - 1]?.startsWith('|')) return null;
                  const rows = lines.slice(
                    i,
                    lines.slice(i).findIndex((r) => !r.startsWith('|')) < 0
                      ? undefined
                      : i + lines.slice(i).findIndex((r) => !r.startsWith('|')),
                  );
                  return (
                    <div key={i} className="ms-table">
                      <table>
                        <tbody>
                          {rows.map((r, j) =>
                            j === 1 ? null : (
                              <tr key={j}>
                                {r
                                  .split('|')
                                  .slice(1, -1)
                                  .map((v, k) =>
                                    j ? (
                                      <td key={k}>{v.trim().replaceAll('\\*', '*')}</td>
                                    ) : (
                                      <th key={k}>{v.trim()}</th>
                                    ),
                                  )}
                              </tr>
                            ),
                          )}
                        </tbody>
                      </table>
                    </div>
                  );
                }
                return <p key={i}>{line.replace(/^- /, '• ')}</p>;
              })}
          </article>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Choices({ s }: { s: Research }) {
  const r = s.run;
  if (!r) return null;
  const complete = r.status === 'complete';
  const blocked = r.status === 'blocked' || r.status === 'error';
  const follow =
    s.stage === 'evidence' && r.bundle
      ? ['第一步的实验依据是什么？', '哪些步骤证据不足？']
      : r.status === 'blocked' && !r.result?.routes.length
        ? ['重新预测', '只看三维结构']
        : blocked
          ? ['取消所有限制', '哪里受阻了？']
          : r.goal.scope === 'structure'
            ? ['扩展到完整流程', '查看元素组成']
            : s.lab
              ? ['哪些物料待核对？', s.prediction ? '当前操作是什么？' : '当前设备是什么？']
              : r.ranking?.chosen
                ? [
                    '为什么选这条？',
                    r.goal.preference === 'shortest'
                      ? s.prediction
                        ? '优先综合评分'
                        : '优先原料可得性'
                      : '改成最短路线',
                    r.goal.scope === 'routes' ? '扩展到完整流程' : '风险在哪里？',
                  ]
                : ['现在到哪一步了？', '改成最短路线'];
  return (
    <>
      {r.bundle && s.stage !== 'evidence' && (
        <div className="ev-access">
          <EvidenceDialog
            bundle={r.bundle}
            title={r.ranking?.chosen?.name ?? '研究方案'}
            beforeOpen={s.pause}
          />
          <span>逐步依据 · 条件预测 · 3D 演示</span>
        </div>
      )}
      {complete && (
        <div className="ms-actions">
          <Report s={s} />
          <button onClick={s.download} title="下载研究报告" aria-label="下载研究报告" className="ms-download">
            <Download />
          </button>
          {r.retained ? (
            <button onClick={s.sendToStrategy} className="ms-primary">
              <Radar />
              带入研究推演
            </button>
          ) : (
            r.ranking?.chosen && (
              <button onClick={() => s.save()} className="ms-primary">
                <Boxes />
                保留到工作台
              </button>
            )
          )}
        </div>
      )}
      <div className="ms-prompts">
        {complete && r.ranking?.chosen && (
          <button onClick={() => s.save('space')} title="进入当前研究关联的分子、路线、实验和证据">
            <Orbit size={14} /> {r.retained ? '进入科研空间' : '保留并进入科研空间'}
          </button>
        )}
        {complete && r.ranking?.chosen && !r.retained && (
          <button onClick={() => s.save('enterprise')} title="保留本次研究，再选择 ACCS 实验作为独立草稿">
            <Database size={14} /> 保留并选择企业实验
          </button>
        )}
        {follow.map((q) => (
          <button key={q} onClick={() => s.ask(q)}>
            {q}
          </button>
        ))}
      </div>
    </>
  );
}

function Console({ s }: { s: Research }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  return (
    <section className="ms-console" aria-label="研究对话">
      <div className="ms-console-title">
        <MessageCircle />
        <b>研究对话</b>
        <span>
          <i />
          {s.online
            ? modelLabel(s.service)
            : s.service?.expired
              ? '连接已过期'
              : s.service && !['local', 'unavailable'].includes(s.service.provider)
                ? serviceName(s.service.provider) + ' 暂不可用'
                : '本地工具'}
        </span>
      </div>
      <Feed s={s} />
      <div className="ms-inputarea">
        <Choices s={s} />
        {s.warning && (
          <p role="alert" className="ms-warning">
            <CircleAlert />
            {s.warning}
          </p>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void s.ask(s.input);
          }}
        >
          <textarea
            ref={ref}
            rows={2}
            aria-label="研究目标或问题"
            maxLength={2000}
            value={s.input}
            onChange={(e) => s.setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                e.preventDefault();
                void s.ask(s.input);
              }
            }}
            placeholder={s.run ? '随时提问，或说“改成最短路线”…' : '粘贴 SMILES，或说“研究当前分子”…'}
          />
          <div>
            <span>
              <Sparkles />
              {s.run ? '可随时调整研究方向' : '自动拆解 · 自主执行'}
            </span>
            {s.stream && (
              <button type="button" aria-label="停止回答" onClick={s.cancelModel}>
                <Square />
              </button>
            )}
            <button type="submit" className="ms-primary" disabled={!s.input.trim()} aria-label="发送研究指令">
              {!s.run && <span>开始研究</span>}
              <ArrowUp />
            </button>
          </div>
        </form>
        <small>{s.prediction ? '预测待核对，不执行实验' : '仅模拟，不执行实验'} · 模型回答需核对</small>
      </div>
    </section>
  );
}

export default function MissionStudio({
  navigate,
  explore,
}: {
  navigate: (view: View) => void;
  explore: OpenScenario;
}) {
  const s = useResearch(navigate, explore);
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    const vp = window.visualViewport;
    if (!vp || !el) return;
    const fit = () => {
      if (vp.scale !== 1) return;
      el.style.height = vp.height + 'px';
      el.style.top = vp.offsetTop + 'px';
      el.dataset.keyboard = String(vp.height < 560);
    };
    vp.addEventListener('resize', fit);
    vp.addEventListener('scroll', fit);
    fit();
    return () => {
      vp.removeEventListener('resize', fit);
      vp.removeEventListener('scroll', fit);
    };
  }, [el]);
  if (!s.visible) return null;
  return (
    <Dialog.Root
      open
      onOpenChange={(v) => {
        if (!v) s.close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="ms-shade" />
        <Dialog.Content
          ref={setEl}
          className="ms-studio"
          data-status={s.run?.status ?? 'ready'}
          data-stage={s.stage}
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => {
            if (window.innerWidth < 780) {
              e.preventDefault();
              return;
            }
            e.preventDefault();
            requestAnimationFrame(() =>
              document
                .querySelector<HTMLTextAreaElement>('.ms-studio textarea')
                ?.focus({ preventScroll: true }),
            );
          }}
        >
          <Dialog.Title className="ms-access">自主研究工作室</Dialog.Title>
          <Controls s={s} />
          <div className="ms-grid">
            <Stage s={s} />
            <Console s={s} />
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
