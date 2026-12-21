import { useRef, useState } from 'react';
import { Bookmark, GitFork, ShieldCheck } from 'lucide-react';
import { Modal } from '../components/ui/Modal';
import type { EvidenceBundle } from '../evidence/types';
import type { TimelineNode } from './history';
import { stamp, typeOf } from './Timeline';

export interface Intent {
  kind: 'fork' | 'snapshot';
  source: TimelineNode;
  alternatives: TimelineNode[];
  bundles: EvidenceBundle[];
  candidate?: string;
}
export function VersionDialog({
  intent,
  onClose,
  onSave,
}: {
  intent: Intent;
  onClose: () => void;
  onSave: (entry: TimelineNode, title: string) => void;
}) {
  const fork = intent.kind === 'fork';
  const [index, setIndex] = useState(0);
  const entry = [intent.source, ...intent.alternatives][index];
  const [name, setName] = useState('');
  const [error, fail] = useState('');
  const busy = useRef(false);
  const initial = useRef<HTMLInputElement>(null);
  const example = intent.source.title.slice(0, 38) + (fork ? ' · 新方向' : ' · 核对版本');
  const label = fork ? '分支名称' : '版本名称';
  const Icon = fork ? GitFork : Bookmark;
  return (
    <Modal
      open
      title={fork ? '创建研究分支' : '保存版本快照'}
      className="rl-dialog"
      onClose={onClose}
      initialFocus={initial}
      description={
        fork ? '新分支独立保存，可从时间轴回到原记录。' : '固定当前节点的记录，之后可以从此版本创建分支。'
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (busy.current) return;
          if (!name.trim()) {
            fail('请填写' + label + '。');
            initial.current?.focus();
            return;
          }
          busy.current = true;
          try {
            onSave(entry, name.trim());
          } catch (e) {
            fail(e instanceof Error ? e.message : '未能保存，请检查存储空间。');
            busy.current = false;
          }
        }}
      >
        <div className="rl-source">
          <Icon size={19} />
          <div>
            <small>
              来源 · {typeOf(intent.source)} · {stamp(intent.source)}
            </small>
            <strong>{intent.source.title}</strong>
          </div>
        </div>
        <label className="rl-form-name">
          {label}
          <input
            ref={initial}
            placeholder={example}
            value={name}
            maxLength={80}
            autoComplete="off"
            onChange={(e) => {
              fail('');
              setName(e.target.value);
            }}
          />
        </label>
        {!!intent.alternatives.length && (
          <fieldset>
            <legend>保留范围</legend>
            {[intent.source, ...intent.alternatives].map((choice, i) => (
              <label key={i} data-chosen={i === index}>
                <input
                  type="radio"
                  name="origin"
                  checked={i === index}
                  onChange={() => {
                    setIndex(i);
                    fail('');
                  }}
                />
                <span>
                  <b>
                    {i === 0 ? '原节点' : choice.route?.id === intent.candidate ? '对照 B' : '参照 A'} ·{' '}
                    {choice.route?.name ?? '仅推理批次'}
                  </b>
                  <small>
                    {choice.draft
                      ? '复制实验内容、映射、手动核料与已有快照'
                      : choice.route
                        ? '保留该候选与批次，不带入其他路线的实验'
                        : '保留全部候选，不预选路线'}
                  </small>
                </span>
              </label>
            ))}
          </fieldset>
        )}
        <div className="rl-scope">
          <ShieldCheck size={17} />
          <span>
            {entry.draft
              ? '包含「' +
                entry.draft.document.name +
                '」的 ' +
                entry.draft.document.nodes.filter((n) => n.data.kind === 'operation').length +
                ' 项操作。'
              : ''}
            {intent.bundles.length ? '保留 ' + intent.bundles.length + ' 条路线各自的检索记录。' : ''}
            {fork ? '不重新推理，不回写企业实验。' : '仅保存到当前浏览器。'}
          </span>
        </div>
        {error && (
          <p className="rl-warning" role="alert">
            {error}
          </p>
        )}
        <div className="rl-dialog-buttons">
          <button type="button" className="button secondary" onClick={onClose}>
            取消
          </button>
          <button className="button primary" type="submit">
            <Icon size={16} />
            {fork ? '确认创建分支' : '确认保存版本'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
