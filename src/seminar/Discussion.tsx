import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Check,
  CircleAlert,
  FileCheck2,
  FlaskConical,
  History,
  MessageCircle,
  Quote,
  Scale,
} from 'lucide-react';
import { MoleculeView } from '../components/MoleculeView';
import {
  phaseNames,
  type Seminar,
  type SeminarAction,
  type Proposal,
  type Citation,
  type Observation,
  type Round,
} from './types';
import { locateQuote, latestById } from './panels-data';
import './panels-discussion.css';

interface Props {
  seminar: Seminar;
  index: number;
  selected?: string;
  onSelect: (key?: string) => void;
  disabled: boolean;
  onCommand: (cmd: SeminarAction) => void;
  design: (smiles: string) => void;
}
const tabs = ['提案', '质疑', '修订', '表决', '证据'] as const;
type Tab = (typeof tabs)[number];
const verdicts = { support: '支持', revise: '建议修订', reject: '反对' };
const metrics: Record<string, string> = { yield: '收率', purity: '纯度', cost: '费用', duration: '用时' };
const measure = (o: Observation) =>
  (metrics[o.metric] ?? o.metric) + ' ' + o.value + (o.unit === '%' ? '%' : ' ' + o.unit);
const time = (at: number) =>
  new Date(at).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

function SourceLink({
  seminar: s,
  round: r,
  citation: c,
  pick,
  active,
}: {
  seminar: Seminar;
  round: Round;
  citation: Citation;
  pick: (key?: string) => void;
  active?: string;
}) {
  const match = locateQuote(r.passages, c);
  const source = s.sources.find((x) => x.id === match?.passage.sourceId);
  const [expanded, show] = useState(false);
  const open = expanded && active === c.passageId;
  return (
    <div className="sd-citation" data-valid={!!match}>
      <button
        type="button"
        aria-label={'核对引文 ' + c.passageId}
        disabled={!match}
        aria-expanded={open}
        onClick={() => {
          show(!open);
          pick(open ? undefined : c.passageId);
        }}
      >
        <span>
          <Quote size={12} />
          {c.passageId} · {match ? '原文匹配' : '原文未匹配'}
        </span>
        <q>{c.quote}</q>
      </button>
      {open && match && (
        <div className="sd-fragment">
          <b>{source?.title ?? match.passage.sourceId}</b>
          <small>
            {source?.reference} · 第 {match.from}–{match.to} 位{match.repeated ? ' · 首次匹配' : ''}
          </small>
          <p>
            {match.passage.text.slice(0, match.start)}
            <mark>{c.quote}</mark>
            {match.passage.text.slice(match.end)}
          </p>
        </div>
      )}
    </div>
  );
}
function Reading({ o, s }: { o: Observation; s: Seminar }) {
  const origin = s.sources.find((x) => x.id === o.sourceId);
  return (
    <details className="sd-reading">
      <summary>
        <FlaskConical size={13} />
        {o.experimentId > 0 ? 'ACCS #' + o.experimentId : '导入记录 ' + o.id}
        <b>{measure(o)}</b>
      </summary>
      {origin && (
        <p>
          {origin.title} · {origin.reference}
        </p>
      )}
      <code>{o.smiles}</code>
    </details>
  );
}

