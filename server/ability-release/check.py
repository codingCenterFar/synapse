"""Exercise the overlay with isolated APFS clones, without expanding a 2.5 GB runtime."""
import ctypes
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import zipfile
from build import ROOT, HERE, OUT, BASE, ARCHIVE, FLEET, TARGET, build, parse, filehash, package

if sys.platform != 'darwin':
    raise SystemExit('This low-space staging verifier requires APFS on the build Mac.')

clonefile = ctypes.CDLL(None,use_errno=True).clonefile
clonefile.argtypes = [ctypes.c_char_p,ctypes.c_char_p,ctypes.c_int]


def stage_base(work):
    base = work/BASE
    base.mkdir()
    original = ROOT/'offline'/FLEET
    known = parse((original/'SHA256SUMS').read_bytes())
    with zipfile.ZipFile(ARCHIVE) as z:
        raw = z.read(BASE+'/SHA256SUMS')
        expected = parse(raw)
        changed = sum(z.getinfo(BASE+'/'+n).file_size for n,h in expected.items() if known.get(n)!=h)
        if changed > 120*1024*1024:
            raise RuntimeError('Unexpectedly large delta. Will not extract full archive.')
        print('Isolated baseline, bytes extracted from ModelPool:',changed,flush=True)
        (base/'SHA256SUMS').write_bytes(raw)
        for name,sha in expected.items():
            path = base/name
            path.parent.mkdir(parents=True,exist_ok=True)
            if known.get(name)==sha:
                if clonefile(bytes(original/name),bytes(path),0)!=0:
                    raise OSError(ctypes.get_errno(),'APFS clone failed '+name)
            else:
                path.write_bytes(z.read(BASE+'/'+name))
    return base


def verify(work, archive, *, release=TARGET, docs=HERE):
    expected = package(target=release, docs=docs)
    patch = release + '-Update'
    digest = Path(str(archive)+'.sha256').read_text().split()[0]
    if filehash(archive)!=digest:
        raise RuntimeError('Update archive digest mismatch')
    with zipfile.ZipFile(archive) as z:
        if len(z.infolist())!=len(expected):
            raise ValueError('Unexpected update file count')
        for name,data in expected.items():
            if z.read(patch+'/'+name)!=data:
                raise RuntimeError('Update differs from current source or template '+name)
            path=work/patch/name
            path.parent.mkdir(parents=True,exist_ok=True)
            path.write_bytes(data)
    base=stage_base(work)
    target=work/release
    updater=work/patch/'apply.mjs'

    def refuse(substring):
        result=subprocess.run(['node',updater],capture_output=True,text=True)
        if result.returncode==0 or substring not in result.stderr:
            raise RuntimeError(result.stderr or 'Expected rejection '+substring)
        print('Rejected:',substring,flush=True)

    target.mkdir()
    refuse('目标已存在')
    target.rmdir()
    baseline=(base/'SHA256SUMS').read_bytes()
    (base/'SHA256SUMS').write_bytes(baseline+b'\n')
    refuse('文件指纹')
    (base/'SHA256SUMS').write_bytes(baseline)

    malicious=work/patch/'payload'/'dist'/'index.html'
    saved=malicious.read_bytes()
    malicious.write_bytes(b'changed')
    refuse('SHA-256')
    malicious.unlink()
    malicious.symlink_to(base/'WINDOWS.txt')
    refuse('符号链接')
    malicious.unlink()
    malicious.write_bytes(saved)

    # A file in a user's installation cannot be implicitly included.
    extra=base/'server'/'notes.txt'
    extra.write_text('user data')
    # Use the real installer, replacing only large-file copies with guaranteed
    # APFS clones. If the platform cannot clone a file, fail rather than fill
    # the host volume. Do not execute any Windows binary on the build host.
    runner=work/'isolated.mjs'
    runner.write_text("""
import {install} from './"""+patch+"""/apply.mjs';
import {copyFile,lstat} from 'node:fs/promises';
import {constants} from 'node:fs';
import {execFileSync} from 'node:child_process';
let count=0;
await install(async (src,dest)=>{
 if ((await lstat(src)).size < 1024*1024) return copyFile(src,dest,constants.COPYFILE_EXCL);
 execFileSync(process.env.CHECK_PYTHON,['-c',
  'from ctypes import CDLL; import sys,os; sys.exit(CDLL(None).clonefile(os.fsencode(sys.argv[1]),os.fsencode(sys.argv[2]),0))',src,dest]);
 count++;
});
console.log('Large APFS copies:',count);
""")
    subprocess.run(['node',runner],env=dict(os.environ,CHECK_PYTHON=sys.executable),check=True)
    if (target/'server'/'notes.txt').exists() or extra.read_text()!='user data':
        raise RuntimeError('Additional user files were modified or copied')
    if (base/'SHA256SUMS').read_bytes()!=baseline:
        raise RuntimeError('Unexpected change to original manifest')
    if (target/'bin'/'node.exe').samefile(base/'bin'/'node.exe'):
        raise RuntimeError('Installed files must be independent')
    final = parse((target/'SHA256SUMS').read_bytes())
    if {f for f in final if f.startswith('dist/')}!={p[8:] for p in expected if p.startswith('payload/dist/')}:
        raise RuntimeError('Web bundle set differs')
    subprocess.run(['node',target/'server'/'verify-pack.mjs'],check=True)
    print('Verified archive',archive.name,digest,flush=True)


def check(*, out=OUT, target=TARGET, docs=HERE, trial=False):
    if shutil.disk_usage(out.parent).free<600*1024*1024:
        raise SystemExit('Not enough storage for an isolated test')
    with tempfile.TemporaryDirectory(prefix='离线验证 ',dir=out.parent) as scratch:
        work=Path(scratch)
        archive=out
        if trial:
            archive=work/out.name
            build(archive,target=target,docs=docs)
        verify(work,archive,release=target,docs=docs)
    print('Temporary staging removed.')

if __name__=='__main__':
    if sys.argv[1:] not in ([],['--trial']):
        raise SystemExit('Usage: python3 -B check.py [--trial]')
    check(trial='--trial' in sys.argv)
