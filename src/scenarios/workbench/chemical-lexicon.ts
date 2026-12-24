/**
 * Pharmaceutical CMC Chemical Lexicon & Regulatory Profile Dictionary.
 *
 * Bridges raw USPTO_Condition canonical SMILES (537,714 patent records) and chemist-entered
 * condition strings into unified chemical identities graded against:
 *   - ICH Q3C (R8) Residual Solvents (Class 1 Prohibited / Class 2 PDE-Limited / Class 3 Low-Toxicity)
 *   - CHEM21 / GSK Solvent Sustainability Guide (Recommended / Problematic / Hazardous / Highly Hazardous)
 *   - ICH Q3D (R2) Elemental Impurities (Class 1, 2A, 2B Precious PGMs, 3)
 *   - Process Safety Management (PSM) Pyrophoric, Runaway-Combination, and Toxic Reagent Alerts
 */
import { molecularFormula } from './metrics';

export type SolventHazardTier = 'green' | 'amber' | 'restricted' | 'banned';

export interface SolventProfile {
  code: string;
  label: string;
  ichClass: 'Water' | 'Class 3' | 'Class 2' | 'Class 1' | 'Unlisted';
  pdeMgPerDay?: number;
  chem21: SolventHazardTier;
  boilingPointC?: number;
  replacementHint: string;
  scaleNote: string;
}

export interface CatalystMetalProfile {
  symbol: string;
  label: string;
  ichQ3DClass: 'Class 1' | 'Class 2A' | 'Class 2B' | 'Class 3';
  oralPdeUgPerDay: number;
  tier: 'precious-pgm' | 'heavy-regulated' | 'base-metal';
  scaleNote: string;
}

export interface ReagentHazardProfile {
  code: string;
  label: string;
  minScale: 'g' | 'kg';
  kgSeverity: 'warn' | 'error';
  tonSeverity: 'warn' | 'error';
  standard: string;
  detail: string;
}

interface SolventDictEntry extends SolventProfile {
  smiles: string[];
  aliases: RegExp;
}

