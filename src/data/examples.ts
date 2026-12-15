import type { MoleculeExample } from '../types';

export const EXAMPLES: MoleculeExample[] = [
  {
    id: 'aspirin',
    name: '阿司匹林',
    englishName: 'Aspirin',
    formula: 'C₉H₈O₄',
    smiles: 'CC(=O)Oc1ccccc1C(=O)O',
    complexity: '经典酯化 · 多分支路线',
  },
  {
    id: 'benzene',
    name: '苯',
    englishName: 'Benzene',
    formula: 'C₆H₆',
    smiles: 'c1ccccc1',
    complexity: '基础芳环 · 简单路线',
  },
  {
    id: 'paracetamol',
    name: '对乙酰氨基酚',
    englishName: 'Paracetamol',
    formula: 'C₈H₉NO₂',
    smiles: 'CC(=O)Nc1ccc(O)cc1',
    complexity: '官能团转化 · 多步路线',
  },
  {
    id: 'ibuprofen',
    name: '布洛芬',
    englishName: 'Ibuprofen',
    formula: 'C₁₃H₁₈O₂',
    smiles: 'CC(C)Cc1ccc(C(C)C(=O)O)cc1',
    complexity: '复杂侧链 · 汇聚路线',
  },
];
