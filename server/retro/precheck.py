"""Millisecond RDKit + SMARTS chemistry pre-check daemon for Route Workbench (F3.2)."""
from __future__ import annotations

import json
import re
import sys
import time
from collections import Counter
from pathlib import Path

from rdkit import Chem, RDLogger

RDLogger.DisableLog("rdApp.*")

HAZARD_SMARTS = [
    ("azide", "叠氮高能基团", "[$([N-]=[N+]=[N]),$([NX2]=[N+]=[N-])]", "warn", "叠氮化物具热失控与冲击敏感风险，建议核查 C/N 比与工艺热安全。"),
    ("diazo", "重氮高能基团", "[#6]=[N+]=[N-]", "warn", "重氮化合物易分解放氮，放大阶段需评估连续流在线生成或替代路线。"),
    ("peroxide", "过氧键高危结构", "[OX2][OX2]", "warn", "过氧化物存在剧烈放热分解风险，需严格控制温度与金属杂质。"),
    ("hydrazine", "肼类致敏/高能结构", "[NX3;H2,H1][NX3;H2,H1]", "info", "肼类具遗传毒性警示及放热风险，后处理需关注残留清除。"),
    ("acyl-halide", "酰卤高活性基团", "[CX3](=O)[Cl,Br]", "info", "酰卤对水敏感并释放酸性气体，需控制无水操作与尾气吸收。"),
    ("isocyanate", "异氰酸酯高危基团", "[NX2]=[CX2]=[OX1]", "warn", "异氰酸酯具强呼吸道致敏性与遇水放热风险，放大需密闭投料。"),
]

PG_SMARTS = {
    "Boc": "CC(C)(C)OC(=O)[N,O]",
    "Cbz": "c1ccccc1COC(=O)[N,O]",
    "Silyl": "[Si](C)(C)[O,N]",
    "Bn": "[cH]1[cH][cH][cH][cH]c1[CH2][$([OX2][#6]),$([NX3][#6])]",
    "THP": "C1CCCC(O1)O",
    "MOM": "COCOC",
}

FG_SMARTS = {
    "nitro": "[$([NX3](=O)=O),$([NX3+](=O)[O-])]",
    "free_oh": "[OX2H1][#6;!$(C=O)]",
    "free_cooh": "[CX3](=O)[OX2H1,O-]",
    "free_nh": "[NX3;H2,H1;!$(NC=O);!$(NS(=O)=O)]",
    "aldehyde": "[CX3H1](=O)[#6]",
    "aryl_ketone": "c[CX3](=O)[#6;!$([OX2])]",
    "anhydride": "[CX3](=O)[OX2][CX3](=O)",
    "acyl_halide": "[CX3](=O)[F,Cl,Br,I]",
}

COMPILED_HAZARDS = [
    (code, label, Chem.MolFromSmarts(smarts), sev, detail)
    for code, label, smarts, sev, detail in HAZARD_SMARTS
]
COMPILED_PG = {name: Chem.MolFromSmarts(smarts) for name, smarts in PG_SMARTS.items()}
COMPILED_FG = {name: Chem.MolFromSmarts(smarts) for name, smarts in FG_SMARTS.items()}

STOCK_PATH = Path(__file__).resolve().parent.parent / "models" / "retro" / "stock.smi"


def load_reference_stock() -> set[str]:
    if not STOCK_PATH.is_file():
        return set()
    try:
        return {line.strip() for line in STOCK_PATH.read_text(encoding="utf-8").splitlines() if line.strip()}
    except OSError:
        return set()


REFERENCE_STOCK: set[str] = load_reference_stock()

STRONG_BASE_RE = re.compile(r"\b(?:MgBr|MgCl|Grignard|BuLi|n-BuLi|t-BuLi|MeLi|LDA|LiAlH4|LAH|NaH|KH)\b|格氏|丁基锂", re.I)
STRONG_ACID_RE = re.compile(r"\b(?:HCl|H2SO4|TFA|TsOH|MsOH|HBr)\b|三氟乙酸|浓硫酸|盐酸", re.I)
ACYL_ALKYL_RE = re.compile(r"酰化|酯化|烷基化|acylation|esterification|alkylation|amide|酰胺", re.I)
TRACKED_HETERO = ("N", "S", "P", "F", "Cl", "Br", "I", "B", "Si")


