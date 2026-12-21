"""Create a small offline overlay. Never extract the ModelPool archive."""
import hashlib
import json
import re
import subprocess
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
BASE = 'Synapse-Windows-x64-ModelPool'
FLEET = 'Synapse-Windows-x64-ModelFleet'
TARGET = 'Synapse-Windows-x64-Ability'
PATCH = TARGET + '-Update'
ARCHIVE = ROOT / 'offline' / (BASE + '.zip')
OUT = HERE / (PATCH + '.zip')
BASE_SHA = 'a2c1f947ab14466f2c486670ffd8db04ed6f385d8faa9414631e82ec61db3cb2'
WEB = re.compile(r'dist/(?:index\.html|favicon\.svg|assets/[a-zA-Z0-9_.\-/]+\.(?:js|css|json|wasm|svg|png|ico|woff2?|ttf|webp|jpe?g|gif|txt|data))$',re.I)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def filehash(path):
    h = hashlib.sha256()
    with path.open('rb') as f:
        for block in iter(lambda: f.read(1024 * 1024), b''):
            h.update(block)
    return h.hexdigest()


def windows(text):
    return text.replace('\r\n','\n').replace('\n','\r\n').encode('utf-8')


def manifest(rows):
    return ''.join(f'{rows[k]}  {k}\n' for k in sorted(rows)).encode()


def parse(data):
    rows = {}
    folded = set()
    for line in data.decode().splitlines():
        m = re.fullmatch(r'([a-f0-9]{64})  (.+)', line)
        if not m:
            raise ValueError('Invalid manifest')
        sha, name = m.groups()
        if any(s in ('.','..','') for s in name.split('/')) or '\\' in name or ':' in name or name.lower() in folded:
            raise ValueError('Invalid manifest member '+name)
        folded.add(name.lower())
        rows[name] = sha
    return rows


def launcher(original, script):
    checks = {f'..\\{BASE}\\'+name.replace('/','\\'):sha for name,sha in original.items() if name.startswith('bin/')}
    checks['apply.mjs'] = digest(script)
    # The baseline executable and its side-by-side DLLs must match before
    # executing any of them. Use only Windows inbox tools in this bootstrap.
    command = (
        "$ErrorActionPreference='Stop';"
        f"$base='..\\{BASE}';"
        "foreach($p in @($base,($base+'\\bin'))){"
        "if((Get-Item -LiteralPath $p -Force).Attributes -band [IO.FileAttributes]::ReparsePoint){exit 1}};"
        f"if(@(Get-ChildItem -LiteralPath ($base+'\\bin') -Force).Count -ne {len(checks)-1}){{exit 1}};"
        "$hashes=@{" + ';'.join(f"'{p}'='{h}'" for p,h in checks.items()) + "};"
        "foreach($p in $hashes.Keys){"
        "if((Get-Item -LiteralPath $p -Force).Attributes -band [IO.FileAttributes]::ReparsePoint){exit 1};"
        "if((Get-FileHash -Algorithm SHA256 -LiteralPath $p).Hash -ne $hashes[$p]){exit 1}}"
    )
    return windows('\n'.join([
        '@echo off','setlocal EnableExtensions DisableDelayedExpansion',
        'set "PATH=%SystemRoot%\\System32;%SystemRoot%"',
        'set "NODE_OPTIONS="','set "NODE_PATH="','set "NODE_COMPILE_CACHE="',
        'chcp 65001 >nul',
        'pushd "%~dp0" || (echo Unable to open update directory. & pause & exit /b 1)',
        'echo Checking the original runtime and upgrade files...',
        '"%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -NonInteractive -Command "'+command+'"',
        'if errorlevel 1 goto :bad_runtime',
        f'"..\\{BASE}\\bin\\node.exe" "apply.mjs"',
        'set "RESULT=%ERRORLEVEL%"','goto :finish',
        ':bad_runtime','echo The original ModelPool runtime is missing, changed, or blocked. See README.txt.',
        'set "RESULT=1"',':finish','popd','pause','exit /b %RESULT%',''
    ]))


