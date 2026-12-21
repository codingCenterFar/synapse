import { useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  ClipboardList,
  FileText,
  FlaskConical,
  FolderKanban,
  GitBranch,
  Layers3,
  NotebookPen,
  Save,
  UserRound,
} from 'lucide-react';
import { useAssistant } from '../assistant/bridge';
import { useContinuity } from '../assistant/continuity';
import { FormTrigger } from '../assistant/Trigger';
import { hasExperimentName, metadataLimits as limits, type ExperimentMetadata } from '../workflow/experiment';
import { REVIEW_OPERATION_CODE } from '../workflow/adapter';
import { useWorkflow } from '../workflow/store';
import { useWorkspace } from '../store/useWorkspace';
import { InspectMolecule } from '../spatial/InspectMolecule';
import { MoleculeView } from './MoleculeView';
import { FieldCaption } from './ui/FieldCaption';
import { LabGlass } from './LabGlass';

const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
type Field = keyof typeof limits;
interface Props {
  metadata: ExperimentMetadata;
  onBack: () => void;
  onOpen: (id: string) => void;
  onNext: () => void;
  onSaved: () => void;
  reviewOnly: boolean;
}

function Overview({ onBack, onOpen }: Pick<Props, 'onBack' | 'onOpen'>) {
  const nodes = useWorkflow((s) => s.document.nodes);
  const edges = useWorkflow((s) => s.document.edges);
  const route = useWorkflow((s) => s.document.route);
  const accs = useWorkflow((s) => s.document.accs);
  const routesAvailable = useWorkspace((s) => !!s.result);
  const operations = nodes.filter((n) => n.data.kind === 'operation');
  const review = operations.filter((n) => n.data.operationCode === REVIEW_OPERATION_CODE).length;
  const [all, toggle] = useState(false);
  const stats = [
    { label: '流程节点', value: nodes.length },
    {
      label: review === operations.length && review ? '结构评审' : review ? '操作与评审' : '实验操作',
      value: operations.length,
    },
    { label: '连线', value: edges.length },
  ];
  return (
    <aside className="exp-basic-aside" aria-label="实验概览">
      <div className="exp-panel exp-overview-card">
        <div className="exp-preview" data-linked={!!route}>
          <div className="exp-preview-head">
            <span>
              {route ? <GitBranch /> : <FlaskConical />}
              {route ? '合成目标' : '实验概览'}
            </span>
            {route ? (
              <InspectMolecule name={route.target.name} smiles={route.target.smiles} label="查看 3D" />
            ) : (
              accs && <small>ACCS 副本</small>
            )}
          </div>
          {route ? <MoleculeView smiles={route.target.smiles} width={290} height={166} /> : <LabGlass />}
        </div>
        <div className="exp-overview-info">
          <h3>{route?.target.name || '独立实验流程'}</h3>
          {route && (
            <>
              <p>{route.routeName}</p>
              <details className="exp-structure-text">
                <summary>查看 SMILES</summary>
                <code>{route.target.smiles}</code>
              </details>
            </>
          )}
          {accs && (
            <p>
              {accs.code} · V{accs.version}
            </p>
          )}
          <dl>
            {stats.map(({ label, value }) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </div>
        {!!operations.length && (
          <div className="exp-activity">
            <h4>
              <Layers3 size={15} /> {review ? '评审与操作' : '操作列表'}
            </h4>
            <div className="exp-activity-list">
              {operations.slice(0, all ? operations.length : 3).map((op, i) => (
                <button
                  key={op.id}
                  type="button"
                  onClick={() => onOpen(op.id)}
                  aria-label={'定位操作 ' + (i + 1) + ' ' + op.data.operationName}
                  title={'定位到 ' + op.data.operationName}
                >
                  <small>{String(i + 1).padStart(2, '0')}</small>
                  <span>{op.data.operationName}</span>
                  <ChevronRight size={15} />
                </button>
              ))}
            </div>
            {operations.length > 3 && (
              <button type="button" className="exp-more" onClick={() => toggle(!all)} aria-expanded={all}>
                {all ? '收起列表' : '查看全部 ' + operations.length + ' 项'}
              </button>
            )}
          </div>
        )}
        {!operations.length && (
          <p className="exp-record-tip">
            <ClipboardList size={17} />
            在下一步选择设备或导入流程模板，即可开始编排。
          </p>
        )}
        <button className="exp-back-link" type="button" onClick={onBack}>
          <ArrowLeft size={16} />
          {route || routesAvailable ? '返回合成路线' : '返回分子设计'}
        </button>
      </div>
    </aside>
  );
}

export function ExperimentBasics({ metadata, reviewOnly, onBack, onOpen, onNext, onSaved }: Props) {
  const nameRef = useRef<HTMLInputElement>(null);
  const [edited, setEdited] = useState(false);
  const [error, setError] = useState(false);
  const stored = useWorkflow((s) => s.lastSavedAt);
  const pending = useContinuity((s) =>
    s.preview?.kind === 'basic' && s.preview.document.id === metadata.workflowId
      ? s.preview.changes.length
      : 0,
  );
  const unsaved = useWorkflow((s) => s.hasUnsavedChanges);
  const valid = hasExperimentName(metadata.name);
  // Reserved names identify untitled documents in the editor. Let the user
  // type immediately, without writing to the record merely by opening it.
  const name = edited || valid ? metadata.name : '';
  const savedTime = stored && Number.isFinite(Date.parse(stored)) ? clock.format(new Date(stored)) : null;

  function change(field: Field, value: string) {
    if (field === 'name') {
      setEdited(true);
      setError(false);
    }
    useWorkflow.getState().patchMetadata({ [field]: value });
  }
  function save(next: boolean) {
    if (pending) {
      useAssistant.getState().showForm();
      return;
    }
    if (!valid) {
      setError(true);
      nameRef.current?.focus();
      nameRef.current?.select();
      return;
    }
    const store = useWorkflow.getState();
    const trimmed = metadata.name.trim();
    const failure = trimmed === metadata.name ? store.saveDraft() : store.patchMetadata({ name: trimmed });
    if (failure) return;
    if (next) onNext();
    else onSaved();
  }
  function caption(key: Field, label: string, value: string) {
    return (
      <FieldCaption
        id={'experiment-' + key}
        label={label}
        required={key === 'name'}
        value={value}
        limit={key === 'owner' || key === 'project' ? undefined : limits[key]}
      />
    );
  }
  return (
    <div className="exp-basic-layout">
      <form
        className="exp-panel exp-basic-form"
        aria-labelledby="exp-basic-title"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          save(true);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || !(e.metaKey || e.ctrlKey)) return;
          if (e.key.toLowerCase() === 's' || e.key === 'Enter') {
            e.preventDefault();
            if (!e.repeat) save(e.key === 'Enter');
          }
        }}
      >
        <header className="exp-section-heading">
          <span className="exp-heading-icon">
            <FileText size={21} />
          </span>
          <h2 id="exp-basic-title">实验基本信息</h2>
          <span className="exp-save-state" data-state={unsaved ? 'issue' : stored ? 'saved' : 'draft'}>
            {unsaved ? <AlertCircle /> : stored ? <Check /> : <Save />}
            {unsaved ? '未保存' : pending ? pending + ' 项待确认' : stored ? '已保存' : '本地草稿'}
            {!pending && !unsaved && savedTime && <time dateTime={stored ?? undefined}>{savedTime}</time>}
          </span>
          <FormTrigger />
        </header>
        <div className="exp-form-grid">
          <div className={'exp-field exp-span-full' + (error ? ' has-error' : '')}>
            {caption('name', '实验名称', name)}
            <div className="exp-title-input">
              <input
                id="experiment-name"
                ref={nameRef}
                value={name}
                required
                autoComplete="off"
                maxLength={limits.name}
                aria-invalid={error && !valid}
                aria-describedby={error && !valid ? 'experiment-name-error' : undefined}
                placeholder="例如 目标分子的路线验证实验"
                onChange={(e) => change('name', e.target.value)}
              />
              {valid && <Check aria-hidden="true" size={16} />}
            </div>
            {error && !valid && (
              <small className="exp-field-error" id="experiment-name-error" role="alert">
                <AlertCircle size={14} />
                {name.trim() ? '请用具体的实验名称替换默认草稿名。' : '请输入实验名称后再继续。'}
              </small>
            )}
          </div>
          <div className="exp-field">
            {caption('owner', '负责人', metadata.owner)}
            <div className="exp-input-icon">
              <UserRound />
              <input
                id="experiment-owner"
                value={metadata.owner}
                maxLength={limits.owner}
                onChange={(e) => change('owner', e.target.value)}
                placeholder="负责人姓名"
              />
            </div>
          </div>
          <div className="exp-field">
            {caption('project', '所属项目', metadata.project)}
            <div className="exp-input-icon">
              <FolderKanban />
              <input
                id="experiment-project"
                value={metadata.project}
                maxLength={limits.project}
                onChange={(e) => change('project', e.target.value)}
                placeholder="项目名称或编号"
              />
            </div>
          </div>
          <div className="exp-record-label exp-span-full">
            <NotebookPen size={16} />
            研究记录<span>选填</span>
          </div>
          {(['purpose', 'notes'] as const).map((key) => (
            <div className="exp-field exp-span-full" key={key}>
              {caption(key, key === 'purpose' ? '实验目的' : '补充备注', metadata[key])}
              <textarea
                id={'experiment-' + key}
                value={metadata[key]}
                maxLength={limits[key]}
                rows={3}
                onChange={(e) => change(key, e.target.value)}
                placeholder={
                  key === 'purpose' ? '记录希望验证的问题和预期结果' : '补充样品信息、参考资料或待确认事项'
                }
              />
            </div>
          ))}
        </div>
        <footer className="exp-form-actions">
          {pending ? (
            <>
              <span>建议未写入 · 已保存内容保持不变</span>
              <button type="button" className="exp-button" onClick={() => useAssistant.getState().showForm()}>
                核对 {pending} 项建议 <ArrowRight size={16} />
              </button>
            </>
          ) : (
            <>
              <span>仅保存在此浏览器</span>
              <button
                type="button"
                className="exp-button"
                title="保存基本信息 (Ctrl / ⌘ + S)"
                onClick={() => save(false)}
              >
                <Save size={16} />
                保存基本信息
              </button>
              <button type="submit" className="exp-button exp-primary" title="继续 (Ctrl / ⌘ + Enter)">
                {reviewOnly ? '下一步：结构评审' : '下一步：设置参数'}
                <ArrowRight size={16} />
              </button>
            </>
          )}
        </footer>
      </form>
      <Overview onBack={onBack} onOpen={onOpen} />
    </div>
  );
}
