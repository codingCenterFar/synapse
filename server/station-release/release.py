"""Create an opt-in Windows station update directly from the original ModelPool."""
import argparse
from pathlib import Path
import subprocess
import json
import sys

HERE = Path(__file__).resolve().parent
TARGET = 'Synapse-Windows-x64-Seminar'
OUTPUT = HERE / (TARGET + '-Update.zip')
sys.path.insert(0, str(HERE.parent / 'ability-release'))
from build import ROOT, build


def ensure_inputs():
    required = {
        'server/station-seminar.mjs', 'server/seminar-model.mjs', 'server/seminar-read.mjs', 'server/SEMINAR.md',
        'server/station-frontier.mjs', 'server/FRONTIER.md',
        'server/station-program.mjs', 'server/station-discovery.mjs',
        'server/catalog/targets.json', 'server/DISCOVERY.md',
        'server/station-campaign.mjs', 'server/station-autonomy.mjs', 'server/station-dispatch.mjs', 'server/station-submit.mjs', 'server/STATION-API.md',
        'server/station-notify.mjs', 'server/station-kernel.mjs',
        'server/station-release/station.ps1', 'server/station-release/station-start.mjs',
        'server/station-db.mjs', 'server/station-models.mjs', 'server/intranet.mjs',
        'server/station.mjs', 'server/station-service.mjs', 'server/STATION.md'
    }
    get_core = "import {coreFiles} from './server/verify-pack.mjs';console.log(JSON.stringify(coreFiles))"
    managed = set(json.loads(subprocess.check_output(['node','--input-type=module','-e',get_core],cwd=ROOT)))
    missing = sorted(required - managed)
    if missing:
        raise SystemExit('Missing station manifest entries: '+', '.join(missing))
    for name in sorted(required):
        if not (ROOT / name).is_file():
            raise SystemExit('Missing production input: ' + name)


def ensure_frontend():
    assets = ROOT / 'dist' / 'assets'
    scripts = [p for p in assets.glob('*.js') if p.is_file() and not p.is_symlink()]
    required = {s.encode() for s in (
        '/__synapse/station', '审核下一轮方案', '设置自主授权', '确认并启动研究',
        '确认并启动探索', '自主发现', '本机复核', '持续研讨', '确认并启动研讨',
    )}
    for prefix in ('pdf.worker', 'analyst.worker'):
        workers = [p for p in scripts if p.name.startswith(prefix) and p.stat().st_size]
        if len(workers) != 1:
            raise SystemExit('Missing or ambiguous production worker: ' + prefix)
        # A stale or orphaned asset must not satisfy the production UI check.
        if not any(workers[0].name.encode() in p.read_bytes() for p in scripts if p != workers[0]):
            raise SystemExit('Unreferenced production worker: ' + prefix)
    for script in scripts:
        data = script.read_bytes()
        required = {marker for marker in required if marker not in data}
        if not required:
            break
    if required or b'station' not in (ROOT / 'server' / 'intranet.mjs').read_bytes():
        raise SystemExit('Rebuild the production workbench. Missing markers: ' +
                         ', '.join(sorted(s.decode() for s in required)))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=('build','check'))
    parser.add_argument('--trial', action='store_true', help='verify a temporary test build without installing anything')
    args = parser.parse_args()
    ensure_inputs()
    ensure_frontend()
    if args.action == 'check':
        from check import check
        check(out=OUTPUT, target=TARGET, docs=HERE, trial=args.trial)
        return
    if args.trial:
        parser.error('--trial requires check')
    build(OUTPUT,target=TARGET,docs=HERE)



if __name__ == '__main__':
    main()
