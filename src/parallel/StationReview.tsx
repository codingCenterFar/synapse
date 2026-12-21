import { useRef, useState, type RefObject } from 'react';
import {
  ArrowRight,
  BookOpenCheck,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  FilePlus2,
  FlaskConical,
  GitBranch,
  History,
  LoaderCircle,
  Radio,
  ShieldCheck,
  Undo2,
} from 'lucide-react';
import { MoleculeView } from '../components/MoleculeView';
import { Modal } from '../components/ui/Modal';
import { directions } from './loop-types';
import { metrics } from './spatial-station';
import type { StationReviewData } from './station-types';
import './station-review.css';

type Action = 'approve' | 'withdraw';
interface Props {
  review: StationReviewData;
  busy: boolean;
  error?: string;
  onClose: () => void;
  onConfirm: (action: Action) => void;
}

function RouteSteps({ steps }: Pick<StationReviewData, 'steps'>) {
  const [active, setActive] = useState(0);
  const [text, setText] = useState(false);
  return (
    <section className="srr-steps" aria-label="候选步骤及来源">
      <div className="srr-line">
        <strong>
          <GitBranch size={15} />
          反应步骤 · {steps.length}
        </strong>
        <div className="srr-switch" role="group" aria-label="结构显示方式">
          <button type="button" aria-pressed={!text} onClick={() => setText(false)}>
            结构图
          </button>
          <button type="button" aria-pressed={text} onClick={() => setText(true)}>
            SMILES
          </button>
        </div>
      </div>
      <ol>
        {steps.map((step, index) => {
          const open = active === index;
          const sources = [...new Set(step.sources)];
          return (
            <li key={step.id} data-open={open}>
              <button
                type="button"
                className="srr-step"
                aria-expanded={open}
                onClick={() => setActive(open ? -1 : index)}
              >
                <b>{String(index + 1).padStart(2, '0')}</b>
                <span>{step.name}</span>
                <small data-missing={!sources.length}>
                  {sources.length ? sources.length + ' 个来源' : '缺少来源'}
                </small>
                <ChevronDown size={14} />
              </button>
              {open && (
                <div className="srr-detail">
                  <div className="srr-reaction" data-text={text}>
                    <div className="srr-inputs">
                      {step.inputs.map((input, i) => (
                        <figure key={i} title={input}>
                          {text ? (
                            <code>{input}</code>
                          ) : (
                            <MoleculeView smiles={input} width={120} height={62} />
                          )}
                          <figcaption>输入 {i + 1}</figcaption>
                        </figure>
                      ))}
                    </div>
                    <ArrowRight size={17} aria-hidden="true" />
                    <figure title={step.output}>
                      {text ? (
                        <code>{step.output}</code>
                      ) : (
                        <MoleculeView smiles={step.output} width={120} height={62} />
                      )}
                      <figcaption>产物</figcaption>
                    </figure>
                  </div>
                  <div className="srr-sources">
                    <BookOpenCheck aria-label="来源" size={14} />
                    {sources.length
                      ? sources.map((source) => <span key={source}>{source}</span>)
                      : '本步未提供可核对的来源。'}
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function Reference({ review, anchor }: { review: StationReviewData; anchor: RefObject<HTMLElement> }) {
  const { parent: p, goal, interval, auto } = review;
  const metric = metrics[p.metric];
  const unit = p.unit === '%' ? '%' : ' ' + p.unit;
  const delta =
    p.delta === undefined ? '—' : (p.delta > 0 ? '+' : '') + p.delta + (p.unit === '%' ? ' 个百分点' : unit);
  return (
    <aside className="srr-context" ref={anchor} tabIndex={-1} aria-label="本轮实测与跟踪">
      <section>
        <div className="srr-line">
          <strong>
            <History size={15} />
            本轮实测 · {metric}
          </strong>
          <b>#{p.experimentId}</b>
        </div>
        <div className="srr-values">
          <div>
            <span>事前预测</span>
            <b>{p.expected === undefined ? '未提供' : p.expected + unit}</b>
          </div>
          <div>
            <span>ACCS 实测</span>
            <b>{p.actual + unit}</b>
          </div>
          <div>
            <span>偏差</span>
            <b>{delta}</b>
          </div>
        </div>
        <dl>
          <dt>关联实验</dt>
          <dd>
            {p.code} · V{p.version}
          </dd>
          <dt>执行批次</dt>
          <dd>{p.batchId}</dd>
          <dt>实测记录</dt>
          <dd>
            {p.recordId} · 修订 {p.updateId}
          </dd>
        </dl>
      </section>
      <section>
        <div className="srr-line">
          <strong>
            <Radio size={15} />第 {review.round} 轮跟踪
          </strong>
          <b>{interval} 秒 / 次</b>
        </div>
        <dl>
          <dt>目标阈值</dt>
          <dd>
            {goal
              ? metric + ' ' + (goal.operator === 'gte' ? '≥ ' : '≤ ') + goal.value + unit + ' · 沿用本轮'
              : '未设置，不判定达标'}
          </dd>
          <dt>事前预测</dt>
          <dd>等待新批次提供，不沿用本轮</dd>
          <dt>自动复盘</dt>
          <dd>{auto ? '开启 · 偏差触发复盘' : '关闭 · 可手动复盘'}</dd>
        </dl>
        <p>企业草稿关联成功后，值守服务将持续读取进度。{!goal && '取得有效事前预测后才比较偏差。'}</p>
      </section>
    </aside>
  );
}

export function StationReview({ review, busy, error, onClose, onConfirm }: Props) {
  const { proposal: p } = review;
  const version = JSON.stringify([review.id, review.rev, review.planId, review.fingerprint]);
  const [checked, setChecked] = useState('');
  const [withdrawing, setWithdrawing] = useState('');
  const [requested, setRequested] = useState<Action>();
  const lock = useRef(false);
  const reference = useRef<HTMLElement>(null);
  const returning = withdrawing === version;
  const acknowledged = checked === version;
  const locked = busy || !!requested || !!error;
  const incomplete =
    !review.planId || !review.fingerprint || !review.steps.length || review.steps.length !== p.steps;
  function dispatch(action: Action) {
    if (lock.current || locked) return;
    if (action === 'approve' ? !acknowledged || returning || incomplete : !returning) return;
    // Never replay a creation request from this dialog, including after a
    // lost response. Only the station can reconcile the external receipt.
    lock.current = true;
    setRequested(action);
    onConfirm(action);
  }
  const ratio = p.total > 0 ? Math.max(0, Math.min(100, (p.exact / p.total) * 100)) : 0;
  const structure =
    p.same === undefined ? '未完成结构对照' : p.same ? '与本轮反应结构相同' : '与本轮反应结构不同';
  const uncertain = error && /重试|网络|无法连接|超时|中断|失败|未确认|未知/.test(error);
  const feedback =
    error && !uncertain
      ? error
      : busy && !error
        ? requested === 'withdraw'
          ? '正在登记退回请求。关闭后可在值守台核对状态。'
          : '正在核对提交状态。关闭窗口不会取消已发出的请求。'
        : '尚未取得明确回执。请返回值守台核对状态，不要重复提交。';
  return (
    <Modal
      open
      title="审核下一轮方案"
      className="ps-dialog srr-dialog"
      onClose={onClose}
      description="提交只会在 ACCS 创建实验草稿并关联跟踪，不会排程、启动实验或控制设备。"
    >
      <div className="srr-scroll">
        <section className="srr-hero" aria-label="待审方案">
          <div className="srr-molecule">
            <MoleculeView smiles={review.smiles} width={156} height={96} />
          </div>
          <div className="srr-title">
            <div>
              <span>第 {review.round} 轮</span>
              <span>候选 {p.candidate}</span>
            </div>
            <h3>{review.name}</h3>
            <strong>{directions[p.direction]}</strong>
            <p>{structure}</p>
          </div>
          <div className="srr-coverage">
            <span>结构精确匹配</span>
            <strong>
              {p.exact} <small>/ {p.total} 步</small>
            </strong>
            <div aria-hidden="true" className="srr-meter">
              <i style={{ width: ratio + '%' }} />
            </div>
            <div className="srr-flags" data-warning={p.offline || p.warnings > 0}>
              {p.offline || p.warnings ? <CircleAlert size={14} /> : <CircleCheck size={14} />}
              {p.warnings} 项提醒{p.offline ? ' · 检索不完整' : ''}
            </div>
          </div>
        </section>
        <div className="srr-ids">
          <span>
            <FlaskConical size={14} />
            {p.description}
          </span>
          <span>
            版本 {review.rev} · 指纹 <code>{review.fingerprint.slice(0, 10)}</code>
          </span>
          <button
            className="srr-jump"
            type="button"
            onClick={() => {
              reference.current?.focus({ preventScroll: true });
              reference.current?.scrollIntoView({
                block: 'start',
                behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
              });
            }}
          >
            实测与跟踪 <ChevronDown size={13} />
          </button>
        </div>
        <div className="srr-body">
          <RouteSteps key={version} steps={review.steps} />
          <Reference review={review} anchor={reference} />
        </div>
        <details className="srr-trace">
          <summary>核对目标结构与方案编号</summary>
          <dl>
            <dt>目标 SMILES</dt>
            <dd>
              <code>{review.smiles}</code>
            </dd>
            <dt>方案编号</dt>
            <dd>
              <code>{review.planId}</code>
            </dd>
            <dt>值守任务</dt>
            <dd>
              <code>{review.id}</code>
            </dd>
          </dl>
        </details>
      </div>
      <footer>
        {locked ? (
          <div className="srr-prompt">
            <div role={error ? 'alert' : 'status'}>
              {busy ? <LoaderCircle className="srr-spin" size={17} /> : <CircleAlert size={17} />}
              <span>{feedback}</span>
            </div>
            <button type="button" className="ps-button" onClick={onClose}>
              关闭并查看状态
            </button>
          </div>
        ) : returning ? (
          <div className="srr-prompt">
            <div role="alert">
              <Undo2 size={17} />
              <span>退回后不会提交到 ACCS。原草稿仅供查看，需返回值守台选择新方向或重新组队。</span>
            </div>
            <div className="srr-buttons">
              <button type="button" className="ps-button" onClick={() => setWithdrawing('')}>
                继续审核
              </button>
              <button type="button" className="ps-button srr-withdraw" onClick={() => dispatch('withdraw')}>
                确认退回
              </button>
            </div>
          </div>
        ) : (
          <>
            {incomplete && <p role="alert">方案版本或步骤不完整，请关闭并核对最新草稿。</p>}
            <label className="srr-check">
              <input
                type="checkbox"
                aria-label="已核对下一轮方案"
                checked={acknowledged}
                disabled={incomplete}
                onChange={(e) => setChecked(e.target.checked ? version : '')}
              />
              <span>已核对下一轮方案、实测版本和跟踪设置</span>
            </label>
            <div className="srr-buttons">
              <button
                className="ps-button"
                type="button"
                onClick={() => {
                  setChecked('');
                  setWithdrawing(version);
                }}
              >
                <Undo2 size={14} />
                退回重审
              </button>
              <button
                type="button"
                className="ps-button ps-primary"
                disabled={!acknowledged || incomplete}
                onClick={() => dispatch('approve')}
              >
                {acknowledged ? <FilePlus2 size={15} /> : <ShieldCheck size={15} />}确认提交到 ACCS
              </button>
            </div>
          </>
        )}
      </footer>
    </Modal>
  );
}
