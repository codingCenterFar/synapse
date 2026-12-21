"""Build an Evolution overlay directly from the pinned ModelPool archive."""
import argparse
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
TARGET = 'Synapse-Windows-x64-Evolution'
OUTPUT = HERE / (TARGET + '-Update.zip')
sys.path.insert(0, str(HERE.parent / 'ability-release'))
from build import ROOT, build


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=('build','check'))
    parser.add_argument('--trial',action='store_true',help='verify an isolated, disposable test build')
    args=parser.parse_args()
    if args.action=='build':
        if args.trial:
            parser.error('--trial is only available with check')
        # A stale previous build is structurally valid, but lacks this release.
        assets=ROOT/'dist'/'assets'
        if not any(b'oc-observed' in item.read_bytes() for item in assets.glob('*.js') if not item.is_symlink()):
            raise SystemExit('The production UI lacks the Evolution result dialog. Rebuild dist first.')
        build(OUTPUT,target=TARGET,docs=HERE)
    else:
        from check import check
        check(out=OUTPUT,target=TARGET,docs=HERE,trial=args.trial)


if __name__=='__main__':
    main()
