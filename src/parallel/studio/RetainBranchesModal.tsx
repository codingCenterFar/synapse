import { Modal } from '../../components/ui/Modal';
import type { ParallelBranch } from '../types';

export interface RetainBranchesModalProps {
  choices?: string[];
  remaining: ParallelBranch[];
  selectionAtOpen: Map<string, number>;
  saveError: string;
  onChangeChoices: (next: string[]) => void;
  onClose: () => void;
  onSave: () => void;
}

export function RetainBranchesModal({
  choices,
  remaining,
  selectionAtOpen,
  saveError,
  onChangeChoices,
  onClose,
  onSave,
}: RetainBranchesModalProps) {
  return (
    <Modal
      open={!!choices}
      title="保留研究分支"
      description="每个版本将保存为独立推理记录、时间轴节点和实验草稿。当前工作台的采用路线与草稿保持不变。"
      onClose={onClose}
      className="ps-dialog"
    >
      {remaining
        .filter((b) => selectionAtOpen.get(b.id) === b.run.revision)
        .map((b) => (
          <label key={b.id} data-id={b.id} className="ps-check">
            <input
              type="checkbox"
              checked={choices?.includes(b.id) ?? false}
              onChange={(e) =>
                onChangeChoices(e.target.checked ? [...choices!, b.id] : choices!.filter((x) => x !== b.id))
              }
            />
            <strong>
              {b.id} · {b.name} · R{b.run.revision}
            </strong>
            <small>
              {b.disposition === 'merged'
                ? '已并入 ' + b.mergedInto + ' · '
                : b.disposition === 'retired'
                  ? '已淘汰 · '
                  : ''}
              {b.run.ranking!.chosen!.name}
            </small>
          </label>
        ))}
      {saveError && (
        <div role="alert" className="ps-error">
          {saveError}
        </div>
      )}
      <button className="ps-button ps-primary" onClick={onSave} disabled={!choices?.length}>
        确认保留 {choices?.length} 个分支
      </button>
    </Modal>
  );
}