const SOLVENT_DICTIONARY: SolventDictEntry[] = [
  {
    code: 'H2O',
    label: 'H₂O (水)',
    smiles: ['O', '[OH2]'],
    aliases: /^(?:water|h2o|水|纯化水|去离子水)$/i,
    ichClass: 'Water',
    chem21: 'green',
    boilingPointC: 100,
    replacementHint: '理想绿色介质（注意高盐废水 COD 控制）',
    scaleNote: 'CHEM21 首选绿色溶剂，无有机溶剂残留风险。',
  },
  {
    code: 'EtOH',
    label: 'EtOH (乙醇)',
    smiles: ['CCO'],
    aliases: /^(?:etoh|ethanol|乙醇|无水乙醇)$/i,
    ichClass: 'Class 3',
    pdeMgPerDay: 50,
    chem21: 'green',
    boilingPointC: 78,
    replacementHint: 'CHEM21 推荐绿色醇类溶剂',
    scaleNote: 'ICH Q3C Class 3 低毒溶剂，适合放大重结晶与加氢。',
  },
  {
    code: 'i-PrOH',
    label: 'i-PrOH (异丙醇)',
    smiles: ['CC(C)O', 'CC(O)C'],
    aliases: /^(?:ipa|i-?proh|isopropanol|2-propanol|异丙醇)$/i,
    ichClass: 'Class 3',
    pdeMgPerDay: 50,
    chem21: 'green',
    boilingPointC: 82,
    replacementHint: 'CHEM21 推荐绿色醇类溶剂',
    scaleNote: 'ICH Q3C Class 3 低毒溶剂，共沸除水与重结晶性能优异。',
  },
  {
    code: 'EtOAc',
    label: 'EtOAc (乙酸乙酯)',
    smiles: ['CCOC(C)=O', 'CC(=O)OCC'],
    aliases: /^(?:etoac|ea|ethyl\s*acetate|乙酸乙酯)$/i,
    ichClass: 'Class 3',
    pdeMgPerDay: 50,
    chem21: 'green',
    boilingPointC: 77,
    replacementHint: 'CHEM21 推荐绿色酯类萃取/反应溶剂',
    scaleNote: 'ICH Q3C Class 3 优选溶剂（强碱高温下注意酯水解）。',
  },
  {
    code: 'i-PrOAc',
    label: 'i-PrOAc (乙酸异丙酯)',
    smiles: ['CC(C)OC(C)=O', 'CC(=O)OC(C)C'],
    aliases: /^(?:i-?proac|isopropyl\s*acetate|乙酸异丙酯)$/i,
    ichClass: 'Class 3',
    pdeMgPerDay: 50,
    chem21: 'green',
    boilingPointC: 89,
    replacementHint: '放大萃取首选（比乙酸乙酯更耐水解、水溶性更低）',
    scaleNote: 'ICH Q3C Class 3 工艺放大优选酯类溶剂。',
  },
  {
    code: '2-MeTHF',
    label: '2-MeTHF (2-甲基四氢呋喃)',
    smiles: ['CC1CCCO1'],
    aliases: /^(?:2-?methf|2-methyltetrahydrofuran|2-甲基四氢呋喃)$/i,
    ichClass: 'Class 3',
    pdeMgPerDay: 50,
    chem21: 'green',
    boilingPointC: 80,
    replacementHint: 'THF 放大绿色替代（与水自动分层，便于直接分液）',
    scaleNote: '生物基可再生醚类，仍需添加抗氧剂 BHT 防过氧化物。',
  },
  {
    code: 'Acetone',
    label: 'Acetone (丙酮)',
    smiles: ['CC(C)=O'],
    aliases: /^(?:acetone|丙酮)$/i,
    ichClass: 'Class 3',
    pdeMgPerDay: 50,
    chem21: 'green',
    boilingPointC: 56,
    replacementHint: 'ICH Q3C Class 3 优选打浆与重结晶溶剂',
    scaleNote: '沸点较低（56 ℃），放大需配置冷凝尾气回收。',
  },
  {
    code: 'AcOH',
    label: 'AcOH (乙酸)',
    smiles: ['CC(=O)O'],
    aliases: /^(?:acoh|acetic\s*acid|乙酸|冰醋酸)$/i,
    ichClass: 'Class 3',
    pdeMgPerDay: 50,
    chem21: 'green',
    boilingPointC: 118,
    replacementHint: 'ICH Q3C Class 3 推荐酸性介质',
    scaleNote: '注意设备材质耐腐蚀性与低于 16.6 ℃ 凝固伴热。',
  },
  {
    code: 'Heptane',
    label: 'n-Heptane (正庚烷)',
    smiles: ['CCCCCCC'],
    aliases: /^(?:n-?heptane|heptane|正庚烷|庚烷)$/i,
    ichClass: 'Class 3',
    pdeMgPerDay: 50,
    chem21: 'green',
    boilingPointC: 98,
    replacementHint: '正己烷标准低毒替代反溶剂',
    scaleNote: 'ICH Q3C Class 3 烷烃（注意低电导率流体静电接地）。',
  },
  {
    code: 'DMSO',
    label: 'DMSO (二甲基亚砜)',
    smiles: ['CS(C)=O'],
    aliases: /^(?:dmso|dimethyl\s*sulfoxide|二甲基亚砜)$/i,
    ichClass: 'Class 3',
    pdeMgPerDay: 50,
    chem21: 'amber',
    boilingPointC: 189,
    replacementHint: '高沸点回收能耗高；严禁配伍强碱(NaH)/酰氯或升温超过 130 ℃',
    scaleNote: 'ICH Q3C Class 3，但存在自加速热分解风险（onset ~150 ℃，酸碱催化可降至 80–120 ℃）。',
  },
  {
    code: 'MeOH',
    label: 'MeOH (甲醇)',
    smiles: ['CO'],
    aliases: /^(?:meoh|methanol|甲醇)$/i,
    ichClass: 'Class 2',
    pdeMgPerDay: 30.0,
    chem21: 'amber',
    boilingPointC: 65,
    replacementHint: '建议优先评估乙醇 (EtOH) 或异丙醇 (i-PrOH) 替代',
    scaleNote: 'ICH Q3C Class 2 限制溶剂（PDE 30.0 mg/day，限度 3000 ppm），API 终步需严控残留或甲酯基因毒性杂质。',
  },
  {
    code: 'THF',
    label: 'THF (四氢呋喃)',
    smiles: ['C1CCOC1'],
    aliases: /^(?:thf|tetrahydrofuran|四氢呋喃)$/i,
    ichClass: 'Class 2',
    pdeMgPerDay: 7.2,
    chem21: 'amber',
    boilingPointC: 66,
    replacementHint: '中试放大建议评估 2-MeTHF 或 CPME 替代以便分液回收',
    scaleNote: 'ICH Q3C Class 2（PDE 7.2 mg/day，720 ppm）；与水互溶难萃取且浓缩易富集过氧化物。',
  },
  {
    code: 'MeCN',
    label: 'MeCN (乙腈)',
    smiles: ['CC#N'],
    aliases: /^(?:mecn|acn|ch3cn|acetonitrile|乙腈)$/i,
    ichClass: 'Class 2',
    pdeMgPerDay: 4.1,
    chem21: 'amber',
    boilingPointC: 82,
    replacementHint: '可评估丙酮、乙醇或乙酸乙酯替代以降低成本与残留压力',
    scaleNote: 'ICH Q3C Class 2（PDE 4.1 mg/day，410 ppm），大宗采购成本较高。',
  },
  {
    code: 'Toluene',
    label: 'Toluene (甲苯)',
    smiles: ['Cc1ccccc1'],
    aliases: /^(?:toluene|phme|甲苯)$/i,
    ichClass: 'Class 2',
    pdeMgPerDay: 8.9,
    chem21: 'amber',
    boilingPointC: 111,
    replacementHint: '优良共沸分水溶剂（终步结晶建议切换至 Class 3 溶剂）',
    scaleNote: 'ICH Q3C Class 2（PDE 8.9 mg/day，890 ppm）；非极性溶剂输送需严格静电跨接。',
  },
  {
    code: 'DCM',
    label: 'DCM (二氯甲烷)',
    smiles: ['ClCCl'],
    aliases: /^(?:dcm|ch2cl2|dichloromethane|二氯甲烷)$/i,
    ichClass: 'Class 2',
    pdeMgPerDay: 6.0,
    chem21: 'restricted',
    boilingPointC: 40,
    replacementHint: '建议改用 EtOAc、i-PrOAc、2-MeTHF 或甲苯替代',
    scaleNote: 'ICH Q3C Class 2 卤代烃（PDE 6.0 mg/day，600 ppm）且沸点仅 40 ℃，公斤/吨级面临严苛 VOC 排放与焚烧卤素腐蚀管控。',
  },
  {
    code: 'DMF',
    label: 'DMF (N,N-二甲基甲酰胺)',
    smiles: ['CN(C)C=O'],
    aliases: /^(?:dmf|dimethylformamide|二甲基甲酰胺)$/i,
    ichClass: 'Class 2',
    pdeMgPerDay: 8.8,
    chem21: 'restricted',
    boilingPointC: 153,
    replacementHint: '建议评估乙腈、丙酮、DMSO（控温）或碳酸二甲酯/Cyrene 替代',
    scaleNote: 'ICH Q3C Class 2（PDE 8.8 mg/day）且列入欧盟 REACH 生殖毒性高度关注受限溶剂；严禁与 NaH 或卤代烃高温混用。',
  },
  {
    code: 'NMP',
    label: 'NMP (N-甲基吡咯烷酮)',
    smiles: ['CN1CCCC1=O'],
    aliases: /^(?:nmp|n-methylpyrrolidone|甲基吡咯烷酮)$/i,
    ichClass: 'Class 2',
    pdeMgPerDay: 5.3,
    chem21: 'restricted',
    boilingPointC: 202,
    replacementHint: '建议评估花洒结晶溶剂、碳酸丙烯酯或 NBPT 绿色极性溶剂替代',
    scaleNote: 'ICH Q3C Class 2（PDE 5.3 mg/day）生殖毒性受限高沸点溶剂，蒸馏回收难度大。',
  },
  {
    code: 'Pyridine',
    label: 'Pyridine (吡啶)',
    smiles: ['c1ccncc1'],
    aliases: /^(?:pyridine|py|吡啶)$/i,
    ichClass: 'Class 2',
    pdeMgPerDay: 2.0,
    chem21: 'restricted',
    boilingPointC: 115,
    replacementHint: '建议改用 Et₃N、DIPEA、K₂CO₃ 或催化量 DMAP + 乙酸乙酯体系',
    scaleNote: 'ICH Q3C Class 2 严格受限碱/溶剂（PDE 仅 2.0 mg/day，200 ppm），具强烈恶臭与含氮废水处理负担。',
  },
  {
    code: 'Et2O',
    label: 'Et₂O (乙醚)',
    smiles: ['CCOCC'],
    aliases: /^(?:et2o|diethyl\s*ether|ether|乙醚)$/i,
    ichClass: 'Class 3',
    pdeMgPerDay: 50,
    chem21: 'banned',
    boilingPointC: 35,
    replacementHint: '中试/放大必须替换为 MTBE（甲基叔丁基醚）、2-MeTHF 或 THF',
    scaleNote: 'CHEM21 红色严禁放大溶剂：沸点仅 34.6 ℃、闪点 -45 ℃，极易形成爆炸性蒸汽云及过氧化物。',
  },
  {
    code: 'CHCl3',
    label: 'CHCl₃ (氯仿)',
    smiles: ['ClC(Cl)Cl'],
    aliases: /^(?:chcl3|chloroform|氯仿|三氯甲烷)$/i,
    ichClass: 'Class 2',
    pdeMgPerDay: 0.6,
    chem21: 'banned',
    boilingPointC: 61,
    replacementHint: '必须替换为 EtOAc、2-MeTHF 或甲苯',
    scaleNote: 'ICH Q3C Class 2 高毒致癌嫌疑卤代烃（PDE 极严苛，仅 0.6 mg/day / 60 ppm），严禁用于放大生产。',
  },
  {
    code: 'Dioxane',
    label: '1,4-Dioxane (1,4-二氧六环)',
    smiles: ['C1COCCO1'],
    aliases: /^(?:1,4-?dioxane|dioxane|二氧六环)$/i,
    ichClass: 'Class 2',
    pdeMgPerDay: 3.8,
    chem21: 'restricted',
    boilingPointC: 101,
    replacementHint: '偶联/脱 Boc 建议改用 CPME、2-MeTHF、i-PrOAc 或正丁醇',
    scaleNote: 'ICH Q3C Class 2（PDE 3.8 mg/day，380 ppm），IARC 2B 类潜在致癌物且易累积过氧化物。',
  },
  {
    code: 'Hexane',
    label: 'n-Hexane (正己烷)',
    smiles: ['CCCCCC'],
    aliases: /^(?:n-?hexane|hexane|正己烷|己烷)$/i,
    ichClass: 'Class 2',
    pdeMgPerDay: 2.9,
    chem21: 'restricted',
    boilingPointC: 69,
    replacementHint: '一键等比例替换为正庚烷 (n-Heptane, ICH Class 3)',
    scaleNote: 'ICH Q3C Class 2 周围神经毒性溶剂（PDE 2.9 mg/day，290 ppm），工业上统一用正庚烷替代。',
  },
  {
    code: 'Chlorobenzene',
    label: 'PhCl (氯苯)',
    smiles: ['Clc1ccccc1'],
    aliases: /^(?:chlorobenzene|phcl|氯苯)$/i,
    ichClass: 'Class 2',
    pdeMgPerDay: 3.6,
    chem21: 'restricted',
    boilingPointC: 132,
    replacementHint: '建议评估甲苯或苯甲醚 (Anisole, Class 3) 替代',
    scaleNote: 'ICH Q3C Class 2 卤代芳烃（PDE 3.6 mg/day，360 ppm）。',
  },
  {
    code: 'Benzene',
    label: 'Benzene (纯苯)',
    smiles: ['c1ccccc1'],
    aliases: /^(?:benzene|纯苯|苯溶剂)$/i,
    ichClass: 'Class 1',
    pdeMgPerDay: 0.02,
    chem21: 'banned',
    boilingPointC: 80,
    replacementHint: '严禁作为溶剂使用！立即替换为甲苯 (Toluene) 或苯甲醚 (Anisole)',
    scaleNote: 'ICH Q3C Class 1 严禁溶剂（IARC 1 类人类致癌物，限度 2 ppm），药用工艺一票否决。',
  },
  {
    code: 'CCl4',
    label: 'CCl₄ (四氯化碳)',
    smiles: ['ClC(Cl)(Cl)Cl'],
    aliases: /^(?:ccl4|carbon\s*tetrachloride|四氯化碳)$/i,
    ichClass: 'Class 1',
    pdeMgPerDay: 0.04,
    chem21: 'banned',
    boilingPointC: 77,
    replacementHint: '严禁使用！替换为非卤代溶剂或三氟甲苯',
    scaleNote: 'ICH Q3C Class 1 禁用肝毒性与臭氧层破坏溶剂（限度 4 ppm），药用工艺一票否决。',
  },
  {
    code: 'DCE',
    label: '1,2-DCE (1,2-二氯乙烷)',
    smiles: ['ClCCCl'],
    aliases: /^(?:1,2-?dce|dce|dichloroethane|二氯乙烷)$/i,
    ichClass: 'Class 1',
    pdeMgPerDay: 0.05,
    chem21: 'banned',
    boilingPointC: 84,
    replacementHint: '严禁使用！替换为甲苯、2-MeTHF 或碳酸二甲酯',
    scaleNote: 'ICH Q3C Class 1 禁用致癌卤代溶剂（限度 5 ppm），药用工艺一票否决。',
  },
];

