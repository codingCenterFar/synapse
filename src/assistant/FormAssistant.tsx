import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  AlertCircle,
  Check,
  ChevronDown,
  CircleCheck,
  ClipboardCheck,
  FilePenLine,
  LoaderCircle,
  LockKeyhole,
  PenLine,
  MessageCircleQuestion,
  LocateFixed,
  RotateCcw,
  Sparkles,
  ScanText,
  Square,
} from 'lucide-react';
import type { Scope } from './bridge';
import type { AssistantStatus } from './client';
import { modelLabel } from './providers';
import {
  displayValue,
  formPage,
  type Review,
  localFields,
  matchesForm,
  reviewForm,
  saveOnly,
  suggestBasic,
  type FormSession,
  type Values,
} from './form-plan';
import { extractForm } from './form-model';
import { parameterId } from '../workflow/parameter-schema';
import {
  combine,
  included,
  impactPrompt,
  problemText,
  questionAboutForm,
  type FormBuffer,
} from './form-followup';
import { useContinuity } from './continuity';
import type { FormInput } from './form-types';
import './form-assistant.css';

interface Props {
  session: FormSession;
  buffer: FormBuffer;
  prepared: { review?: Review; failure?: string };
  update: (patch: Partial<FormBuffer>) => void;
  onCancel: () => void;
  onDiscuss: (text: string) => void;
  onLocate: () => void;
  compact: boolean;

  scope: Scope;
  current: () => Scope;
  service?: AssistantStatus;
  onBack: () => void;
  onReload: () => void;
  onSaved: (receipt: string) => void;
}