export function Discussion(props: Props) {
  const { seminar: s, index } = props;
  const round = s.rounds[index];
  if (!round)
    return (
      <div className="sd-empty">
        <MessageCircle size={23} />
        <strong>{phaseNames[s.phase]}</strong>
        <p>{s.title || '等待首轮研读。'}</p>
      </div>
    );
  return <Report key={s.id + '-' + round.number} {...props} round={round} />;
}
function Report({
  seminar: s,
  round: r,
  index,
  selected,
  onSelect,
  disabled,
  onCommand,
  design,
}: Props & { round: Round }) {
  const past = index !== s.rounds.length - 1;
  const revised = latestById(r.revisions),
    initial = latestById(r.proposals);
  const latest = latestById([...initial, ...revised]);
  const chosen = latest.find((x) => x.id === r.chosen);
  const disputed = !past && s.phase === 'attention' && s.issue === 'dispute' && !r.chosen;
  const auto: Tab =
    r.votes.length || r.chosen || disputed
      ? '表决'
      : r.revisions.length
        ? '修订'
        : r.challenges.length
          ? '质疑'
          : '提案';
  const [tab, view] = useState<Tab>();
  const [vote, rule] = useState('');
  const current = tab ?? auto;
  const viewport = useRef<HTMLDivElement>(null);
  const self = useRef<string>();
  const [focused, focus] = useState<string>();
  const counts = [initial.length, r.challenges.length, revised.length, r.votes.length, r.passages.length];
  const author = (id: string) => r.team.find((x) => x.id === id);
  const name = (id: string) => latest.find((x) => x.id === id)?.title ?? id;
  function pick(key?: string) {
    self.current = key;
    onSelect(key);
  }
  function jump(next: Tab, id?: string) {
    view(next);
    pick(id);
    focus(id);
    if (viewport.current) viewport.current.scrollTop = 0;
  }
  useLayoutEffect(() => {
    if (!selected || self.current === selected) {
      self.current = undefined;
      return;
    }
    if (r.passages.some((p) => p.id === selected)) view('证据');
    else if (revised.some((p) => p.id === selected)) view('修订');
    else if (initial.some((p) => p.id === selected)) view('提案');
    else if (r.team.some((a) => a.id === selected)) {
      if (!r.proposals.some((p) => p.agent === selected)) view('提案');
      else if (current === '证据') view(revised.some((p) => p.agent === selected) ? '修订' : '提案');
    }
    focus(selected);
  }, [selected]);
  useLayoutEffect(() => {
    if (!focused || !viewport.current) return;
    const target = viewport.current.querySelector('[data-focus=true]');
    if (target)
      viewport.current.scrollTop +=
        target.getBoundingClientRect().top - viewport.current.getBoundingClientRect().top - 6;
    focus(undefined);
  }, [focused, current]);
  useEffect(() => {
    rule('');
  }, [s.rev]);
  const tally = (id: string) => r.votes.filter((v) => v.proposalId === id).length;
  const citations = (items: Citation[]) => (
    <div className="sd-quotes">
      {items.map((c, i) => (
        <SourceLink
          key={c.passageId + '-' + i}
          seminar={s}
          round={r}
          citation={c}
          pick={pick}
          active={selected}
        />
      ))}
    </div>
  );
  const seat = (id: string) => (
    <button type="button" className="sd-agent" onClick={() => pick(id)} aria-pressed={selected === id}>
      <b>{id}</b>
      {author(id)?.model}
    </button>
  );
  const showProposal = (p: Proposal, revision: boolean) => {
    const base = initial.find((x) => x.id === p.id),
      comments = r.challenges.filter((c) => c.proposalId === p.id);
    return (
      <article key={p.id} data-focus={selected === p.id || selected === p.agent}>
        <div className="sd-row">
          {seat(p.agent)}
          <small>
            {revision ? '修订案' : '原提案'} · {p.id}
          </small>
        </div>
        {author(p.agent)?.role && <small>{author(p.agent)?.role}</small>}
        <button type="button" className="sd-title" onClick={() => pick(p.id)}>
          {p.title}
        </button>
        <div className="sd-chemical">
          <MoleculeView smiles={p.parent} width={142} height={77} />
          <ArrowRight size={15} />
          <MoleculeView smiles={p.smiles} width={142} height={77} />
        </div>
        <div className="sd-row">
          <details>
            <summary>核对 SMILES</summary>
            <code>母体　{p.parent}</code>
            <code>候选　{p.smiles}</code>
          </details>
          {!past && (
            <button type="button" className="sd-link" disabled={disabled} onClick={() => design(p.smiles)}>
              分子设计
              <ArrowRight size={12} />
            </button>
          )}
        </div>
        {revision && base && (
          <details className="sd-original">
            <summary>对照原案 · {base.smiles === p.smiles ? '结构相同' : '结构已变'}</summary>
            <p>{base.hypothesis}</p>
            <code>{base.smiles}</code>
            {comments.map((c) => (
              <p key={c.agent}>
                {c.agent} · {verdicts[c.verdict]}　{c.text}
              </p>
            ))}
          </details>
        )}
        <h4>{revision ? '回应与修订依据' : '依据与局限'}</h4>
        <p>{p.rationale}</p>
        <h4>待验证假设</h4>
        <p>{p.hypothesis}</p>
        <h4>评价与否定条件</h4>
        <p>{p.test}</p>
        {p.observationIds
          .map((id) => r.observations.find((o) => o.id === id))
          .map((o) => o && <Reading key={o.id} o={o} s={s} />)}
        {citations(p.citations)}
        {!revision && comments.length > 0 && (
          <button type="button" className="sd-link" onClick={() => jump('质疑', p.id)}>
            查看针对本案的质疑 · {comments.length}
            <ArrowRight size={13} />
          </button>
        )}
      </article>
    );
  };
  return (
    <section className="sd-panel" aria-label="研讨记录">
      <header>
        <div className="sd-row">
          <b>
            {past ? <History size={15} /> : <MessageCircle size={15} />}第 {r.number} 轮 ·{' '}
            {past ? '历史回看' : phaseNames[s.phase]}
          </b>
          <small>{time(r.at)}</small>
        </div>
        <div className="sd-seats">
          {r.team.map((m) => (
            <button
              type="button"
              key={m.id}
              title={[m.model, m.role].filter(Boolean).join(' · ')}
              aria-label={'定位评审席 ' + m.id}
              aria-pressed={selected === m.id}
              onClick={() => jump(current === '证据' ? '提案' : current, m.id)}
            >
              {m.id}
            </button>
          ))}
          <small>{r.observations.length} 条读数</small>
        </div>
      </header>
      <div className="sd-nav" role="group" aria-label="研讨阶段">
        {tabs.map((t, i) => (
          <button type="button" aria-label={t} key={t} aria-pressed={t === current} onClick={() => jump(t)}>
            {t}
            <small>{counts[i]}</small>
          </button>
        ))}
      </div>
      <div className="sd-scroll" ref={viewport}>
        {!past && s.phase === 'attention' && (
          <div className="sd-caution" role="status">
            <CircleAlert size={15} />
            {s.title}
          </div>
        )}
        {r.instruction && (
          <p className="sd-instruction">
            <b>研究者介入</b>　{r.instruction}
          </p>
        )}
        {disputed && (
          <article className="sd-dispute">
            <b>
              <Scale size={15} />
              选择本轮修订案
            </b>
            <select
              aria-label="裁决修订案"
              value={vote}
              disabled={disabled}
              onChange={(e) => {
                rule(e.target.value);
                pick(e.target.value);
              }}
            >
              <option value="">请核对后选择</option>
              {revised.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.agent} · {p.title} · {tally(p.id)} 票
                </option>
              ))}
            </select>
            <button
              type="button"
              className="ps-button ps-primary"
              disabled={disabled || !revised.some((p) => p.id === vote)}
              onClick={() => onCommand({ action: 'choose', proposalId: vote })}
            >
              确认裁决
            </button>
          </article>
        )}
        {chosen && (
          <article className="sd-winner">
            <b>
              <Check size={15} />
              {r.byUser ? '研究者裁决' : '本轮选择'} · {chosen.agent}
            </b>
            <button type="button" className="sd-title" onClick={() => jump('修订', chosen.id)}>
              {chosen.title}
            </button>
            {r.reason && <p>{r.reason}</p>}
            {r.result && (
              <p>
                {r.result.model} · {r.result.routes} 条预测路线，模型标记可解 {r.result.solved} 条
              </p>
            )}
          </article>
        )}
        {current === '提案' && initial.map((p) => showProposal(p, false))}
        {current === '修订' && revised.map((p) => showProposal(p, true))}
        {current === '质疑' &&
          r.challenges.map((c, i) => (
            <article key={c.agent + '-' + i} data-focus={selected === c.agent || selected === c.proposalId}>
              <div className="sd-row">
                {seat(c.agent)}
                <strong data-verdict={c.verdict}>{verdicts[c.verdict]}</strong>
              </div>
              <button type="button" className="sd-link" onClick={() => jump('提案', c.proposalId)}>
                针对 {name(c.proposalId)}
                <ArrowRight size={12} />
              </button>
              <p>{c.text}</p>
              {citations(c.citations)}
            </article>
          ))}
        {current === '表决' && (
          <>
            {!!revised.length && (
              <article className="sd-tally">
                <b>
                  <Scale size={15} />
                  修订案票数
                </b>
                {revised.map((p) => (
                  <button type="button" key={p.id} onClick={() => jump('修订', p.id)}>
                    <span>
                      {p.agent} · {p.title}
                    </span>
                    <strong>{tally(p.id)} 票</strong>
                  </button>
                ))}
              </article>
            )}
            {r.votes.map((v) => (
              <article key={v.agent} data-focus={selected === v.agent || selected === v.proposalId}>
                <div className="sd-row">
                  {seat(v.agent)}
                  <small>独立表决</small>
                </div>
                <button type="button" className="sd-link" onClick={() => jump('修订', v.proposalId)}>
                  支持 {name(v.proposalId)}
                  <ArrowRight size={13} />
                </button>
                <p>{v.reason}</p>
                {citations(v.citations)}
              </article>
            ))}
          </>
        )}
        {current === '证据' && (
          <>
            <h3>
              <FlaskConical size={14} />
              实验读数 · {r.observations.length}
            </h3>
            {r.observations.length ? (
              r.observations.map((o) => <Reading key={o.id} o={o} s={s} />)
            ) : (
              <p>本轮没有关联读数。</p>
            )}
            <h3>
              <BookOpen size={14} />
              研读原文 · {r.passages.length}
            </h3>
            {r.passages.map((p) => {
              const source = s.sources.find((x) => x.id === p.sourceId);
              return (
                <article key={p.id} data-focus={selected === p.id}>
                  <button type="button" className="sd-title" onClick={() => pick(p.id)}>
                    {p.id} · {source?.title ?? p.sourceId}
                  </button>
                  <small>
                    {source?.reference} · 第 {p.offset + 1}–{p.offset + p.text.length} 位
                  </small>
                  <p className="sd-original-text">{p.text}</p>
                </article>
              );
            })}
          </>
        )}
        {!counts[tabs.indexOf(current)] && current !== '证据' && (
          <div className="sd-empty">
            <FileCheck2 size={22} />
            <p>本轮尚无{current}记录。</p>
          </div>
        )}
      </div>
      <footer>引文按原文字位定位，核对匹配不代表假设已获验证。</footer>
    </section>
  );
}
