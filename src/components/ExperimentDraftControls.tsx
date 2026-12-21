import { memo, useRef, useState } from 'react';
import { FileText, FolderOpen, Plus, Search, X, ChevronRight } from 'lucide-react';
import { useWorkflow } from '../workflow/store';
import { useWorkspace } from '../store/useWorkspace';
import { routeLinkFor, routeLinksMatch } from '../workflow/route-link';
import { Modal } from './ui/Modal';
import { LibraryButton } from '../enterprise/Library';

const noDrafts = [] as const;
const displayDate = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'Asia/Shanghai',
});

export const ExperimentDraftControls = memo(function ExperimentDraftControls({
  onSwitch,
}: {
  onSwitch: () => void;
}) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const name = useWorkflow((state) => state.document.name);
  const id = useWorkflow((state) => state.document.id);
  const draftRoute = useWorkflow((state) => state.document.route);
  const batch = useWorkspace((s) => s.history.find((b) => b.id === s.activeBatchId));
  const selected = useWorkspace((s) => s.selectedRouteId);
  const adopted = batch?.result?.routes.find((r) => r.id === selected);
  const route = adopted && batch ? (routeLinkFor(adopted, batch) ?? undefined) : undefined;
  const mismatch = draftRoute && route && !routeLinksMatch(draftRoute, route);
  const drafts = useWorkflow((state) => (pickerOpen ? state.drafts : noDrafts));
  const term = filter.trim().toLowerCase();
  const matches = drafts.filter(
    (draft) =>
      !term ||
      [
        draft.document.name,
        draft.document.accs?.code,
        draft.document.route?.target.name,
        draft.metadata.project,
        draft.metadata.owner,
      ].some((value) => value?.toLowerCase().includes(term)),
  );
  const openButton = useRef<HTMLButtonElement>(null);
  const closePicker = () => {
    setPickerOpen(false);
    requestAnimationFrame(() => openButton.current?.focus());
  };
  const open = (id: string, discardUnsaved = false) => {
    const { hasUnsavedChanges, openDraft } = useWorkflow.getState();
    if (hasUnsavedChanges && !discardUnsaved) {
      setPendingId(id);
      return;
    }
    const message = openDraft(id, discardUnsaved);
    if (message) {
      setError(message);
      return;
    }
    setPickerOpen(false);
    onSwitch();
  };

  return (
    <>
      <div className="exp-draft-toolbar" aria-label="实验草稿管理">
        <span className="exp-current-draft">
          <FileText size={17} aria-hidden="true" />
          <strong>{name || '未命名实验流程'}</strong>
        </span>
        <button
          className="exp-button"
          type="button"
          onClick={() => {
            if (!useWorkflow.getState().createDraft()) onSwitch();
          }}
        >
          <Plus size={16} />
          新建实验
        </button>
        <button
          ref={openButton}
          className="exp-button"
          type="button"
          onClick={() => {
            setError('');
            setPendingId(null);
            setFilter('');
            setPickerOpen(true);
          }}
        >
          <FolderOpen size={16} />
          打开草稿
        </button>
        <LibraryButton
          view="workflow"
          route={route ?? draftRoute}
          onCreated={onSwitch}
          routeNote={
            mismatch
              ? '当前草稿关联「' + draftRoute.routeName + '」。如需改用下方已采用路线，请勾选关联。'
              : !route && draftRoute
                ? '当前没有已采用路线。可勾选沿用当前草稿的路线记录。'
                : undefined
          }
        />
      </div>
      <Modal
        open={pickerOpen}
        onClose={closePicker}
        title="打开实验草稿"
        description="恢复保存在此浏览器中的实验。"
        className="exp-draft-picker"
      >
        {error && <p role="alert">{error}</p>}
        {pendingId ? (
          <>
            <p role="alert">当前实验有未保存的更改。继续打开会放弃这些更改。</p>
            <div className="exp-draft-picker-actions">
              <button className="button secondary" type="button" onClick={() => setPendingId(null)}>
                返回选择
              </button>
              <button className="button primary" type="button" onClick={() => open(pendingId, true)}>
                恢复已保存草稿
              </button>
            </div>
          </>
        ) : drafts.length ? (
          <>
            <div className="exp-material-search">
              <Search size={16} />
              <input
                ref={search}
                type="search"
                aria-label="搜索实验草稿"
                placeholder="搜索名称、项目、负责人或编号"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
              {filter && (
                <button
                  type="button"
                  aria-label="清空草稿搜索"
                  onClick={() => {
                    setFilter('');
                    search.current?.focus();
                  }}
                >
                  <X size={15} />
                </button>
              )}
            </div>
            <div className="exp-draft-match" role="status">
              {term ? '匹配到' : '共'} {matches.length} 份草稿
            </div>
            <ul className="exp-draft-list">
              {matches.map((draft) => (
                <li key={draft.document.id}>
                  <button
                    className="button secondary exp-draft-option"
                    type="button"
                    aria-current={draft.document.id === id || undefined}
                    aria-label={`恢复 ${draft.document.name}`}
                    onClick={() => open(draft.document.id)}
                  >
                    <FileText size={17} aria-hidden="true" />
                    <span>
                      <strong>{draft.document.name || '未命名实验流程'}</strong>
                      <small>
                        {[
                          draft.document.route?.target.name,
                          draft.metadata.project,
                          draft.metadata.owner,
                          Number.isFinite(Date.parse(draft.document.updatedAt)) &&
                            displayDate.format(new Date(draft.document.updatedAt)),
                          draft.document.id === id && '当前草稿',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </small>
                    </span>
                    <ChevronRight size={16} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
            {!matches.length && <p className="exp-draft-empty">没有符合条件的草稿，请尝试其他关键词。</p>}
          </>
        ) : (
          <p>保存草稿后，实验会出现在这里。</p>
        )}
      </Modal>
    </>
  );
});
