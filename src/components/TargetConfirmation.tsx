import { useState } from 'react';
import MoleculeView from './MoleculeView';
import Modal from './ui/Modal';
import './target-confirmation.css';

interface Props {
  choices: { smiles: string; name: string }[];
  onCancel: () => void;
  onConfirm: (smiles: string) => void;
}

export default function TargetConfirmation({ choices, onCancel, onConfirm }: Props) {
  const [selected, setSelected] = useState<number | null>(null);
  return <Modal open onClose={onCancel} title="确认逆合成目标" description="反应式含多个产物。请选择本轮要探索的一个产物。">
    <fieldset className="target-choices">
      <legend>目标产物</legend>
      {choices.map(({ smiles, name }, index) =>
        <label key={index} className="target-choice">
          <input type="radio" name="inference-target" checked={selected === index} onChange={() => setSelected(index)} />
          <MoleculeView smiles={smiles} width={90} height={58} />
          <span><strong>{name}</strong><code>{smiles}</code></span>
        </label>)}
    </fieldset>
    <div className="target-choice-actions">
      <button className="button secondary" type="button" onClick={onCancel}>返回编辑</button>
      <button className="button primary" type="button" disabled={selected === null}
        onClick={() => { if (selected !== null) onConfirm(choices[selected].smiles); }}>确认目标并提交</button>
    </div>
  </Modal>;
}
