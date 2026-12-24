"""Read-only, in-process evidence retrieval for proposed organic transformations."""
from __future__ import annotations

from collections import defaultdict
import csv
import json
import sys
from datetime import datetime, timezone

import numpy as np
from rdkit import Chem

from evidence_index import DATA, FILES, ROOT, VERSION, signature, patent_number

BITCOUNT = np.array([i.bit_count() for i in range(256)], dtype=np.uint8)
# Named functional-group *changes* select the bibliography, never an exact match.
PATTERNS = {
    "ester": "[CX3](=O)[OX2H0][#6]",
    "acid": "[CX3](=O)[O;H1,-1]",
    "amide": "[CX3](=O)[#7]",
    "ether": "[#6;!$(C=O)]O[#6;!$(C=O)]",
    "carbonyl": "[$([#6][CX3H1](=O)),$([#6][CX3](=O)[#6])]",
    "aldehyde": "[CX3H1](=O)[#6]",
    "alcohol": "[CX4][OX2H1]",
    "amine": "[NX3;!$(NC=O)]",
    "boron": "[#6][B]",
    "alkene": "[C;!a]=[C;!a]",
    "acetyl": "[CH3]C(=O)[O,N]",
    "halide": "[#6][F,Cl,Br,I]",
}
GROUPS = {name: Chem.MolFromSmarts(pattern) for name, pattern in PATTERNS.items()}
ROLES = ("solvent", "catalyst", "reagent")


def topic_for(before, after):
    diff = {key: len(after.GetSubstructMatches(q)) - len(before.GetSubstructMatches(q))
            for key, q in GROUPS.items()}
    if diff["ester"] < 0 and diff["acid"] > 0:
        return "ester hydrolysis"
    if diff["amide"] < 0 and diff["acid"] > 0:
        return "amide hydrolysis"
    if diff["acid"] > 0 and diff["aldehyde"] < 0:
        return "aldehyde oxidation"
    if diff["acetyl"] > 0:
        return "acetylation"
    if diff["ester"] > 0:
        return "esterification"
    if diff["amide"] > 0:
        return "amide bond formation"
    if diff["ether"] > 0:
        return "ether synthesis"
    if diff["ether"] < 0 and diff["acid"] <= 0:
        return "ether cleavage"
    if diff["ester"] < 0 and diff["alcohol"] > 0:
        return "ester reduction"
    if diff["carbonyl"] > 0 and diff["alcohol"] < 0:
        return "alcohol oxidation"
    if diff["carbonyl"] < 0 and diff["alcohol"] > 0:
        return "carbonyl reduction"
    if diff["boron"] < 0 and diff["halide"] < 0:
        return "Suzuki coupling"
    if diff["alkene"] < 0 and diff["halide"] == 0:
        return "hydrogenation"
    if diff["halide"] < 0 and diff["amine"] == 0:
        return "alkylation"
    return "organic reaction conditions"


def descriptors(before, after):
    # Only used for local bibliography ranking, not a mechanism assignment.
    terms = ["aromatic" if any(atom.GetIsAromatic() for atom in after.GetAtoms()) else "aliphatic"]
    for name in ("alcohol", "ester", "aldehyde", "amine", "ether", "amide", "acid", "alkene"):
        if before.HasSubstructMatch(GROUPS[name]) or after.HasSubstructMatch(GROUPS[name]):
            terms.append(name)
    return terms


def parse_molecule(text):
    if not isinstance(text, str) or not text or len(text) > 4096 or ">" in text:
        raise ValueError("Invalid structure")
    params = Chem.SmilesParserParams()
    params.parseName = False
    molecule = Chem.MolFromSmiles(text, params)
    if molecule is None or not 0 < molecule.GetNumAtoms() <= 256:
        raise ValueError("Invalid molecule")
    for atom in molecule.GetAtoms():
        atom.SetAtomMapNum(0)
    return molecule


def structure_key(mol):
    return Chem.MolToSmiles(mol, canonical=True, isomericSmiles=True)


def join_fields(values):
    # Preserve each recorded combination as a single label. Empty fields
    # indicate missing data, never the assertion that a substance is absent.
    return " + ".join(sorted(set(v.strip() for v in values if v.strip())))


def fields(row):
    data = {"catalyst": row[2].strip(), "solvent": join_fields(row[3:5]), "reagent": join_fields(row[5:7])}
    return {key: value for key, value in data.items() if 0 < len(value) <= 220}