export function FormAssistant({
  session,
  buffer,
  prepared,
  update,
  onCancel,
  onDiscuss,
  onLocate,
  compact,
  scope,
  current,
  service,
  onBack,
  onReload,
  onSaved,
}: Props) {
  const { fields, kind, record } = session;
  const { text, issue, proposal, next, expired, query = '', showFields = false } = buffer;
  const [progress, setProgress] = useState('');
  const focus = useContinuity((s) => s.focus);
  const focused =
    focus?.draftId === record.document.id && focus.nodeId === session.node?.id ? focus.path : undefined;
  const space = scope.view === 'space';
  const setText = (value: string) => update({ text: value });
  const setIssue = (issue: string) => update({ issue });
  const setNext = (next: boolean) => update({ next });
  const setQuery = (query: string) => update({ query });
  const setShowFields = (showFields: boolean) => update({ showFields });
  const setProposal = (proposal: FormBuffer['proposal']) => update({ proposal });
  const box = useRef<HTMLTextAreaElement>(null);
  const returnButton = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const controller = useRef<AbortController>();
  const submitted = useRef(false);
  const stale = expired || !matchesForm(session, scope.page);
  const canModel =
    service?.available && service.provider !== 'deepseek-cloud' && service.provider !== 'unavailable';
  const { review } = prepared;
  // Display the exact selected result. Excluded fields are separate so an
  // incompatible, now-hidden field can never blank out the committed diff.
  const rows = useMemo(() => {
    if (!proposal) return [];
    return fields.flatMap((field) => {
      const applied = review?.changes.find((change) => change.id === field.id);
      if (applied) return [applied];
      if (
        !Object.hasOwn(proposal.values, field.id) ||
        (!proposal.excluded.includes(field.id) && !prepared.failure)
      )
        return [];
      return [
        {
          id: field.id,
          label: field.label,
          path: field.path,
          before: displayValue(field),
          after: proposal.values[field.id],
        },
      ];
    });
  }, [fields, proposal, review, prepared.failure]);
  const manualSave = proposal && !Object.keys(proposal.values).length;
  const empty = !fields.length;
  const pending = !!text.trim();
  const notice = issue || prepared.failure || review?.problem;
  const allowSubmit =
    !!review && !review.problem && !pending && !progress && (manualSave || review.changes.length > 0);
  const title = kind === 'basic' ? '基本信息' : kind === 'stocks' ? '物料核对' : '操作参数';
  const defaultText =
    kind === 'basic'
      ? '实验名称改为样品复核，负责人林悦，所属项目 P-03'
      : kind === 'stocks'
        ? '填写物料名称、可用量与单位，或补充核对备注'
        : '输入字段名和具体值，多个修改用逗号或换行分隔';
  const examples = fields.filter((f) => !f.value && f.required);
  const ordered = [...examples, ...fields.filter((f) => f.value || !f.required)];
  if (focused) ordered.sort((a, b) => Number(b.id === focused) - Number(a.id === focused));
  const filtered = ordered.filter((f) =>
    [f.label, ...(f.aliases ?? [])].some((s) => s.toLowerCase().includes(query.trim().toLowerCase())),
  );
  const suggested = kind === 'basic' ? suggestBasic(session) : {};
  const nextTitle = kind === 'basic' ? '设置实验参数' : '物料核对';

  useEffect(() => {
    if (stale) controller.current?.abort();
  }, [stale]);
  useEffect(() => {
    if (proposal || stale) returnButton.current?.focus({ preventScroll: true });
    else if (!matchMedia('(max-width: 720px)').matches) box.current?.focus({ preventScroll: true });
    return () => controller.current?.abort();
  }, []);
  useLayoutEffect(() => {
    const panel = body.current;
    if (!focused || !panel) return;
    const target = panel.querySelector<HTMLElement>('[data-path="' + CSS.escape(focused) + '"]');
    if (!target) return;
    const rect = target.getBoundingClientRect(),
      frame = panel.getBoundingClientRect();
    if (rect.top < frame.top || rect.bottom > frame.bottom) {
      panel.scrollBy({
        top: rect.top - frame.top - 10,
        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      });
    }
  }, [focused, proposal]);

  // A preview only marks the real controls. It never dispatches input
  // events or puts proposed values into the auto-saving form.
  useLayoutEffect(() => {
    if (stale || !review?.changes.length) return;
    const marked = new Set<HTMLElement>();
    for (const change of review.changes) {
      const target =
        kind === 'basic'
          ? document.getElementById('experiment-' + change.id)
          : session.node
            ? document.getElementById(parameterId(session.node.id, change.id))
            : document.querySelector<HTMLElement>(
                '.exp-material-card[data-demand="' + CSS.escape(change.path ?? '') + '"]',
              );
      if (target) marked.add(target);
    }
    if (session.node) {
      const pin = document.querySelector<HTMLElement>('.wf-canvas .lab-pin[aria-pressed="true"]');
      if (pin) marked.add(pin);
    }
    for (const target of marked) target.dataset.formPreview = 'true';
    return () => {
      for (const target of marked) delete target.dataset.formPreview;
    };
  }, [kind, review, session, stale, space]);

  function locate(field: FormInput) {
    if (stale || !matchesForm(session, current().page)) return;
    if (session.node && field.path) {
      useContinuity.getState().point(record.document.id, session.node.id, field.path);
      if (compact) onLocate();
      return;
    }
    const element =
      kind === 'basic'
        ? document.getElementById('experiment-' + field.id)
        : document.querySelector<HTMLElement>(
            '.exp-material-card[data-demand="' + CSS.escape(field.path ?? '') + '"]',
          );
    if (!element) return;
    if (compact) onLocate();
    requestAnimationFrame(() => {
      element.scrollIntoView({
        block: 'nearest',
        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      });
      element.focus({ preventScroll: true });
    });
  }

  function prefill(field: FormInput, value = '') {
    setIssue('');
    setShowFields(false);
    setQuery('');
    setText([text.trim(), field.label + '：' + value].filter(Boolean).join('\n'));
    box.current?.focus();
    requestAnimationFrame(() => box.current?.scrollIntoView({ block: 'nearest' }));
  }
  function stage(changes: Values, origin: string) {
    setProposal(combine(session, changes, origin, proposal));
    setText('');
    setIssue('');
    setShowFields(false);
    setQuery('');
    returnButton.current?.focus({ preventScroll: true });
    requestAnimationFrame(() => body.current?.scrollTo({ top: 0 }));
  }
  async function analyze(model: boolean) {
    const raw = text.trim();
    if (!raw || stale || controller.current) return;
    if (
      !model &&
      proposal &&
      questionAboutForm(raw, session) &&
      !/(?:改|设|换|填)(?:为|到|成)|[:：=]/.test(raw)
    ) {
      update({ text: '', issue: '' });
      onDiscuss(raw);
      return;
    }
    setIssue('');
    const run = new AbortController();
    controller.current = run;
    const timeout = setTimeout(() => run.abort('timeout'), 93000);
    try {
      let values: Values;
      if (model && service) {
        setProgress('正在连接模型');
        values = await extractForm(scope, fields, raw, service, run.signal, setProgress);
      } else values = localFields(session, raw);
      run.signal.throwIfAborted();
      if (!matchesForm(session, current().page)) {
        update({ expired: true });
        return;
      }
      if (/下[一1]步[。！!\s]*$/.test(raw)) setNext(true);
      if (saveOnly(raw) && !proposal) stage({}, '表单原值');
      else stage(values, model ? '模型摘录' : '你的输入');
    } catch (e) {
      if (!run.signal.aborted) setIssue(problemText(e));
      else if (run.signal.reason === 'timeout') setIssue('识别超时，文字已保留，可使用本地识别。');
    } finally {
      clearTimeout(timeout);
      controller.current = undefined;
      setProgress('');
    }
  }

  function submit() {
    if (!proposal || stale || !allowSubmit || submitted.current || controller.current) return;
    const snapshot = current();
    const page = formPage(snapshot.page);
    if (!page || !matchesForm(session, snapshot.page)) {
      update({ expired: true });
      return;
    }
    submitted.current = true;
    try {
      const checked = reviewForm(session, included(proposal));
      if (checked.problem) throw Error(checked.problem);
      const failure = page.form.submit(record, checked.edit);
      if (failure) throw Error(failure);
      const inSpace = snapshot.view === 'space';
      const advance = !inSpace && next && kind !== 'stocks' && !session.galleryNote;
      if (advance) page.gotoStep(kind === 'basic' ? 2 : 3);
      else if (kind === 'basic' && page.step !== 1) page.gotoStep(1);
      else if (!inSpace && kind === 'parameters' && session.node && checked.changes.length)
        page.locate(session.node.id, checked.changes[0].path);
      const summary = checked.changes.length ? '已更新 ' + checked.changes.length + ' 项' : '已核对并保存';
      onSaved(session.title + ' · ' + summary + (advance ? '，已进入' + nextTitle : ''));
    } catch (e) {
      submitted.current = false;
      if (e instanceof Error && e.message.includes('另一页面')) update({ expired: true, issue: e.message });
      else setIssue(problemText(e));
    }
  }

  return (
    <section className="fa-pane" aria-label="智能填表" data-mode={proposal ? 'review' : 'input'}>
      <div className="fa-heading">
        <button type="button" ref={returnButton} onClick={onBack} aria-label="返回研究对话">
          <ArrowLeft />
        </button>
        <div>
          <small>
            智能填表 <span>/</span> {title}
          </small>
          <h2>{session.node?.data.operationName || record.document.name || '未命名实验'}</h2>
        </div>
        <span className="fa-state" data-review={!!proposal}>
          <i />
          {stale ? '已暂停' : proposal ? '待确认' : '待填写'}
        </span>
      </div>
      {stale ? (
        <div className="fa-empty" role="status">
          <AlertCircle />
          <h3>表单已经变化</h3>
          {issue.includes('另一页面') ? (
            <p className="fa-error" role="alert">
              {issue}
            </p>
          ) : (
            <p>草稿、步骤或所选设备发生了变化。原预览未写入，请重新读取当前表单。</p>
          )}
          {formPage(scope.page) && !issue.includes('另一页面') && (
            <button className="ai-primary" onClick={onReload}>
              <RotateCcw />
              读取当前表单
            </button>
          )}
        </div>
      ) : empty ? (
        <div className="fa-empty">
          <ClipboardCheck />
          <h3>暂无可填写的字段</h3>
          <p>
            {kind === 'stocks'
              ? '请先在操作参数中填写物料名称和编码，再进行核对。'
              : '请先选择已加入实验的操作。'}
          </p>
          <button onClick={onBack}>返回对话</button>
        </div>
      ) : (
        <>
          <div className="fa-scroll" ref={body}>
            {session.galleryNote && (
              <div className="fa-gallery-note">
                当前是设备预览。这里仅填写实验基本信息，设备加入实验后可智能填参。
              </div>
            )}
            {!proposal && (
              <div className="fa-intro">
                <span>
                  <FilePenLine />
                </span>
                <h3>
                  {kind === 'basic'
                    ? '用一句话填写实验记录'
                    : kind === 'stocks'
                      ? '录入已核对的库存'
                      : '一起整理这台设备的参数'}
                </h3>
                <p>
                  {kind === 'basic'
                    ? '可以同时填写多项。核对修改前后的内容，再保存到当前实验。'
                    : kind === 'stocks'
                      ? '请提供实际数量与单位。需求不完整的物料只能填写备注。'
                      : '只修改当前操作的可见字段。请提供确定的数值，单位与表单保持一致。'}
                </p>
              </div>
            )}
            {proposal && (
              <div className="fa-review">
                <div className="fa-section">
                  <h3>{manualSave ? '核对当前内容' : '核对修改'}</h3>
                  <strong aria-live="polite">
                    {manualSave ? fields.length + ' 个字段' : (review?.changes.length ?? 0) + ' 项变更'}
                  </strong>
                </div>
                {manualSave ? (
                  <dl className="fa-list">
                    {fields.map((field) => (
                      <div key={field.id}>
                        <dt>{field.label}</dt>
                        <dd>{displayValue(field) || '未填写'}</dd>
                      </div>
                    ))}
                  </dl>
                ) : (
                  <div className="fa-diffs">
                    {rows.map((change) => {
                      const field = fields.find((f) => f.id === change.id)!;
                      const editable = Object.hasOwn(proposal.values, change.id);
                      const checked = !proposal.excluded.includes(change.id);
                      const row = change;
                      return (
                        <div
                          className="fa-change"
                          key={change.id}
                          data-checked={checked}
                          data-editable={editable}
                          data-path={field.path}
                          data-active={focused !== undefined && focused === field.path}
                        >
                          <div>
                            <label>
                              {editable && (
                                <input
                                  type="checkbox"
                                  disabled={!!progress}
                                  checked={checked}
                                  aria-label={'采用' + change.label}
                                  onChange={() => {
                                    setIssue('');
                                    setProposal({
                                      ...proposal,
                                      excluded: checked
                                        ? [...proposal.excluded, change.id]
                                        : proposal.excluded.filter((k) => k !== change.id),
                                    });
                                  }}
                                />
                              )}
                              {change.label}
                            </label>
                            <small>{proposal.origins[change.id] ?? '联动显示'}</small>
                            {editable && (
                              <button
                                aria-label={'修改提议 ' + change.label}
                                disabled={!!progress || pending}
                                title="重新填写"
                                onClick={() => prefill(field, proposal.values[change.id])}
                              >
                                <PenLine />
                              </button>
                            )}
                          </div>
                          <button
                            type="button"
                            className="fa-delta"
                            aria-label={'定位原字段 ' + change.label}
                            onClick={() => locate(field)}
                            title="定位到对应字段"
                          >
                            <span>{row.before || '未填写'}</span>
                            <ArrowRight />
                            <strong>{row.after || '未填写'}</strong>
                            <LocateFixed aria-hidden="true" />
                          </button>
                        </div>
                      );
                    })}
                    {!rows.length && <p>没有识别到与当前表单不同的值。可继续补充其他字段。</p>}
                  </div>
                )}
                {review?.note && <div className="fa-note">{review.note}</div>}
                {!manualSave && (
                  <button
                    type="button"
                    className="fa-discuss"
                    onClick={() => onDiscuss(impactPrompt)}
                    disabled={!!progress}
                  >
                    <MessageCircleQuestion />
                    询问修改影响
                    <ArrowRight />
                  </button>
                )}
              </div>
            )}
            <div className="fa-compose">
              <label htmlFor="fa-prompt">{proposal ? '继续补充或修改' : '告诉助理要填写的内容'}</label>
              <div className="fa-input">
                <textarea
                  ref={box}
                  id="fa-prompt"
                  rows={proposal ? 2 : 3}
                  maxLength={2000}
                  placeholder={
                    proposal
                      ? '补充字段，或问“会影响哪些记录？”'
                      : focused
                        ? fields.find((f) => f.id === focused)?.label + '：输入新的值'
                        : defaultText
                  }
                  value={text}
                  disabled={!!progress}
                  onChange={(e) => {
                    setText(e.target.value);
                    setIssue('');
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                      e.preventDefault();
                      void analyze(false);
                    }
                  }}
                />
                <div>
                  {progress ? (
                    <>
                      <span role="status">
                        <LoaderCircle className="spin" />
                        {progress}
                      </span>
                      <button onClick={() => controller.current?.abort()}>
                        <Square />
                        停止
                      </button>
                    </>
                  ) : (
                    <>
                      {canModel && (
                        <button className="fa-model" disabled={!pending} onClick={() => void analyze(true)}>
                          <Sparkles />
                          模型整理
                        </button>
                      )}
                      <button className="ai-primary" disabled={!pending} onClick={() => void analyze(false)}>
                        <ScanText />
                        {proposal ? '更新预览' : '生成预览'}
                      </button>
                    </>
                  )}
                </div>
              </div>
              {canModel && (!proposal || pending || progress) && (
                <small>默认本地识别。点「模型整理」仅将本段文字和字段名发给 {modelLabel(service)}。</small>
              )}
              {notice && pending && (
                <div className="fa-error" role="alert">
                  <AlertCircle />
                  {notice}
                </div>
              )}
            </div>
            {!proposal && Object.keys(suggested).length > 0 && (
              <button
                className="fa-suggest"
                disabled={pending || !!progress}
                onClick={() => stage(suggested, '实验概览')}
              >
                <Sparkles />
                <span>
                  根据当前实验起草<small>只补全缺少的名称或目的</small>
                </span>
                <ArrowRight />
              </button>
            )}
            <div className="fa-fields">
              <button
                className="fa-expand"
                aria-expanded={showFields}
                onClick={() => {
                  setShowFields(!showFields);
                  setQuery('');
                }}
              >
                可填写字段 · {fields.length} <ChevronDown />
              </button>
              {showFields && fields.length > 8 && (
                <input
                  type="search"
                  aria-label="筛选可填字段"
                  placeholder="按名称筛选"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              )}
              {(showFields || !proposal) && (
                <div className="fa-chips">
                  {(showFields ? filtered : ordered.slice(0, 5)).map((field) => (
                    <button
                      key={field.id}
                      data-active={focused !== undefined && focused === field.id}
                      disabled={!!progress}
                      onClick={() => prefill(field)}
                      title={[field.hint, field.options?.join(' / ')].filter(Boolean).join(' · ')}
                    >
                      {field.label}
                      {field.unit ? ' · ' + field.unit : ''}
                      {field.required && !field.value && <i>*</i>}
                      {showFields && (
                        <small>{field.options?.join(' / ') || field.hint || displayValue(field)}</small>
                      )}
                    </button>
                  ))}
                  {showFields && !filtered.length && <span>没有匹配的字段</span>}
                </div>
              )}
            </div>
          </div>
          <div className="fa-foot">
            {notice && !pending && (
              <div className="fa-error" role="alert">
                <AlertCircle />
                {notice}
              </div>
            )}
            {proposal && kind !== 'stocks' && !session.galleryNote && !space && (
              <label>
                <input type="checkbox" checked={next} onChange={(e) => setNext(e.target.checked)} />
                保存后进入{nextTitle}
              </label>
            )}
            <small>
              <LockKeyhole />
              {proposal && !manualSave
                ? '建议尚未写入 · 仅保存到本地草稿'
                : '仅保存到此浏览器的实验草稿，不下发设备。'}
            </small>
            <div>
              {proposal ? (
                <>
                  <button onClick={onCancel}>取消修改</button>
                  <button className="ai-primary" disabled={!allowSubmit} onClick={submit}>
                    <Check />
                    确认提交到草稿
                  </button>
                </>
              ) : (
                <button
                  className="fa-check-current"
                  disabled={pending || !!progress}
                  onClick={() => stage({}, '表单原值')}
                >
                  <CircleCheck />
                  核对已填内容并保存
                  <ArrowRight />
                </button>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
