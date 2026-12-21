import { useState } from 'react';
import {
  Activity,
  ArrowLeft,
  ChevronDown,
  CircleCheck,
  Clock3,
  History,
  Scale,
  ShieldCheck,
  SlidersHorizontal,
  Target,
  Trash2,
} from 'lucide-react';
import { challenges } from './ability-questions';
import {
  dimensions,
  profileFor,
  resetProfile,
  setLearning,
  useLearningStatus,
  useProfiles,
} from './pool-learning';
import { poolSkills, type PoolEntry, type PoolRef, type PoolSkill } from './pool-types';
import './ability.css';
const signed = (n: number) => (n > 0 ? '+' + n : String(n));
const kinds = { challenge: '研究挑战', assessment: '能力评测', study: '研究表现', ruling: '裁决偏好' };
const time = (n: number) =>
  new Date(n).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
interface LinkedChart {
  axis?: PoolSkill;
  onAxis?: (key: PoolSkill) => void;
  at?: number;
}
export function ModelPortrait({
  entry,
  compact = false,
  axis,
  onAxis,
  at,
}: { entry: PoolRef; compact?: boolean } & LinkedChart) {
  const p = profileFor(entry, useProfiles());
  const [skill, focus] = useState<PoolSkill>();
  const [log, showLog] = useState(false);
  if (!p)
    return (
      <div className="ap-blank">
        <Target size={26} />
        <b>尚未评测</b>
        <small>在模型池发起 18 道题的独立评测，完成后生成六维画像。</small>
      </div>
    );
  const correct = p.results.filter((r) => r.correct).length;
  const cursor = at === undefined ? -1 : p.history.findIndex((h) => h.at === at);
  const historical = p.history[cursor];
  const scores = historical?.scores ?? p.scores;
  const prev = historical ? p.history[cursor - 1] : p.history.at(-2);
  const recent = p.history.at(-1)!;
  const selected = axis ?? skill ?? [...dimensions].sort((a, b) => p.scores[b] - p.scores[a])[0];
  const nRight = (k: PoolSkill) => p.results.filter((x, i) => x.correct && challenges[i].skill === k).length;
  return (
    <div className="ap-portrait" data-compact={compact}>
      <div className="ap-total">
        <div>
          <b>
            {correct}
            <i> / 18</i>
          </b>
          <small>基础题答对</small>
        </div>
        <div>
          <b>{p.studies}</b>
          <small>研究轮次</small>
        </div>
        <div>
          <b>{p.rulings}</b>
          <small>裁决记录</small>
        </div>
      </div>
      {historical && (
        <div className="ap-frame">
          <History size={13} />
          历史帧 · {kinds[historical.kind]}
          <small>{time(historical.at)}</small>
        </div>
      )}
      <div className="ap-bars">
        {dimensions.map((k) => {
          const change = prev ? scores[k] - prev.scores[k] : 0;
          return (
            <button
              key={k}
              type="button"
              data-skill={k}
              disabled={compact}
              aria-pressed={!compact && selected === k}
              onClick={() => {
                focus(k);
                onAxis?.(k);
              }}
              title={poolSkills[k] + ' · 调度分 ' + scores[k]}
            >
              <span>{poolSkills[k]}</span>
              <i>
                <em style={{ width: scores[k] + '%' }} />
                {prev && <u style={{ left: prev.scores[k] + '%' }} />}
              </i>
              <strong>{scores[k]}</strong>
              {!compact && <small data-sign={Math.sign(change)}>{change ? signed(change) : '—'}</small>}
            </button>
          );
        })}
      </div>
      {!compact && (
        <>
          {historical ? (
            <div className="ap-proof">
              <header>
                <Target size={14} />
                <b>
                  {poolSkills[selected]} · {scores[selected]}
                </b>
                <small>最新 {p.scores[selected]}</small>
              </header>
              <p>
                {historical.kind === 'assessment'
                  ? '本次评测答对 ' + historical.value + ' / 18 题'
                  : historical.kind === 'challenge'
                    ? historical.value
                      ? '研究挑战答对'
                      : '研究挑战答错'
                    : historical.kind === 'study'
                      ? '本轮意见检查通过 ' + historical.value + '%'
                      : historical.value
                        ? '该轮选择与裁决同向'
                        : '该轮选择与裁决不同'}{' '}
                · {prev ? '较前次 ' + signed(scores[selected] - prev.scores[selected]) : '初始记录'}
              </p>
            </div>
          ) : (
            <div className="ap-proof">
              <header>
                <Target size={14} />
                <b>{poolSkills[selected]}</b>
                <small>答对 {nRight(selected)} / 3</small>
              </header>
              <div className="ap-equation">
                <span>
                  测评基线 <b>{(nRight(selected) + 1) * 20}</b>
                </span>
                <span>
                  表现 <b>{signed(p.performance[selected])}</b>
                </span>
                <span>
                  偏好 <b>{signed(p.preference[selected])}</b>
                </span>
                {!!p.dynamicCount && (
                  <span>
                    挑战 <b>{signed(p.adaptive?.[selected] ?? 0)}</b>
                  </span>
                )}
                <strong>
                  {p.dynamicCount ? '调度' : '='} {p.scores[selected]}
                </strong>
              </div>
              <details key={selected}>
                <summary>
                  核对这三道题
                  <ChevronDown size={12} />
                </summary>
                {challenges.map((q, i) =>
                  q.skill !== selected ? null : (
                    <section key={q.id}>
                      <b data-ok={p.results[i].correct}>
                        {p.results[i].correct ? '答对' : '答错'} · {q.question}
                      </b>
                      <p>{q.summary}</p>
                      <p>回答 · {q.options[Number(p.results[i].answer)]}</p>
                      {!p.results[i].correct && <p>正确选项 · {q.options[q.expected]}</p>}
                      <small>{q.explanation}</small>
                    </section>
                  ),
                )}
              </details>
            </div>
          )}
          <div className="ap-facts">
            <span>
              <Clock3 size={12} />
              {time(p.assessedAt)}
            </span>
            <span>响应中位数 {p.latency} ms</span>
          </div>
          <div className="ap-samples">
            {!!p.dynamicCount && (
              <span>
                <Target size={13} />
                研究挑战{' '}
                <b>
                  {p.dynamicCorrect} / {p.dynamicCount}
                </b>
              </span>
            )}
            <span>
              <ShieldCheck size={13} />
              通过意见检查 <b>{p.reviewed ? p.accepted + ' / ' + p.reviewed : '暂无'}</b>
            </span>
            <span>
              <Scale size={13} />
              裁决同向 <b>{p.rulings ? p.aligned + ' / ' + p.rulings : '暂无'}</b>
            </span>
          </div>
          <button type="button" className="ap-log-toggle" aria-expanded={log} onClick={() => showLog(!log)}>
            <History size={14} />
            成长记录 · {p.history.length}
            <small>{kinds[recent.kind]}</small>
            <ChevronDown size={14} />
          </button>
          {log && (
            <ol className="ap-history">
              {p.history
                .slice()
                .reverse()
                .map((v, i) => {
                  const before = p.history[p.history.length - i - 2];
                  const delta = v.skills.flatMap((k) =>
                    before && v.scores[k] !== before.scores[k]
                      ? [poolSkills[k] + ' ' + signed(v.scores[k] - before.scores[k])]
                      : [],
                  );
                  return (
                    <li key={i}>
                      <b>
                        {kinds[v.kind]} ·{' '}
                        {v.kind === 'assessment'
                          ? v.value + ' / 18'
                          : v.kind === 'challenge'
                            ? v.value
                              ? '答对'
                              : '答错'
                            : v.kind === 'study'
                              ? '意见通过 ' + v.value + '%'
                              : v.value
                                ? '与裁决同向'
                                : '与裁决不同'}
                      </b>
                      <small>{time(v.at)}</small>
                      <p>{delta.join(' · ') || (before ? '分值未变' : '初始基线')}</p>
                    </li>
                  );
                })}
            </ol>
          )}
          <details className="ap-method">
            <summary>调度分如何计算？</summary>
            <p>
              每项三题，答对 0 至 3 题的基线依次为 20、40、60、80。这样可以降低小样本的影响。复测会更新基线。
            </p>
            <p>
              研究表现按意见通过规则检查的比例调整，最多 ±12 分。裁决偏好看模型选择与人工决定是否同向，最多 ±6
              分。记录少时影响更小，仅作用于相关能力。分值用于组队，不代表实验成功率。
            </p>
            <p>
              研究挑战按各维度有效答卷单独计入，最多 ±12
              分。相同材料与问题不重复加分，更正后撤回依赖旧结果的影响。调度分限制在 0–100。
            </p>
            <p>仅在本浏览器保存最近 12 次测评和 96 条表现或偏好记录，展示最近 36 次变化。</p>
          </details>
        </>
      )}
    </div>
  );
}
export function PortraitInspector({
  entries,
  selected,
  onSelect,
  close,
  setup,
  axis,
  onAxis,
  at,
}: LinkedChart & {
  entries: PoolEntry[];
  selected: string;
  onSelect: (id: string) => void;
  close: () => void;
  setup: () => void;
}) {
  const entry = entries.find((e) => e.id === selected) ?? entries[0];
  const [confirm, setConfirm] = useState('');
  const { enabled, warning } = useLearningStatus();
  const profiles = useProfiles();
  if (!entry) return null;
  return (
    <div className="ap-inspector">
      <header>
        <button type="button" className="ps-button" onClick={close} aria-label="关闭能力空间">
          <ArrowLeft size={15} />
        </button>
        <select aria-label="查看模型画像" value={entry.id} onChange={(e) => onSelect(e.target.value)}>
          {entries.map((e) => (
            <option key={e.id} value={e.id}>
              {e.id} · {e.model}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={setup}
          className="ps-button"
          aria-label="打开模型池设置"
          title="配置与复测"
        >
          <SlidersHorizontal size={15} />
        </button>
      </header>
      <div className="ap-scroll" key={entry.id}>
        <div className="ap-learn">
          <Activity size={16} />
          <span>
            <b>从本机研究中学习</b>
            <small>{enabled ? '完成研讨或裁决后更新调度分' : '已暂停，保留历史与测评成绩'}</small>
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label="从本机研究中学习"
            onClick={() => setLearning(!enabled)}
          >
            <i />
          </button>
        </div>
        {warning && <p role="alert">{warning}</p>}
        <ModelPortrait key={entry.id} entry={entry} axis={axis} onAxis={onAxis} at={at} />
        {confirm === entry.id ? (
          <div className="ap-reset">
            <p>清除该部署在此浏览器的测评和学习记录？连接和研究草稿会保留。</p>
            <button type="button" onClick={() => setConfirm('')} className="ps-button">
              取消
            </button>
            <button
              type="button"
              onClick={() => {
                resetProfile(entry);
                setConfirm('');
              }}
              className="ps-button"
            >
              确认清除画像
            </button>
          </div>
        ) : (
          profileFor(entry, profiles) && (
            <button type="button" className="ap-clear" onClick={() => setConfirm(entry.id)}>
              <Trash2 size={13} />
              清除该模型画像
            </button>
          )
        )}
      </div>
      <footer>
        <button type="button" className="ps-button" onClick={setup}>
          <CircleCheck size={14} />
          配置与复测
        </button>
        <button type="button" className="ps-button ps-primary" onClick={close}>
          返回研究
        </button>
      </footer>
    </div>
  );
}