def vote(hits):
    """One vote per patent, with similarity-squared weighting and abstention."""
    if len(hits) < 3 or hits[0]["similarity"] < .30:
        return []
    values = []
    for role in ROLES:
        votes = defaultdict(float)
        sources = defaultdict(list)
        total = 0.0
        for hit in hits:
            score = hit["similarity"] ** 2
            total += score
            value = hit["conditions"].get(role)
            if value:
                votes[value] += score
                sources[value].append(hit["id"])
        if not votes:
            continue
        best = max(votes, key=votes.get)
        if len(sources[best]) >= 2 and votes[best] >= .30 * total:
            values.append(dict(role=role, value=best, support=len(sources[best]), sources=sources[best]))
    return values


class Index:
    def __init__(self):
        meta = json.loads((ROOT / "manifest.json").read_text())
        if meta["model"] != VERSION:
            raise ValueError("Unexpected condition model")
        for name in FILES:
            setattr(self, name, np.load(ROOT / (name + ".npy"), mmap_mode="r", allow_pickle=False))
        if not (len(self.rows) == len(self.positions) == len(self.products) == len(self.lengths) == meta["records"]):
            raise ValueError("Mismatched feature index")

    def query(self, before, after, *, heldout_id=None):
        terms, context = signature(before, after)
        if not terms:
            return []
        slices = []
        for n in terms:
            i = int(self.keys.searchsorted(np.uint64(n)))
            if i < len(self.keys) and int(self.keys[i]) == n:
                slices.append(self.postings[self.offsets[i]:self.offsets[i + 1]])
        if not slices:
            return []
        overlap = np.bincount(np.concatenate(slices), minlength=len(self.rows))
        similarity = overlap / (len(terms) + self.lengths.astype(np.int32) - overlap)
        candidates = np.flatnonzero(similarity >= .15)
        if not len(candidates):
            return []
        if len(candidates) > 3000:
            top = np.argpartition(-similarity[candidates], 2999)[:3000]
            candidates = candidates[top]
        products = self.products[candidates]
        intersection = BITCOUNT[products & context].sum(axis=1)
        union = BITCOUNT[products | context].sum(axis=1)
        score = .8 * similarity[candidates] + .2 * intersection / np.maximum(1, union)
        order = np.lexsort((candidates, -score))
        hits = []
        seen = set()
        target = (structure_key(before), structure_key(after))
        with DATA.open("rb") as f:
            for offset in order[:200]:
                sim = float(score[offset])
                if sim < .18:
                    break
                i = int(candidates[offset])
                f.seek(int(self.positions[i]))
                row = next(csv.reader([f.readline().decode("utf-8")]))
                key = patent_number(row[0])
                if not key or key == heldout_id or key in seen:
                    continue
                # Similarity does not establish identity, including at 1.0.
                left, right = row[1].split(">>")
                exact = (structure_key(parse_molecule(left)), structure_key(parse_molecule(right))) == target
                if exact and heldout_id:
                    continue
                hits.append(dict(id=key, row=int(self.rows[i]), match="exact" if exact else "analog",
                                 similarity=1.0 if exact else min(.999, round(sim, 4)), conditions=fields(row)))
                seen.add(key)
                if len(hits) == 8:
                    break
        hits.sort(key=lambda item: (item["match"] == "exact", item["similarity"]), reverse=True)
        return hits

    def step(self, input_step):
        before = parse_molecule(".".join(input_step["inputs"]))
        after = parse_molecule(input_step["output"])
        hits = self.query(before, after)
        predictions = vote(hits)
        good = bool(predictions and hits[0]["similarity"] >= .4)
        return dict(reactionId=input_step["reactionId"], topic=topic_for(before, after), terms=descriptors(before, after),
                    retrievedAt=datetime.now(timezone.utc).isoformat(timespec="seconds"),
                    patents=hits, papers=[], literature="offline", neighbors=len(hits),
                    predictions=predictions, state="ok" if good else "weak" if hits else "empty",
                    model=VERSION)


def run_steps(index, steps):
    out = []
    for step in steps:
        try:
            result = index.step(step)
        except (ValueError, RuntimeError, IndexError, KeyError):
            result = dict(reactionId=step["reactionId"], topic="organic reaction conditions",
                          retrievedAt=datetime.now(timezone.utc).isoformat(timespec="seconds"), patents=[], papers=[],
                          literature="offline", neighbors=0, predictions=[], state="unavailable", model=VERSION)
        out.append(result)
    return out


if __name__ == "__main__":
    index = Index()
    if "--daemon" in sys.argv:
        for line in sys.stdin:
            if not line.strip():
                continue
            try:
                request = json.loads(line)
                results = run_steps(index, request["steps"])
                print(json.dumps({"steps": results}, ensure_ascii=False, allow_nan=False), flush=True)
            except Exception:
                print(json.dumps({"error": "invalid request"}, ensure_ascii=False), flush=True)
    else:
        request = json.loads(sys.stdin.readline())
        for result in run_steps(index, request["steps"]):
            print(json.dumps(result, ensure_ascii=False, allow_nan=False), flush=True)
