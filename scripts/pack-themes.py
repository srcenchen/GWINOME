# SPDX-License-Identifier: GPL-3.0-only
"""Maintainer tool. Pack three explicitly supplied, reviewed theme trees."""
import argparse
import hashlib
import io
import os
from pathlib import Path
import re
import tarfile

DEST = Path(__file__).resolve().parents[1] / 'src/assets/themes'
EXTRAS = {'AUTHORS', 'COPYING', 'LICENSE', 'Win11-AUTHORS', 'Win11-LICENSE',
          'Win11-provenance.json', 'Win11-README.md', 'index.theme', 'metadata.json'}


def pack(root, name):
    root = root.resolve(strict=True)
    if not (root / 'index.theme').is_file():
        raise ValueError(root)
    target = DEST / (name + '.tar.xz')
    paths = sorted(root.rglob('*'))
    if name == 'adw-gtk3':
        paths.append(DEST / 'LGPL-2.1.txt')
    with tarfile.open(target, 'w:xz', preset=6) as archive:
        for p in paths:
            if p.name in ('.directory', 'icon-theme.cache'):
                continue
            rel = p.name if p.parent == DEST else p.relative_to(root).as_posix()
            item = tarfile.TarInfo(rel)
            if p.is_symlink():
                # Resolve alias chains inside the source without embedding host paths.
                real = p.resolve(strict=True)
                real.relative_to(root)
                item.type = tarfile.SYMTYPE
                item.linkname = os.path.relpath(real, p.parent)
                archive.addfile(item)
            elif p.is_dir():
                continue
            else:
                if not p.is_file() or not (p.name in EXTRAS or p.suffix in
                        {'.css', '.svg', '.png'} or p.parent.name == 'cursors'
                        or p.parent == DEST):
                    raise ValueError(f'请核对额外文件 {rel}')
                data = p.read_bytes()
                if p.suffix == '.svg':
                    data = re.sub(rb' inkscape:export-filename="/home/[^"]+"', b'', data)
                if os.fsencode(Path.home()) in data or rel.startswith('.'):
                    raise ValueError(f'疑似个人数据 {rel}')
                item.size = len(data)
                archive.addfile(item, io.BytesIO(data))
    print(name, hashlib.sha256(target.read_bytes()).hexdigest(), flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('icons', type=Path)
    parser.add_argument('cursors', type=Path)
    parser.add_argument('gtk', type=Path)
    args = parser.parse_args()
    for tree, theme in [(args.icons, 'Win11'), (args.cursors, 'Mac-Static'), (args.gtk, 'adw-gtk3')]:
        pack(tree, theme)
