import { useState } from 'react';
import {
  Ban,
  Check,
  GitBranch,
  GitBranchPlus,
  GitCompareArrows,
  Lock,
  Pencil,
  Plus,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { formatConditionSummary } from './adapter';
import type { BranchRecord, FavoriteReaction, WorkbenchWorkspace } from './types';

interface BranchTreePanelProps {
  workspace: WorkbenchWorkspace;
  favorites: FavoriteReaction[];
  onSelectTarget: (targetId: string) => void;
  onSelectBranch: (branchId: string) => void;
  onForkBranch: (sourceId: string) => void;
  onRenameBranch: (branchId: string, name: string) => void;
  onDeleteBranch: (branchId: string) => void;
  onCompareWithBaseline: (branchId: string) => void;
  onAddBlacklist: (smiles: string, label: string) => string;
  onRemoveBlacklist: (id: string) => void;
  onDeleteFavorite: (id: string) => void;
}

export function BranchTreePanel({
  workspace,
  favorites,
  onSelectTarget,
  onSelectBranch,
  onForkBranch,
  onRenameBranch,
  onDeleteBranch,
  onCompareWithBaseline,
  onAddBlacklist,
  onRemoveBlacklist,
  onDeleteFavorite,
}: BranchTreePanelProps) {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [drawerTab, setDrawerTab] = useState<'blacklist' | 'favorites'>('blacklist');
  const [blkSmiles, setBlkSmiles] = useState('');
  const [blkLabel, setBlkLabel] = useState('');
  const [blkError, setBlkError] = useState('');

  const targetBranches: BranchRecord[] = Object.values(workspace.branches)
    .filter((b) => b.targetId === workspace.activeTargetId)
    .sort((a, b) => Number(b.isBaseline) - Number(a.isBaseline) || a.createdAt.localeCompare(b.createdAt));

  function submitRename(branchId: string) {
    if (draftName.trim()) onRenameBranch(branchId, draftName.trim());
    setRenamingId(null);
  }

  function submitBlacklist() {
    setBlkError('');
    const err = onAddBlacklist(blkSmiles, blkLabel);
    if (err) {
      setBlkError(err);
      return;
    }
    setBlkSmiles('');
    setBlkLabel('');
  }

  return (
    <aside className="wb-left-pane sim-pane">
      {workspace.targets.length > 1 && (
        <div className="wb-target-strip" role="tablist" aria-label="切换研究目标">
          {workspace.targets.map((t) => {
            const count = Object.values(workspace.branches).filter((b) => b.targetId === t.id).length;
            const active = t.id === workspace.activeTargetId;
            return (
              <button
                key={t.id}
                type="button"
                className="wb-target-pill"
                aria-pressed={active}
                onClick={() => onSelectTarget(t.id)}
              >
                <strong title={t.name}>{t.name}</strong>
                <small>{count}</small>
              </button>
            );
          })}
        </div>
      )}

      <section className="wb-branch-section">
        <div className="sim-pane-head">
          <h2>
            <GitBranch size={15} />
            推演分支
          </h2>
          <span>{targetBranches.length} 条</span>
        </div>

        <div className="wb-branch-list">
          {targetBranches.map((branch) => {
            const active = branch.id === workspace.activeBranchId;
            const brokenCount = Object.keys(branch.graph.brokenLinks).length;
            const manualCount = Object.values(branch.graph.reactions).filter(
              (r) => r.status === 'manual',
            ).length;
            const rxnCount = Object.keys(branch.graph.reactions).length;

            return (
              <div
                key={branch.id}
                className={`wb-branch-item ${branch.isBaseline ? 'is-baseline' : 'is-child'} ${active ? 'is-active' : ''}`}
              >
                {renamingId === branch.id ? (
                  <form
                    className="wb-rename-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      submitRename(branch.id);
                    }}
                  >
                    <input
                      value={draftName}
                      autoFocus
                      maxLength={48}
                      onChange={(e) => setDraftName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') setRenamingId(null);
                      }}
                    />
                    <button type="submit" aria-label="确认重命名">
                      <Check size={13} />
                    </button>
                  </form>
                ) : (
                  <button
                    type="button"
                    className="wb-branch-main"
                    onClick={() => onSelectBranch(branch.id)}
                  >
                    <span className="wb-branch-title">
                      {branch.isBaseline && <Lock size={12} />}
                      <strong title={branch.name}>{branch.name}</strong>
                    </span>
                    <span className="wb-branch-meta">
                      <span>{rxnCount} 步</span>
                      {brokenCount > 0 && <em className="broken">{brokenCount} 断链</em>}
                      {manualCount > 0 && <em className="manual">{manualCount} 人工</em>}
                    </span>
                  </button>
                )}

                <div className="wb-branch-ops">
                  <button
                    type="button"
                    title="从此分支派生（Fork）新分支"
                    aria-label={`从${branch.name}派生分支`}
                    onClick={() => onForkBranch(branch.id)}
                  >
                    <GitBranchPlus size={13} />
                  </button>
                  {!branch.isBaseline && (
                    <>
                      <button
                        type="button"
                        title="与 Baseline 进行条件级对比"
                        aria-label={`对比${branch.name}`}
                        onClick={() => onCompareWithBaseline(branch.id)}
                      >
                        <GitCompareArrows size={13} />
                      </button>
                      <button
                        type="button"
                        title="重命名分支"
                        aria-label={`重命名${branch.name}`}
                        onClick={() => {
                          setRenamingId(branch.id);
                          setDraftName(branch.name);
                        }}
                      >
                        <Pencil size={12} />
                      </button>
                      <button
                        type="button"
                        title="删除分支"
                        aria-label={`删除${branch.name}`}
                        onClick={() => onDeleteBranch(branch.id)}
                      >
                        <Trash2 size={12} />
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="wb-left-drawer">
        <div className="sim-segment wb-left-drawer-tabs" role="tablist" aria-label="黑名单与收藏库">
          <button
            type="button"
            role="tab"
            aria-selected={drawerTab === 'blacklist'}
            aria-pressed={drawerTab === 'blacklist'}
            onClick={() => setDrawerTab('blacklist')}
          >
            <Ban size={11} />
            黑名单
            <small>{workspace.blacklist.length}</small>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={drawerTab === 'favorites'}
            aria-pressed={drawerTab === 'favorites'}
            onClick={() => setDrawerTab('favorites')}
          >
            <Star size={11} />
            收藏库
            <small>{favorites.length}</small>
          </button>
        </div>

        <div className="wb-left-drawer-body">
          {drawerTab === 'blacklist' ? (
            <>
              <div className="wb-blk-form">
                <input
                  value={blkSmiles}
                  placeholder="排除 SMILES（如 CC(=O)OC(=O)C）"
                  aria-label="黑名单 SMILES"
                  onChange={(e) => setBlkSmiles(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') submitBlacklist();
                  }}
                />
                <div className="wb-blk-row">
                  <input
                    value={blkLabel}
                    placeholder="别名（可选）"
                    aria-label="黑名单别名"
                    onChange={(e) => setBlkLabel(e.target.value)}
                  />
                  <button type="button" className="sim-btn" onClick={submitBlacklist}>
                    <Plus size={13} />
                    排除
                  </button>
                </div>
                {blkError && <p className="wb-field-err">{blkError}</p>}
              </div>
              <div className="wb-blk-chips">
                {!workspace.blacklist.length && (
                  <small className="wb-muted">暂无排除前体；也可右键画布分子快速加入黑名单。</small>
                )}
                {workspace.blacklist.map((item) => (
                  <span key={item.id} className="wb-blk-chip" title={item.smiles}>
                    {item.label}
                    <button
                      type="button"
                      aria-label={`移除黑名单 ${item.label}`}
                      onClick={() => onRemoveBlacklist(item.id)}
                    >
                      <X size={11} />
                    </button>
                  </span>
                ))}
              </div>
            </>
          ) : (
            <div className="wb-fav-list">
              {!favorites.length && (
                <small className="wb-muted">
                  点击画布反应节点的「收藏」，即可在插步或改条件时一键复用。
                </small>
              )}
              {favorites.slice(0, 12).map((fav) => (
                <div key={fav.id} className="wb-fav-item">
                  <div className="wb-fav-meta">
                    <strong title={fav.name}>{fav.name}</strong>
                    <small title={formatConditionSummary(fav.conditions)}>
                      {formatConditionSummary(fav.conditions)}
                    </small>
                  </div>
                  <button
                    type="button"
                    aria-label={`删除收藏 ${fav.name}`}
                    onClick={() => onDeleteFavorite(fav.id)}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </aside>
  );
}