def parse_mol(smiles: str):
    if not isinstance(smiles, str) or not smiles.strip() or len(smiles) > 4096:
        return None
    params = Chem.SmilesParserParams()
    params.parseName = False
    mol = Chem.MolFromSmiles(smiles.strip(), params)
    if mol is None or mol.GetNumAtoms() == 0 or mol.GetNumAtoms() > 256:
        return None
    for atom in mol.GetAtoms():
        atom.SetAtomMapNum(0)
    return mol


def canon(mol) -> str:
    return Chem.MolToSmiles(mol, canonical=True, isomericSmiles=True)


def atom_counts(mol) -> Counter:
    counts: Counter = Counter()
    for atom in mol.GetAtoms():
        counts[atom.GetSymbol()] += 1
    return counts


def pg_counts(mol) -> dict[str, int]:
    return {name: len(mol.GetSubstructMatches(pat)) for name, pat in COMPILED_PG.items() if pat is not None}


def fg_counts(mol) -> dict[str, int]:
    return {name: len(mol.GetSubstructMatches(pat)) for name, pat in COMPILED_FG.items() if pat is not None}


def aromatic_atom_count(mol) -> int:
    return sum(1 for a in mol.GetAtoms() if a.GetIsAromatic())


def total_hydrogen_count(mol) -> int:
    return sum(a.GetTotalNumHs(includeNeighbors=True) for a in mol.GetAtoms())


