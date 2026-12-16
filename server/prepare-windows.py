"""Run on a connected build host, never on the intranet machine."""
from pathlib import Path, PurePosixPath
import concurrent.futures
import hashlib
import json
import shutil
import subprocess
import sys
import zipfile

SERVER = Path(__file__).resolve().parent
BASE = SERVER.parent / "test-results/evidence/windows"
CACHE = BASE / "archives"
WHEELS = json.loads((SERVER/"windows-wheels.json").read_text())
NODE = dict(filename="node-v24.4.0-win-x64.zip", url="https://nodejs.org/dist/v24.4.0/node-v24.4.0-win-x64.zip",
            sha256="1471b32d0690b21b2d0f67f3b11c7ecbf9577c1bfc03acf41df0074e677f1531")
PYTHON = dict(filename="python-3.12.10-embed-amd64.zip",
              url="https://www.python.org/ftp/python/3.12.10/python-3.12.10-embed-amd64.zip",
              sha256="4acbed6dd1c744b0376e3b1cf57ce906f9dc9e95e68824584c8099a63025a3c3")

def fetch(record):
    path=CACHE/record["filename"]
    if not path.exists() or hashlib.sha256(path.read_bytes()).hexdigest()!=record["sha256"]:
        if "--cached" in sys.argv:
            raise RuntimeError("Missing or corrupt archive: "+path.name)
        tmp=path.with_suffix(".part")
        subprocess.run(["curl","-fsSL","--proto","=https","--proto-redir","=https","--connect-timeout","15",
                        "--max-time","1400","--retry","2",record["url"],"-o",str(tmp)], check=True)
        if hashlib.sha256(tmp.read_bytes()).hexdigest()!=record["sha256"]:
            raise ValueError("SHA-256 mismatch: "+path.name)
        tmp.replace(path)
    return path

def unpack(record):
    ms=record['filename'].startswith('msvc_runtime-')
    runtime=BASE/"python"
    with zipfile.ZipFile(CACHE/record["filename"]) as z:
        for entry in z.infolist():
            parts=PurePosixPath(entry.filename).parts
            if not parts or '..' in parts or ':' in entry.filename or entry.filename.startswith('/') or '\\' in entry.filename:
                raise ValueError("Unsafe archive path")
            if entry.is_dir() or "__pycache__" in parts or entry.filename.endswith((".pyc",".pyo")):
                continue
            if record==NODE:
                if len(parts)!=2 or parts[-1] not in ('node.exe','LICENSE'):continue
                dest=BASE/"node"/parts[-1]
            elif record==PYTHON:
                dest=runtime.joinpath(*parts)
            elif ms and parts[0].endswith(".data"):
                if parts[1:3]!=('data','Scripts'):continue
                dest=runtime/parts[-1]
            else:
                if parts[0].endswith('.data'):
                    if parts[1] not in ('purelib','platlib'):continue
                    parts=parts[2:]
                dest=(runtime/"Lib/site-packages").joinpath(*parts)
            dest.parent.mkdir(exist_ok=True,parents=True)
            with z.open(entry) as src,dest.open("wb") as out:
                shutil.copyfileobj(src,out)

if __name__=='__main__':
    CACHE.mkdir(parents=True,exist_ok=True)
    assets=[NODE,PYTHON,*WHEELS]
    with concurrent.futures.ThreadPoolExecutor(5) as pool:
        list(pool.map(fetch,assets))
    for record in assets:
        unpack(record)
    # Embeddable CPython ignores PYTHONPATH. No paths to the development host.
    (BASE/'python/python312._pth').write_bytes(b'python312.zip\r\n.\r\nLib/site-packages\r\n../../retro\r\nimport site\r\n')
    print('Validated and staged',len(assets),'pinned archives for Windows x64')
