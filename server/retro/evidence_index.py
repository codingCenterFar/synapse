"""Build the local sparse reaction-neighbor model from the pinned training split."""
from __future__ import annotations

import csv
import hashlib
import json
import os
import re
import subprocess
import sys
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from rdkit import Chem, RDLogger
from rdkit.Chem import rdFingerprintGenerator

from assets import digest

ROOT = Path(__file__).resolve().parents[1] / "models" / "evidence"
REV = "0ce23d2a932bebd3a0310601284c3fe8696cf06b"
TRAIN_HASH = "d8a98abfa71b1523b2f37f88f1aba261aa1d4f5b289870ed7160b653f0172e89"
DATA = ROOT / "train.csv"
VERSION = "USPTO_Condition · RxnKNN 1.0"
FILES = ("keys", "offsets", "postings", "lengths", "products", "rows", "positions")
RDLogger.DisableLog("rdApp.*")
GEN = rdFingerprintGenerator.GetMorganGenerator(radius=2, includeChirality=True)


def download():
    ROOT.mkdir(parents=True, exist_ok=True)
    if DATA.exists() and digest(DATA) == TRAIN_HASH:
        return
    temp = ROOT / "train.part"
    for host in ("huggingface.co", "hf-mirror.com"):
        url = f"https://{host}/datasets/weidawang/USPTO_Condition/resolve/{REV}/train.csv"
        proc = subprocess.run(["curl", "-fsSL", "--proto", "=https", "--proto-redir", "=https",
                               "--retry", "1", "--connect-timeout", "12", "--max-time", "480", url, "-o", str(temp)])
        if proc.returncode == 0 and digest(temp) == TRAIN_HASH:
            temp.replace(DATA)
            return
    raise ValueError("条件训练集下载或校验失败。")


def signature(reactants, product):
    # Signed changes of *unfolded* count fingerprints. Keep product context
    # separately for reranking ties. Do not count a shared motif as an edit.
    a = GEN.GetSparseCountFingerprint(reactants).GetNonzeroElements()
    b = GEN.GetSparseCountFingerprint(product).GetNonzeroElements()
    terms = [(key << 1) | int(a.get(key, 0) < b.get(key, 0))
             for key in a.keys() | b.keys() if a.get(key, 0) != b.get(key, 0)]
    return terms, np.packbits(GEN.GetFingerprintAsNumPy(product))


def patent_number(raw):
    # Normalize the leading padding zero used by historical grant numbers.
    if not re.fullmatch(r"US[0-9]{6,12}(?:[AB][0-9])?", raw):
        return None
    return re.sub(r"^US0(?=\d{7}(?:[AB]\d)?$)", "US", raw)


def encode(chunk):
    numbers, terms, product_bits, lengths, positions = [], [], [], [], []
    for number, offset, text in chunk:
        try:
            parts = text.split(",", 2)
            if len(parts) < 2 or not patent_number(parts[0]):
                continue
            before, after = parts[1].split(">>")
            reactants, product = Chem.MolFromSmiles(before), Chem.MolFromSmiles(after)
            if reactants is None or product is None:
                continue
            keys, context = signature(reactants, product)
            if not keys:
                continue
            numbers.append(number)
            positions.append(offset)
            lengths.append(len(keys))
            terms.extend(keys)
            product_bits.append(context)
        except (ValueError, RuntimeError):
            continue
    return (np.array(numbers, dtype=np.uint32), np.array(terms, dtype=np.uint64),
            np.array(product_bits, dtype=np.uint8), np.array(lengths, dtype=np.uint16),
            np.array(positions, dtype=np.uint32))


def chunks():
    with DATA.open("rb") as f:
        header = f.readline()
        if not header.startswith(b"source,canonical_rxn,catalyst1,solvent1,solvent2,reagent1,reagent2,"):
            raise ValueError("条件数据格式不匹配")
        n = len(header)
        group = []
        for idx, line in enumerate(f, 1):
            group.append((idx, n, line.decode("utf-8")))
            n += len(line)
            if len(group) >= 800:
                yield group
                group = []
        if group:
            yield group


def build():
    t = time.monotonic()
    blocks = []
    with ProcessPoolExecutor(max_workers=min(6, max(1, (os.cpu_count() or 2)-2))) as pool:
        for i, block in enumerate(pool.map(encode, chunks())):
            blocks.append(block)
            if i % 50 == 0:
                print("indexed", int(block[0][-1]), "records in", round(time.monotonic()-t), "s", flush=True)
    rows, features, products, lengths, positions = (np.concatenate(col) for col in zip(*blocks))
    blocks.clear()
    row_ids = np.repeat(np.arange(len(rows), dtype=np.uint32), lengths)
    order = features.argsort(kind="stable")
    postings = row_ids[order]
    keys, offsets = np.unique(features[order], return_index=True)
    offsets = np.append(offsets, len(features)).astype(np.uint32)
    checksums = {}
    objects = dict(keys=keys, offsets=offsets, postings=postings, products=products, lengths=lengths, rows=rows, positions=positions)
    for name in FILES:
        path = ROOT / (name + ".npy")
        np.save(path, objects[name], allow_pickle=False)
        checksums[name] = digest(path)
    meta = dict(model=VERSION, revision=REV, records=len(rows), source=TRAIN_HASH, files=checksums)
    (ROOT/"manifest.json").write_text(json.dumps(meta, indent=2)+"\n")
    print("trained", len(rows), "canonical records with", len(keys), "features", round(time.monotonic()-t), "s")


def verify():
    meta = json.loads((ROOT/"manifest.json").read_text())
    if meta["model"] != VERSION or digest(DATA) != meta["source"]:
        raise ValueError("训练集校验失败")
    for name in FILES:
        if digest(ROOT / (name+".npy")) != meta["files"][name]:
            raise ValueError("索引校验失败 " + name)
    print(VERSION, meta["records"], "rows, SHA-256 OK")


if __name__ == "__main__":
    if "--verify" in sys.argv:
        verify()
    else:
        download()
        if "--rebuild" not in sys.argv and (ROOT/"manifest.json").exists():
            try:
                verify()
                sys.exit()
            except (OSError, ValueError, KeyError):
                pass
        build()
        verify()