const METAL_PROFILES: (CatalystMetalProfile & { regex: RegExp })[] = [
  {
    symbol: 'Pd',
    label: 'Pd (钯催化体系)',
    regex: /(?:\[Pd|(?:^|[\s,+/;，；(])(?:Pd|钯)(?:[\s,+/;，；()0-9/C]|$))/i,
    ichQ3DClass: 'Class 2B',
    oralPdeUgPerDay: 100,
    tier: 'precious-pgm',
    scaleNote: 'ICH Q3D Class 2B 贵金属（口服 PDE 100 µg/day，注射 10 µg/day）；公斤/吨级需核算催化剂当量（目标 <0.1–0.5 mol%）、硅胶巯基除钯树脂成本及套用工艺。',
  },
  {
    symbol: 'Pt',
    label: 'Pt (铂催化体系)',
    regex: /(?:\[Pt|(?:^|[\s,+/;，；(])(?:Pt|PtO2|铂)(?:[\s,+/;，；()0-9/C]|$))/i,
    ichQ3DClass: 'Class 2B',
    oralPdeUgPerDay: 100,
    tier: 'precious-pgm',
    scaleNote: 'ICH Q3D Class 2B 贵金属（口服 PDE 100 µg/day）；需建立过滤除铂与 ICP-MS 元素杂质放行检测。',
  },
  {
    symbol: 'Rh',
    label: 'Rh (铑催化体系)',
    regex: /(?:\[Rh|(?:^|[\s,+/;，；(])(?:Rh|铑)(?:[\s,+/;，；()0-9/C]|$))/i,
    ichQ3DClass: 'Class 2B',
    oralPdeUgPerDay: 100,
    tier: 'precious-pgm',
    scaleNote: 'ICH Q3D Class 2B 高价贵金属（口服 PDE 100 µg/day），大宗放大经济性与供应链风险极高。',
  },
  {
    symbol: 'Ir',
    label: 'Ir (铱催化体系)',
    regex: /(?:\[Ir|(?:^|[\s,+/;，；(])(?:Ir|铱)(?:[\s,+/;，；()0-9/C]|$))/i,
    ichQ3DClass: 'Class 2B',
    oralPdeUgPerDay: 100,
    tier: 'precious-pgm',
    scaleNote: 'ICH Q3D Class 2B 贵金属（口服 PDE 100 µg/day），建议评估低载量 TON 或贱金属催化替代。',
  },
  {
    symbol: 'Ru',
    label: 'Ru (钌催化体系)',
    regex: /(?:\[Ru|(?:^|[\s,+/;，；(])(?:Ru|钌)(?:[\s,+/;，；()0-9/C]|$))/i,
    ichQ3DClass: 'Class 2B',
    oralPdeUgPerDay: 100,
    tier: 'precious-pgm',
    scaleNote: 'ICH Q3D Class 2B 贵金属（口服 PDE 100 µg/day），需关注重金属络合残留。',
  },
  {
    symbol: 'Ni',
    label: 'Ni (镍催化体系)',
    regex: /(?:\[Ni|(?:^|[\s,+/;，；(])(?:Ni|NiCl2|Raney\s*Ni|雷尼镍|镍)(?:[\s,+/;，；()0-9]|$))/i,
    ichQ3DClass: 'Class 2A',
    oralPdeUgPerDay: 200,
    tier: 'heavy-regulated',
    scaleNote: 'ICH Q3D Class 2A 元素杂质（口服 PDE 200 µg/day，注射 20 µg/day）；若使用雷尼镍须严防干态暴露空气自燃。',
  },
  {
    symbol: 'Cu',
    label: 'Cu (铜催化体系)',
    regex: /(?:\[Cu|(?:^|[\s,+/;，；(])(?:CuI|CuBr|CuCl|CuSO4|Cu\(OAc\)2|铜催化)(?:[\s,+/;，；()0-9]|$))/i,
    ichQ3DClass: 'Class 3',
    oralPdeUgPerDay: 3000,
    tier: 'base-metal',
    scaleNote: 'ICH Q3D Class 3 贱金属（口服 PDE 3000 µg/day），后处理通常需氨水/EDTA 络合洗涤避免 API 染色。',
  },
];

const REAGENT_NAME_BY_SMILES: Record<string, string> = {
  'CCN(CC)CC': 'Et₃N (三乙胺)',
  'CCN(C(C)C)C(C)C': 'DIPEA',
  'CN(C)c1ccncc1': 'DMAP',
  'c1ccncc1': '吡啶 (Pyridine)',
  'CN(C)CCN(C)C': 'TMEDA',
  '[Li]CCCC': 'n-BuLi (正丁基锂)',
  'CC(C)(C)[Li]': 't-BuLi (叔丁基锂)',
  'C[Li]': 'MeLi (甲基锂)',
  '[Na+].[OH-]': 'NaOH',
  '[K+].[OH-]': 'KOH',
  '[Li+].[OH-]': 'LiOH',
  'O=C([O-])[O-].[K+].[K+]': 'K₂CO₃',
  'O=C([O-])[O-].[Na+].[Na+]': 'Na₂CO₃',
  'O=C([O-])[O-].[Cs+].[Cs+]': 'Cs₂CO₃',
  'O=C([O-])O.[Na+]': 'NaHCO₃',
  '[Na+].[BH4-]': 'NaBH₄ (硼氢化钠)',
  '[Li+].[AlH4-]': 'LiAlH₄ (氢化铝锂)',
  '[Na+].[H-]': 'NaH (氢化钠)',
  '[Al+3].[Cl-].[Cl-].[Cl-]': 'AlCl₃ (三氯化铝)',
  'Cl': 'HCl',
  'Br': 'HBr',
  'O=S(=O)(O)O': 'H₂SO₄',
  'O=C(O)C(F)(F)F': 'TFA (三氟乙酸)',
  'ClS(Cl)=O': 'SOCl₂ (氯化亚砜)',
  'O=C(Cl)C(=O)Cl': '(COCl)₂ (草酰氯)',
  'O=P(Cl)(Cl)Cl': 'POCl₃ (三氯氧磷)',
  '[Zn]': 'Zn (锌粉)',
  '[Fe]': 'Fe (铁粉)',
  '[Pd]': 'Pd (钯催化剂)',
  '[Pt]': 'Pt (铂催化剂)',
  '[Rh]': 'Rh (铑催化剂)',
  '[Ni]': 'Ni (镍催化剂)',
  '[H][H]': 'H₂ (氢气)',
  '[Cl-].[NH4+]': 'NH₄Cl',
  '[Na+].[Cl-]': 'NaCl',
};

const REAGENT_HAZARDS: (ReagentHazardProfile & { match: (raw: string) => boolean })[] = [
  {
    code: 'organolithium',
    label: '有机锂自燃超低温试剂（n-BuLi / t-BuLi / MeLi）',
    minScale: 'g',
    kgSeverity: 'error',
    tonSeverity: 'error',
    standard: 'PSM 自燃金属有机试剂与深冷反应控制',
    detail: '烷基锂遇湿气/空气自燃，放大通常伴随 -60 ~ -78 ℃ 深冷控温与丁烷气相放空要求，建议评估格氏试剂或温和碱替代。',
    match: (s) => /\[Li\]C|BuLi|n-BuLi|t-BuLi|MeLi|丁基锂|甲基锂|\bLDA\b/i.test(s),
  },
  {
    code: 'lah-hydride',
    label: '氢化铝锂（LiAlH₄）高自燃放氢还原剂',
    minScale: 'g',
    kgSeverity: 'error',
    tonSeverity: 'error',
    standard: 'PSM 活性金属氢化物放大禁限准则',
    detail: 'LiAlH₄ 粉尘与醚溶液极易起火，淬灭剧烈放氢并生成难过滤铝胶；公斤/吨级应替换为 Red-Al（双(2-甲氧基乙氧基)氢化铝钠）或 NaBH₄/BF₃ 体系。',
    match: (s) => /\[AlH4-\]|LiAlH4|\bLAH\b|氢化铝锂/i.test(s),
  },
  {
    code: 'alcl3-stoich',
    label: '无水三氯化铝（AlCl₃）强放热淬灭与高盐铝泥危废',
    minScale: 'kg',
    kgSeverity: 'warn',
    tonSeverity: 'error',
    standard: 'CHEM21 E-Factor 含铝酸泥危废控制',
    detail: '化学计量 AlCl₃ 水解淬灭产生局部剧烈温升、氯化氢酸雾及大量氢氧化铝凝胶废渣，放大需设计反加淬灭釜与酸雾洗涤塔。',
    match: (s) => /\[Al\+3\]|AlCl3|三氯化铝/i.test(s),
  },
  {
    code: 'chlorinating-acid-gas',
    label: '发烟酰氯化试剂（SOCl₂ / 草酰氯 / POCl₃ / 光气）',
    minScale: 'kg',
    kgSeverity: 'warn',
    tonSeverity: 'error',
    standard: 'EHS 酸性腐蚀毒气（SO₂ / HCl / CO）尾气联锁',
    detail: '反应等摩尔释放 HCl / SO₂ / CO 腐蚀性毒气，放大必须配置二级碱液降膜吸收塔、防倒吸缓冲罐及精确滴加控气速率。',
    match: (s) => /ClS\(Cl\)=O|SOCl2|氯化亚砜|草酰氯|O=C\(Cl\)C\(=O\)Cl|POCl3|O=P\(Cl\)\(Cl\)Cl|光气|phosgene|三光气/i.test(s),
  },
  {
    code: 'grignard',
    label: '格氏试剂（RMgX）引发延迟放热失控风险',
    minScale: 'kg',
    kgSeverity: 'warn',
    tonSeverity: 'warn',
    standard: 'PSM 格氏引发监测（严防未引发过量投料累积）',
    detail: '格氏制备与加成在放大中最忌未确认引发即连续加料，必须通过在线温升 ΔT 确认引发点并严格控水 (<200 ppm)。',
    match: (s) => /\[Mg\][ClBrI]|MgBr|MgCl|Grignard|格氏/i.test(s),
  },
  {
    code: 'toxic-energetic',
    label: '高毒/高危管制试剂（叠氮 / 氰化物 / 四氧化锇 / 六价铬 / 有机锡 / 重氮）',
    minScale: 'g',
    kgSeverity: 'error',
    tonSeverity: 'error',
    standard: 'EHS 剧毒与爆炸性化学品一票否决清单',
    detail: '涉及剧毒、致突变或爆炸敏感试剂，工艺放大阶段必须寻找绿色催化氧化/还原或连续流在线生成替代方案。',
    match: (s) =>
      /OsO4|四氧化锇|NaN3|\[N-\]=\[N\+\]=\[N-\]|叠氮|Bu3SnH|\[Sn\]|三丁基锡|CrO3|重铬酸|氢氟酸|\bHF\b|氰化|KCN|NaCN|重氮|diazomethane|TMSCHN2/i.test(
        s,
      ),
  },
];

const SOLVENT_BY_SMILES = new Map<string, SolventDictEntry>();
for (const entry of SOLVENT_DICTIONARY) {
  for (const smi of entry.smiles) {
    SOLVENT_BY_SMILES.set(smi, entry);
  }
}

/**
 * Resolve a single solvent token (either a USPTO canonical SMILES like `ClCCl` or a
 * human-typed name like `DCM` / `二氯甲烷`) into its regulatory SolventProfile.
 */
export function lookupSolventProfile(token: string): SolventProfile | null {
  const trimmed = token.trim();
  if (!trimmed) return null;
  const bySmiles = SOLVENT_BY_SMILES.get(trimmed);
  if (bySmiles) return bySmiles;
  for (const entry of SOLVENT_DICTIONARY) {
    if (entry.aliases.test(trimmed) || entry.code.toLowerCase() === trimmed.toLowerCase()) {
      return entry;
    }
  }
  return null;
}

/**
 * Split multi-component condition strings (e.g. `"C1CCOC1 + O"` or `"DCM / MeOH"`)
 * and return all matched regulatory SolventProfiles.
 */
export function analyzeSolvents(raw: string): SolventProfile[] {
  if (!raw.trim()) return [];
  const tokens = raw
    .split(/\s*(?:\+|\/|,|;|，|；|\s+\+\s+)\s*/)
    .map((x) => x.trim())
    .filter(Boolean);
  const found: SolventProfile[] = [];
  const seen = new Set<string>();
  for (const tok of tokens) {
    const prof = lookupSolventProfile(tok);
    if (prof && !seen.has(prof.code)) {
      seen.add(prof.code);
      found.push(prof);
    }
  }
  return found;
}

export function analyzeCatalystMetals(raw: string): CatalystMetalProfile[] {
  if (!raw.trim()) return [];
  const found: CatalystMetalProfile[] = [];
  for (const prof of METAL_PROFILES) {
    if (prof.regex.test(raw)) {
      found.push(prof);
    }
  }
  return found;
}

export function analyzeReagentHazards(raw: string): ReagentHazardProfile[] {
  if (!raw.trim()) return [];
  return REAGENT_HAZARDS.filter((h) => h.match(raw));
}

/**
 * Detect runaway-incompatible reagent + solvent pairs (e.g. NaH + DMF/DMSO/DMAc).
 */
export function detectIncompatibleThermalPair(
  solventRaw: string,
  reagentRaw: string,
): { title: string; detail: string; standard: string } | null {
  const hasNaH = /\[Na\+\]\.\[H-\]|\bNaH\b|氢化钠/i.test(reagentRaw);
  if (!hasNaH) return null;
  if (/CN\(C\)C=O|\bDMF\b|二甲基甲酰胺|CS\(C\)=O|\bDMSO\b|二甲基亚砜|\bDMAc\b/i.test(solventRaw)) {
    return {
      title: '严禁配伍红线：氢化钠（NaH）+ DMF / DMSO 存在爆炸性自加速热失控风险',
      detail:
        '文献与工业事故多次证实 NaH 在 DMF（onset ~40–50 ℃）或 DMSO（onset ~45–70 ℃）中可发生剧烈放热失控分解爆炸，放大必须改用 THF / 2-MeTHF 或更换叔丁醇钾等安全碱！',
      standard: 'OPR&D 工业事故红线 · 严禁配伍体系',
    };
  }
  return null;
}

/**
 * Convert a raw USPTO condition string (such as `"ClCCl"`, `"CN(C)CCN(C)C + [Li]CCCC"`,
 * or `"[Pd]"`) into a clean, chemist-readable label while avoiding cryptic raw SMILES.
 */
export function humanizePatentConditionToken(token: string): string {
  const t = token.trim();
  if (!t) return '';
  const solv = SOLVENT_BY_SMILES.get(t);
  if (solv) return solv.code === 'H2O' ? 'H₂O' : solv.code;
  if (REAGENT_NAME_BY_SMILES[t]) return REAGENT_NAME_BY_SMILES[t];

  // Detect generic metal complexes in SMILES (e.g. Cl[Pd](Cl)(P...) -> Pd 络合催化剂)
  for (const m of METAL_PROFILES) {
    if (t.includes(`[${m.symbol}`)) return `${m.symbol} 催化剂`;
  }
  if (/\[Mg\][ClBrI]/.test(t)) return '格氏试剂 (RMgX)';

  // Fallback to molecular formula if token looks like raw SMILES
  const formula = molecularFormula(t);
  if (formula && /[=()[\]#@1-9]/.test(t)) {
    return `${formula}`;
  }
  return t;
}

export function humanizePatentCondition(raw: string): string {
  if (!raw.trim()) return '';
  const parts = raw
    .split(/\s+\+\s+/)
    .map((p) => humanizePatentConditionToken(p))
    .filter(Boolean);
  return [...new Set(parts)].join(' + ');
}

/**
 * Convert a USPTO condition string into a short canonical value suitable for 1-click adoption
 * into `ReactionCondition` fields (e.g., `"ClCCl"` -> `"DCM"`, `"CCO"` -> `"EtOH"`).
 */
export function normalizePatentConditionForAdoption(
  role: 'solvent' | 'catalyst' | 'reagent',
  raw: string,
): string {
  if (!raw.trim()) return '';
  const parts = raw
    .split(/\s+\+\s+/)
    .map((tok) => {
      const t = tok.trim();
      if (role === 'solvent') {
        const s = SOLVENT_BY_SMILES.get(t);
        if (s) return s.code;
      }
      if (REAGENT_NAME_BY_SMILES[t]) {
        return REAGENT_NAME_BY_SMILES[t].replace(/\s*\([^)]*\)$/, '');
      }
      return humanizePatentConditionToken(t);
    })
    .filter(Boolean);
  return [...new Set(parts)].join(' + ');
}