def analyze_mechanism_risks(rid: str, rname: str, in_mols: list, out_mol) -> list[dict]:
    """Identify intrinsic process-engineering & scale-up risks directly from Reactants >> Product structures."""
    risks: list[dict] = []
    in_canons = {canon(m) for m in in_mols}
    in_fg: Counter = Counter()
    for m in in_mols:
        in_fg.update(fg_counts(m))
    out_fg = Counter(fg_counts(out_mol))

    in_atoms: Counter = Counter()
    for m in in_mols:
        in_atoms.update(atom_counts(m))
    out_atoms = atom_counts(out_mol)

    # 1. Pressurized toxic carbon monoxide gas (Carbonylation)
    if "[C-]#[O+]" in in_canons:
        risks.append({
            "id": f"mech:co-gas:{rid}",
            "reactionId": rid,
            "rule": "toxic-gas-co",
            "minScale": "g",
            "gSeverity": "warn",
            "kgSeverity": "error",
            "tonSeverity": "error",
            "standard": "EHS 高压剧毒气体工程 · 羰基化安全规范",
            "title": f"「{rname}」涉及高压剧毒一氧化碳气体（CO）",
            "detail": "底物含一氧化碳（CO，剧毒且爆炸极限 12.5%–74%），公斤/吨级需 3–5 MPa 高压羰基化反应釜、CO 在线监测联锁与尾气破坏装置，通常伴随 Pd/Rh 催化除重金属要求。",
        })

    # 2. Pressurized CO2 carboxylation (e.g. Kolbe-Schmitt)
    if "O=C=O" in in_canons and out_fg["free_cooh"] > in_fg["free_cooh"]:
        risks.append({
            "id": f"mech:co2-press:{rid}",
            "reactionId": rid,
            "rule": "pressurized-gas-co2",
            "minScale": "kg",
            "gSeverity": "info",
            "kgSeverity": "warn",
            "tonSeverity": "error",
            "standard": "气液/气固加压传质工程规范",
            "title": f"「{rname}」为二氧化碳羧化转化（加压气液/气固传质）",
            "detail": "芳环或碳负离子 CO₂ 羧化（如 Kolbe-Schmitt 反应）在中试/生产级通常需严格无水条件与 4–7 MPa 高压釜（125–180 ℃），常压鼓泡传质效率难以支撑吨级放大。",
        })

    # 3. Electrophilic Nitration (Runaway Exotherm Class 4-5)
    if out_fg["nitro"] > in_fg["nitro"]:
        has_activated_phenol = any(
            m.HasSubstructMatch(COMPILED_FG["free_oh"]) and aromatic_atom_count(m) >= 6
            for m in in_mols
        )
        regio_note = "；且活化酚环硝化易产生大量邻/对位异构体，放大分离收率折损显著" if has_activated_phenol else ""
        risks.append({
            "id": f"mech:nitration:{rid}",
            "reactionId": rid,
            "rule": "exotherm-nitration",
            "minScale": "g",
            "gSeverity": "warn",
            "kgSeverity": "error",
            "tonSeverity": "error",
            "standard": "Stoessel 热失控分级 · 强放热硝化反应 (ΔH ≈ -135 kJ/mol)",
            "title": f"「{rname}」属强放热硝化反应（热失控高危机理）",
            "detail": f"硝化反应绝热温升大且硝基中间体高温分解风险高，公斤/吨级釜式放大存在冲料与热失控硬瓶颈，必须完成 RC1/DSC/ARC 量热或改用微通道连续流硝化{regio_note}。",
        })

    # 4. Nitro Reduction / Hydrogenation (High exotherm + hydroxylamine accumulation)
    if in_fg["nitro"] > out_fg["nitro"] and out_fg["free_nh"] > in_fg["free_nh"]:
        risks.append({
            "id": f"mech:nitro-red:{rid}",
            "reactionId": rid,
            "rule": "exotherm-hydrogenation",
            "minScale": "kg",
            "gSeverity": "info",
            "kgSeverity": "warn",
            "tonSeverity": "warn",
            "standard": "催化加氢安全规范 (ΔH ≈ -490 kJ/mol)",
            "title": f"「{rname}」为硝基还原转化（强放热与羟胺中间体累积风险）",
            "detail": "芳香硝基还原摩尔放热量极高（约 -490 kJ/mol），放大需严控氢气压力与换热速率，防止热不稳定的羟胺中间体（Ar-NHOH）富集引发热失控，并注意催化剂（如 Pd/C、Raney Ni）自燃防护。",
        })

    # 5. Friedel-Crafts Aromatic Acylation (Stoichiometric AlCl3 waste E-factor)
    in_arom = sum(aromatic_atom_count(m) for m in in_mols)
    if (
        in_arom >= 6
        and out_fg["aryl_ketone"] > in_fg["aryl_ketone"]
        and (in_fg["anhydride"] > out_fg["anhydride"] or in_fg["acyl_halide"] > out_fg["acyl_halide"])
    ):
        risks.append({
            "id": f"mech:friedel-crafts:{rid}",
            "reactionId": rid,
            "rule": "high-efactor-acylation",
            "minScale": "kg",
            "gSeverity": "info",
            "kgSeverity": "warn",
            "tonSeverity": "error",
            "standard": "CHEM21 绿色工艺 · E-Factor 铝盐危废控制",
            "title": f"「{rname}」属芳环傅克酰化机理（高路易斯酸固废与淬灭放热）",
            "detail": "传统傅克酰化需超化学计量 AlCl₃（≥1.2–2.2 eq），冰水淬灭剧烈放热放 HCl 酸雾并产生大量含铝高盐危废（E-factor 极高），吨级生产建议评估 HF/固体超强酸或无溶剂催化工艺。",
        })

    # 6. High-temperature catalytic dehydrogenation aromatization / thermal decarboxylation
    out_arom = aromatic_atom_count(out_mol)
    in_h_total = sum(total_hydrogen_count(m) for m in in_mols)
    out_h_total = total_hydrogen_count(out_mol)
    if in_arom == 0 and out_arom >= 6 and in_h_total - out_h_total >= 2:
        risks.append({
            "id": f"mech:dehydro-arom:{rid}",
            "reactionId": rid,
            "rule": "extreme-temp-dehydrogenation",
            "minScale": "g",
            "gSeverity": "warn",
            "kgSeverity": "error",
            "tonSeverity": "error",
            "standard": "设备温区限制 · 高温催化重整脱氢 (>400 ℃)",
            "title": f"「{rname}」为脂环脱氢芳构化（超出常规医药反应釜温区）",
            "detail": "饱和/环烯烃催化脱氢芳构化属强吸热气相/固定床石化重整工艺（通常 >400 ℃ 并伴随大量 H₂ 释放），常规医药精细化工搪瓷/不锈钢釜（上限 ~180–250 ℃）无法直接实施。",
        })
    elif in_fg["free_cooh"] > out_fg["free_cooh"] and in_atoms["C"] > out_atoms["C"] and out_arom >= 6:
        risks.append({
            "id": f"mech:decarboxyl:{rid}",
            "reactionId": rid,
            "rule": "high-temp-decarboxylation",
            "minScale": "kg",
            "gSeverity": "info",
            "kgSeverity": "warn",
            "tonSeverity": "error",
            "standard": "高温脱羧放气与起泡冲料控制",
            "title": f"「{rname}」为芳香酸脱羧转化（高温条件与大量 CO₂ 放气）",
            "detail": "未活化芳香羧酸脱羧通常需 >180–220 ℃ 高沸点溶剂（如喹啉/NMP）及铜/银催化，放大阶段单位时间大量释放 CO₂ 气体易导致反应液剧烈发泡冲料。",
        })

    return risks