def package(*, target=TARGET, docs=HERE):
    # Callers may reuse the validated overlay format for a later release,
    # always anchored to the original ModelPool digest. Names are one segment.
    if not re.fullmatch(r'Synapse-Windows-x64-[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*', target) or target == BASE:
        raise ValueError('Unexpected release target')
    if filehash(ARCHIVE) != BASE_SHA:
        raise ValueError('ModelPool baseline archive digest mismatch')
    with zipfile.ZipFile(ARCHIVE) as z:
        raw = z.read(BASE+'/SHA256SUMS')
        original = parse(raw)
        sizes = {name:z.getinfo(BASE+'/'+name).file_size for name in original}
    final = {name:h for name,h in original.items() if not name.startswith('dist/')}
    check = "import {coreFiles} from './server/verify-pack.mjs';console.log(JSON.stringify(coreFiles))"
    core = json.loads(subprocess.check_output(['node','--input-type=module','-e',check],cwd=ROOT))
    payload = {}

    def include(name,path,force=False):
        relative = path.relative_to(ROOT)
        part = ROOT
        for segment in relative.parts:
            part = part / segment
            if part.is_symlink():
                raise ValueError('Symlink in build inputs '+str(relative))
        if not path.is_file():
            raise ValueError('Required file is missing '+str(relative))
        data = path.read_bytes()
        sha = digest(data)
        if force or original.get(name) != sha:
            payload[name] = data
            final[name] = sha
            sizes[name] = len(data)

    for name in core:
        if name.startswith(('bin/', 'dist/', 'server/models/')) or name in ('start.cmd','verify.cmd'):
            continue
        if not name.startswith('server/') and name not in ('WINDOWS.txt','update.cmd'):
            raise ValueError('Unrecognized runtime file '+name)
        include(name, ROOT/(name if name.startswith('server/') else 'server/'+name), name=='server/verify-pack.mjs')
    dist = ROOT/'dist'
    for path in sorted(dist.rglob('*')):
        if path.is_symlink():
            raise ValueError('Unexpected link in dist')
        name = path.relative_to(ROOT).as_posix()
        if path.is_file() and WEB.fullmatch(name) and all(not p.startswith('.') for p in path.relative_to(ROOT).parts):
            include(name,path,True)
    if 'dist/index.html' not in final or not any(k.startswith('dist/assets/') and k.endswith('.js') for k in final):
        raise ValueError('Missing production build')
    verify = """import {validatePath,requireRuntime} from './server/verify-pack.mjs';
        import {readFileSync} from 'node:fs';
        const names=JSON.parse(readFileSync(0,'utf8'));
        names.forEach(validatePath);
        requireRuntime(names);
        if (new Set(names.map(n=>n.normalize('NFC').toLowerCase())).size!==names.length)throw Error('duplicate names');
    """
    subprocess.run(['node','--input-type=module','-e',verify],cwd=ROOT,input=json.dumps(list(final)),text=True,check=True)
    patchlist = manifest({k:digest(v) for k,v in payload.items()})
    data = {'base':BASE,'target':target,'baseline':digest(raw),'patch':digest(patchlist),
            'verifier':final['server/verify-pack.mjs'],'final':digest(manifest(final)),
            'bytes':sum(sizes[k] for k in final)}
    script = ((HERE/'apply.mjs.in').read_text().replace('@@CONFIG@@',json.dumps(data))
              .replace('@@RELEASE@@',target.rsplit('-',1)[1].lower()).encode())
    payload['SHA256SUMS'] = patchlist
    files = {'apply.mjs':script,'upgrade.cmd':launcher(original,script),'README.txt':windows((docs/'README.in').read_text())}
    files.update({'payload/'+k:v for k,v in payload.items()})
    print('Server and root files:',', '.join(sorted(n for n in payload if not n.startswith('dist/'))))
    print('Final manifest:',data['final'],len(final),'files,',data['bytes'],'bytes')
    return files


def build(dest, *, target=TARGET, docs=HERE):
    sidecar = Path(str(dest)+'.sha256')
    if dest.exists() or sidecar.exists():
        raise FileExistsError('Choose an empty output path. Existing artifacts are never replaced.')
    files = package(target=target, docs=docs)
    patch = target + '-Update'
    with zipfile.ZipFile(dest,mode='x',compression=zipfile.ZIP_DEFLATED,compresslevel=9) as z:
        for name in sorted(files):
            z.writestr(patch+'/'+name,files[name])
    with zipfile.ZipFile(dest) as z:
        if z.testzip() is not None or len(z.infolist())!=len(files):
            raise ValueError('Update archive failed CRC')
        for name, expected in files.items():
            if z.read(patch+'/'+name)!=expected:
                raise ValueError('Staged data mismatch '+name)
    checksum=filehash(dest)
    with sidecar.open('x',encoding='utf-8') as f:
        f.write(checksum+'  '+dest.name+'\n')
    print(dest, dest.stat().st_size,'bytes SHA-256',checksum)


if __name__ == '__main__':
    build(OUT)
