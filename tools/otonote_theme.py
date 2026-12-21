"""Load the workbench theme on the verified OtoNote source release."""
import re
import sys
from pathlib import Path


def main(source, args):
    sys.path.insert(0, str(source))
    from tools import growth_login_local

    project = Path(__file__).resolve().parent.parent
    stylesheet = (project / 'web/style.css').read_text(encoding='utf-8')
    palette = re.search(r'^:root\s*\{[^}]+\}', stylesheet, re.MULTILINE)
    if palette is None:
        raise RuntimeError('找不到工作台的配色設定')
    page = (project / 'tools/otonote-login.html').read_text(encoding='utf-8')
    growth_login_local.PAGE = page.replace('WORKBENCH_PALETTE', palette[0])
    return growth_login_local.main([*args, '--sdk-resources', str(source / 'sdk.bhk.xml')])


if __name__ == '__main__':
    sys.exit(main(Path(sys.argv[1]).resolve(), sys.argv[2:]))
