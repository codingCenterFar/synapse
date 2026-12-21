"""Build the ACCS Loop patch from ModelPool using the shared Evolution packer."""
import argparse
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
TARGET = 'Synapse-Windows-x64-ACCS-Loop'
OUTPUT = HERE / (TARGET + '-Update.zip')
sys.path.insert(0, str(HERE.parent / 'ability-release'))
from build import ROOT, build


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=('build', 'check'))
    parser.add_argument('--trial', action='store_true', help='test an isolated, disposable overlay')
    args = parser.parse_args()
    if args.action == 'check':
        from check import check
        check(out=OUTPUT, target=TARGET, docs=HERE, trial=args.trial)
        return
    if args.trial:
        parser.error('--trial requires check')
    required = {b'oc-observed', b'wd-preview'}
    for item in (ROOT / 'dist' / 'assets').glob('*.js'):
        if item.is_file() and not item.is_symlink():
            data = item.read_bytes()
            required = {needle for needle in required if needle not in data}
    if required or b'async function monitor(' not in (ROOT / 'server' / 'accs.mjs').read_bytes():
        raise SystemExit('The release lacks the new ACCS monitor or Evolution UI. Build the latest app first.')
    build(OUTPUT, target=TARGET, docs=HERE)


if __name__ == '__main__':
    main()