def run_precheck(payload: dict) -> dict:
    t0 = time.perf_counter()
    molecules = payload.get("molecules") or []
    reactions = payload.get("reactions") or []
    blacklist_raw = payload.get("blacklist") or []

    issues: list[dict] = []
    pg_reaction_ids: list[str] = []
    stock_molecule_ids: list[str] = []
    mechanism_risks: list[dict] = []
    parsed: dict[str, object] = {}
    mol_meta: dict[str, dict] = {}

    blacklist_keys: set[str] = set()
    for item in blacklist_raw:
        if isinstance(item, str):
            m = parse_mol(item)
            if m is not None:
                blacklist_keys.add(canon(m))

    for entry in molecules:
        mid = str(entry.get("id", ""))
        name = str(entry.get("name", mid))
        smiles = str(entry.get("smiles", ""))
        mol_meta[mid] = {"name": name, "smiles": smiles}
        mol = parse_mol(smiles)
        if mol is None:
            issues.append({
                "id": f"smiles:{mid}",
                "severity": "error",
                "category": "invalid-smiles",
                "nodeId": mid,
                "title": f"RDKit 结构解析失败：{name}",
                "detail": f"SMILES「{smiles}」不符合价态或语法规范，请检查键级与环闭合。",
            })
            continue

        parsed[mid] = mol
        key = canon(mol)
        if REFERENCE_STOCK and key in REFERENCE_STOCK:
            stock_molecule_ids.append(mid)
        if key in blacklist_keys:
            issues.append({
                "id": f"blacklist:{mid}",
                "severity": "error",
                "category": "blacklist",
                "nodeId": mid,
                "title": f"命中全局黑名单：{name}",
                "detail": f"结构 {key} 已列入全局排除清单，建议替换前体或剪枝改道。",
            })

        # Hazard SMARTS screening
        for code, label, pat, sev, detail in COMPILED_HAZARDS:
            if pat is not None and mol.HasSubstructMatch(pat):
                issues.append({
                    "id": f"haz:{code}:{mid}",
                    "severity": sev,
                    "category": "hazard",
                    "nodeId": mid,
                    "title": f"「{name}」含{label}",
                    "detail": detail,
                })

        nitro_pat = COMPILED_FG["nitro"]
        if nitro_pat is not None and len(mol.GetSubstructMatches(nitro_pat)) >= 2:
            issues.append({
                "id": f"haz:polynitro:{mid}",
                "severity": "warn",
                "category": "hazard",
                "nodeId": mid,
                "title": f"「{name}」含多硝基结构",
                "detail": "多硝基化合物存在较高放热分解风险，放大前需进行 DSC/ARC 热稳定测试。",
            })

    # Per-reaction checks
    for rxn in reactions:
        rid = str(rxn.get("id", ""))
        rname = str(rxn.get("name", rid))
        status = str(rxn.get("status", "valid"))
        if status == "manual":
            continue

        in_ids = rxn.get("inputIds") or []
        out_id = str(rxn.get("outputId", ""))
        out_mol = parsed.get(out_id)
        in_mols = [parsed[iid] for iid in in_ids if iid in parsed]
        if out_mol is None or not in_mols or len(in_mols) != len(in_ids):
            continue

        # 1. Atom-balance / heavy heteroatom check
        in_atoms: Counter = Counter()
        for m in in_mols:
            in_atoms.update(atom_counts(m))
        out_atoms = atom_counts(out_mol)

        missing_hetero = [
            f"{el}(+{out_atoms[el] - in_atoms[el]})"
            for el in TRACKED_HETERO
            if out_atoms[el] > in_atoms[el]
        ]
        if missing_hetero:
            issues.append({
                "id": f"atom-hetero:{rid}",
                "severity": "warn",
                "category": "atom-balance",
                "reactionId": rid,
                "title": f"「{rname}」杂原子来源未出现在底物中",
                "detail": f"产物相对输入底物新增 {', '.join(missing_hetero)}，请确认由反应试剂提供或补齐共反应物。",
            })

        carbon_gain = out_atoms["C"] - in_atoms["C"]
        if carbon_gain >= 4:
            issues.append({
                "id": f"atom-carbon:{rid}",
                "severity": "warn",
                "category": "atom-balance",
                "reactionId": rid,
                "title": f"「{rname}」产物碳原子数净增 +{carbon_gain}",
                "detail": "碳骨架增幅较大，请确认是否遗漏含碳偶联底物或保护基试剂。",
            })

        # 2. Protecting group detection via SMARTS delta
        in_pg = Counter()
        for m in in_mols:
            in_pg.update(pg_counts(m))
        out_pg = Counter(pg_counts(out_mol))
        if any(in_pg[k] != out_pg[k] for k in COMPILED_PG):
            pg_reaction_ids.append(rid)

        # 3. Intrinsic reaction transformation scale-up risks (structure-driven)
        mechanism_risks.extend(analyze_mechanism_risks(rid, rname, in_mols, out_mol))

        # 4. Functional group incompatibility / competing sites
        cond = rxn.get("conditions") or {}
        cond_text = " ".join(
            str(cond.get(k, "") or "")
            for k in ("catalyst", "ligand", "solvent", "reagents", "notes")
        ) + " " + rname

        has_protic = any(
            m.HasSubstructMatch(COMPILED_FG["free_oh"])
            or m.HasSubstructMatch(COMPILED_FG["free_cooh"])
            or m.HasSubstructMatch(COMPILED_FG["free_nh"])
            for m in in_mols
        )
        if has_protic and STRONG_BASE_RE.search(cond_text):
            issues.append({
                "id": f"fg-protic:{rid}",
                "severity": "error",
                "category": "fg-conflict",
                "reactionId": rid,
                "title": f"「{rname}」存在强碱/有机金属与活泼氢冲突",
                "detail": "输入底物含游离 -OH / -COOH / -NH 官能团，在强碱或格氏/有机锂条件下易淬灭，建议先保护或更换温和体系。",
            })

        has_acid_labile_out = (
            out_pg.get("Boc", 0) > 0 or out_pg.get("THP", 0) > 0 or out_pg.get("Silyl", 0) > 0
        )
        if has_acid_labile_out and STRONG_ACID_RE.search(cond_text):
            issues.append({
                "id": f"fg-acid-pg:{rid}",
                "severity": "warn",
                "category": "fg-conflict",
                "reactionId": rid,
                "title": f"「{rname}」强酸条件可能破坏酸敏保护基",
                "detail": "产物保留 Boc / THP / 硅醚等酸敏基团，强酸条件下存在提前脱保护风险。",
            })

        if ACYL_ALKYL_RE.search(cond_text):
            for m in in_mols:
                n_oh = len(m.GetSubstructMatches(COMPILED_FG["free_oh"]))
                n_nh = len(m.GetSubstructMatches(COMPILED_FG["free_nh"]))
                if n_oh + n_nh >= 2:
                    issues.append({
                        "id": f"fg-selectivity:{rid}",
                        "severity": "info",
                        "category": "fg-conflict",
                        "reactionId": rid,
                        "title": f"「{rname}」存在多个竞争亲核位点",
                        "detail": f"底物同时具备 {n_oh} 个游离羟基与 {n_nh} 个游离氨基，可能出现化学选择性竞争。",
                    })
                    break

    elapsed_ms = max(1, round((time.perf_counter() - t0) * 1000))
    return {
        "ok": True,
        "engine": "rdkit",
        "elapsedMs": elapsed_ms,
        "issues": issues,
        "pgReactionIds": pg_reaction_ids,
        "mechanismRisks": mechanism_risks,
        "stockMoleculeIds": stock_molecule_ids,
        "stockCatalogSize": len(REFERENCE_STOCK),
    }


def serve_daemon() -> int:
    for line in sys.stdin:
        text = line.strip()
        if not text:
            continue
        try:
            payload = json.loads(text)
            result = run_precheck(payload)
        except Exception as exc:
            result = {"ok": False, "error": f"规则预检执行失败：{exc}"}
        sys.stdout.write(json.dumps(result, ensure_ascii=False) + "\n")
        sys.stdout.flush()
    return 0


def main() -> int:
    if "--daemon" in sys.argv[1:]:
        return serve_daemon()
    raw = sys.stdin.read()
    payload = json.loads(raw) if raw.strip() else {}
    print(json.dumps(run_precheck(payload), ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
