import { Molecule } from 'openchemlib';
import type { MoleculeInput } from '../types';

/** Atom mapping and SMILES traversal order do not change molecular identity. */
export function moleculeIdentity(smiles: string): string {
  const molecule = Molecule.fromSmiles(smiles);
  if (!molecule.getAllAtoms()) throw new Error('结构中没有可识别的原子。');
  return molecule.getIDCode();
}

export function productSmiles(input: MoleculeInput): string {
  return input.mode === 'reaction' ? input.targetSmiles ?? input.smiles.split('>')[2] ?? '' : input.smiles;
}

export function reactionProducts(input: MoleculeInput): string[] {
  const sections = input.smiles.trim().split('>');
  if (input.mode !== 'reaction' || sections.length !== 3 || !sections[2]) return [];
  const product = Molecule.fromSmiles(sections[2]);
  const fragments = product.getFragments();
  if (fragments.length <= 1) return [sections[2]];
  return fragments.map((fragment) => fragment.toSmiles());
}

export function validateInput(input: MoleculeInput, { requireProductChoice = true } = {}): MoleculeInput {
  if (!input || typeof input.smiles !== 'string' || !['molecule', 'reaction'].includes(input.mode)) {
    throw new Error('无法读取化学结构，请重新绘制或导入 SMILES。');
  }
  const smiles = input.smiles.trim();
  if (!smiles) throw new Error('请先绘制分子，或输入 SMILES 后再开始推理。');
  if (smiles.length > 50000) throw new Error('结构超过当前输入上限，请缩小结构后重试。');
  const sections = smiles.split('>');
  if (input.mode === 'reaction' && (sections.length !== 3 || !sections[0] || !sections[2])) {
    throw new Error('反应式需要反应物和产物，请在反应箭头两侧补全结构。');
  }
  if (input.mode === 'molecule' && sections.length !== 1) {
    throw new Error('检测到反应式，请切换到“反应式”模式。');
  }
  try {
    for (const section of sections) {
      if (section) moleculeIdentity(section);
    }
  } catch {
    throw new Error('化学结构无法识别，请检查 SMILES、原子与化学键是否完整。');
  }
  const products = reactionProducts({ ...input, smiles });
  if (requireProductChoice && products.length > 1 && !input.targetSmiles) throw new Error('反应式包含多个产物，请先选择逆合成目标。');
  if (input.targetSmiles !== undefined) {
    const choice = input.targetSmiles;
    if (input.mode === 'reaction' && typeof choice === 'string' && choice.length <= 50000) {
      try {
        const choiceIdentity = moleculeIdentity(choice);
        if (products.some((product) => moleculeIdentity(product) === choiceIdentity)) return { ...input, smiles };
      } catch { /* Report an invalid target together with out-of-reaction choices. */ }
    }
    throw new Error('所选目标必须是反应式中的一个产物。');
  }
  return { ...input, smiles };
}
