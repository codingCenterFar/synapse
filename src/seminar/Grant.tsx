import { useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  ChevronDown,
  Clock3,
  FileText,
  GitBranch,
  LoaderCircle,
  MessagesSquare,
  Radio,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { Modal } from '../components/ui/Modal';
import type { Program } from '../parallel/program-types';
import type { Source } from '../frontier/types';
import type { Agent, SeminarInput } from './types';
import { grantProblem, sourceProblem } from './panels-data';
import './panels-grant.css';

interface Props {
  sources: Source[];
  agents: Agent[];
  programs: Pick<Program, 'id' | 'topic' | 'metric' | 'state'>[];
  busy: boolean;
  error?: string;
  onClose: () => void;
  onStart: (input: SeminarInput) => void;
}
const labels: Record<string, string> = {
  review: '复核',
  planning: '规划',
  process: '实验评审',
  reasoning: '推理',
  materials: '材料',
  literature: '文献',
};
const kinds = { paper: '文献', patent: '专利', experiment: '实验' };
const metrics = { yield: '收率', purity: '纯度', duration: '用时', cost: '费用' };
const toggle = (ids: string[], id: string) => (ids.includes(id) ? ids.filter((k) => k !== id) : [...ids, id]);

export function Grant({ sources, agents, programs, busy, error, onClose, onStart }: Props) {
  const [goal, setGoal] = useState('');
  const [limit, changeLimit] = useState('48'),
    [period, changePeriod] = useState('30');
  const [always, continuous] = useState(false);
  const [rows, pick] = useState(() => sources.slice(0, 100).map((s) => s.id));
  const [team, elect] = useState(() => agents.slice(0, 3).map((m) => m.id));
  const [programsPicked, bind] = useState<string[]>([]);
  const [term, filter] = useState('');
  const [ack, accept] = useState<{ stamp: string; snapshot: string }>();
  const [requested, lock] = useState(false);
  const guard = useRef(false);
  const sourceState = useMemo(() => {
    const ids = new Set(rows);
    const selected = sources.filter((s) => ids.has(s.id));
    return { selected, problem: sourceProblem(selected), snapshot: JSON.stringify(selected) };
  }, [rows, sources]);
  const q = term.trim().toLowerCase();
  const visible = q
    ? sources.filter((s) => [s.title, s.reference, ...s.keywords].join(' ').toLowerCase().includes(q))
    : sources;
  const seats = agents.filter((m) => team.includes(m.id));
  const linked = programs.filter((g) => programsPicked.includes(g.id));
  const issue =
    sourceState.problem ||
    grantProblem({
      goal: goal.trim(),
      period,
      limit: always ? null : limit,
      team: seats.length,
      links: linked.length,
    }) ||
    (seats.length !== team.length ||
    linked.length !== programsPicked.length ||
    sourceState.selected.length !== rows.length
      ? '模型或资料已变化，请重新打开授权单。'
      : '');
  const stamp = JSON.stringify([
    seats,
    linked.map((p) => [p.id, p.topic]),
    goal,
    always,
    limit,
    period,
    rows,
  ]);
  const checked = ack?.stamp === stamp && ack.snapshot === sourceState.snapshot;
  const locked = busy || requested;
  function edit(fn: () => void) {
    accept(undefined);
    fn();
  }
  function start() {
    if (!checked || issue || locked || guard.current) return;
    guard.current = true;
    lock(true);
    onStart({
      id: crypto.randomUUID(),
      goal: goal.trim(),
      sources: sourceState.selected,
      programIds: programsPicked,
      teamIds: team,
      limit: always ? 0 : Number(limit),
      intervalMinutes: Number(period),
      confirmed: true,
    });
  }
  return (
    <Modal
      open
      title="授权持续研讨"
      onClose={onClose}
      className="ps-dialog sg-dialog"
      description="选择可共享资料与独立模型。授权后由值守服务器持续研读、质疑、修订和表决，关闭浏览器后继续。"
    >
      <div className="sg-scroll">
        <div className="sg-col">
          <section>
            <div className="sg-line">
              <b>
                <MessagesSquare size={16} />
                研讨目标
              </b>
              <small>{goal.trim().length} / 200</small>
            </div>
            <textarea
              aria-label="研讨目标"
              autoComplete="off"
              spellCheck={false}
              rows={2}
              value={goal}
              disabled={locked}
              onChange={(e) => edit(() => setGoal(e.target.value))}
              placeholder="例如，比较聚酯薄膜的结构差异，提出可复核的材料假设"
            />
          </section>
          <section className="sg-docs">
            <div className="sg-line">
              <b>
                <BookOpen size={16} />
                研读资料　{rows.length} / {sources.length}
              </b>
              <button
                type="button"
                disabled={locked || !sources.length}
                onClick={() => edit(() => pick(rows.length ? [] : sources.slice(0, 100).map((x) => x.id)))}
              >
                {rows.length ? '全不选' : sources.length > 100 ? '选前 100 条' : '全选'}
              </button>
            </div>
            <input
              type="search"
              aria-label="检索研读资料"
              placeholder="搜索标题、编号或关键词"
              value={term}
              onChange={(e) => filter(e.target.value)}
            />
            <div className="sg-list" role="group" aria-label="选择研读资料">
              {!sources.length ? (
                <p>请先在「自主发现」导入研究资料。</p>
              ) : !visible.length ? (
                <p>没有匹配的资料。</p>
              ) : (
                visible.map((s) => (
                  <div key={s.id} className="sg-source">
                    <label>
                      <input
                        type="checkbox"
                        aria-label={'研读 ' + s.title}
                        checked={rows.includes(s.id)}
                        disabled={locked || (rows.length >= 100 && !rows.includes(s.id))}
                        onChange={() => edit(() => pick(toggle(rows, s.id)))}
                      />
                      <span>
                        <b>{s.title}</b>
                        <small>
                          {kinds[s.kind]} · {s.reference} · {s.text.length} 字 · {s.smiles.length} 个结构
                        </small>
                      </span>
                    </label>
                    {!!s.text && (
                      <details>
                        <summary>
                          <FileText size={13} />
                          核对正文
                        </summary>
                        <p>{s.text}</p>
                      </details>
                    )}
                  </div>
                ))
              )}
            </div>
            <p>最多 100 条、正文合计 3 MiB。至少一份文献或专利有正文，且所选资料包含可用材料结构。</p>
          </section>
        </div>
        <div className="sg-col">
          <section className="sg-team">
            <div className="sg-line">
              <b>
                <Users size={16} />
                独立评审
              </b>
              <small>已选 {seats.length} 席 · 2 至 5 席</small>
            </div>
            <div className="sg-agents">
              {agents.length ? (
                agents.map((m) => (
                  <label key={m.id}>
                    <strong>{m.id}</strong>
                    <span>
                      <b>{m.model}</b>
                      <small>{m.skills.map((s) => labels[s] ?? s).join(' · ') || '独立研判'}</small>
                    </span>
                    <input
                      type="checkbox"
                      aria-label={'评审席 ' + m.id}
                      checked={team.includes(m.id)}
                      disabled={locked || (team.length >= 5 && !team.includes(m.id))}
                      onChange={() => edit(() => elect(toggle(team, m.id)))}
                    />
                  </label>
                ))
              ) : (
                <p>未配置常驻模型，请联系管理员。</p>
              )}
            </div>
          </section>
          <section>
            <div className="sg-line">
              <b>
                <Clock3 size={16} />
                值守计划
              </b>
              <small>{always ? '不设轮数上限' : '最多 ' + (limit || '—') + ' 轮'}</small>
            </div>
            <div className="sg-limits">
              <label>
                最大轮数
                <input
                  aria-label="最大轮数"
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  value={limit}
                  disabled={locked || always}
                  onChange={(e) => edit(() => changeLimit(e.target.value))}
                />
              </label>
              <label>
                间隔分钟
                <input
                  aria-label="间隔分钟"
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  value={period}
                  disabled={locked}
                  onChange={(e) => edit(() => changePeriod(e.target.value))}
                />
              </label>
            </div>
            <label className="sg-toggle">
              <input
                type="checkbox"
                checked={always}
                disabled={locked}
                onChange={(e) => edit(() => continuous(e.target.checked))}
              />
              持续至手动停止
            </label>
            <p data-warn={always}>
              {always ? '无轮数上限，会持续占用服务器推理资源。' : '轮数 1 至 100。'}间隔 1 至 1440
              分钟，实际进度受推理耗时和暂停影响。
            </p>
          </section>
          <section className="sg-programs">
            <details>
              <summary>
                <GitBranch size={15} />
                绑定方向 · 可选<small>{linked.length} / 4</small>
                <ChevronDown size={15} />
              </summary>
              <p>勾选后可引用同站点方向的实验结果，相关读数将交给所选模型评审。</p>
              <div className="sg-list">
                {programs.length ? (
                  programs.map((g) => (
                    <label key={g.id}>
                      <input
                        type="checkbox"
                        aria-label={'绑定方向 ' + g.topic}
                        checked={programsPicked.includes(g.id)}
                        disabled={locked || (programsPicked.length >= 4 && !programsPicked.includes(g.id))}
                        onChange={() => edit(() => bind(toggle(programsPicked, g.id)))}
                      />
                      <span>
                        <b>{g.topic}</b>
                        <small>
                          {g.id.slice(0, 8).toUpperCase()} · {metrics[g.metric]}
                        </small>
                      </span>
                    </label>
                  ))
                ) : (
                  <p>本站暂无可关联的研究方向。</p>
                )}
              </div>
            </details>
          </section>
        </div>
      </div>
      <footer>
        <div className="sg-policy">
          <Radio size={15} />
          <p>
            选中资料与研讨记录保存在本站，原文分段发送至所选内网模型。每轮最多研读 8
            段，不提交或启动真实实验。
          </p>
        </div>
        {(error || (issue && !!goal.trim()) || sourceState.problem || seats.length < 2) && (
          <p role="alert">{error || issue}</p>
        )}
        <label className="sg-toggle">
          <input
            type="checkbox"
            aria-label="已核对持续研讨授权"
            checked={checked}
            disabled={locked || !!issue}
            onChange={(e) => accept(e.target.checked ? { stamp, snapshot: sourceState.snapshot } : undefined)}
          />
          已核对持续研讨授权，同意共享选中资料
        </label>
        <div>
          <button type="button" className="ps-button" onClick={onClose}>
            {locked ? '关闭' : '取消'}
          </button>
          <button
            type="button"
            className="ps-button ps-primary"
            disabled={!checked || !!issue || locked}
            onClick={start}
          >
            {busy ? <LoaderCircle size={15} className="sg-spin" /> : <ShieldCheck size={15} />}
            {busy ? '正在登记授权' : requested ? '请核对登记状态' : '确认并启动研讨'}
          </button>
        </div>
      </footer>
    </Modal>
  );
}
