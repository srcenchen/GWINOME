# SPDX-License-Identifier: GPL-3.0-only
"""Pinned artwork and per-account GNOME appearance settings."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tarfile

HERE = Path(__file__).resolve().parent
ASSETS = HERE.parent / 'src/assets/themes'
# The archives are local, including the changes to folder icons and cursor hotspots.
PACKS = {
    'Win11': 'c533504d6591321c3014b9a49ca2f213c1305f1da65bf143328c342f35f29b66',
    'Mac-Static': 'ccaffabac4370cd97c7fd9c974bc9ca294c90d33cad61d87aab1e5ba7370417a',
    'adw-gtk3': '6976780dce4dceac04a5a6e8107980f52f15a62acb6c818f83f20cded9598fd9',
}
PROFILE = {
    'icon-theme': 'Win11', 'cursor-theme': 'Mac-Static', 'cursor-size': 24,
    'gtk-theme': 'adw-gtk3', 'color-scheme': 'prefer-light', 'accent-color': 'blue',
    'button-layout': ':minimize,maximize,close',
}
# Use extension-local defaults, never import an account's pins or history.
WINBAR = {'start-layout': 1, 'always-show-bell': True, 'calendar-folded': True}
# Report these schema defaults without overriding the user's shortcuts or contrast preferences.
WINBAR_CHECKS = {
    'backdrop-source': 'scene',
    'winbar-snip': ['<Super><Shift>s', '<Control><Alt>a'],
}
REFERENCE = {
    'font-name': 'Microsoft YaHei 10', 'document-font-name': 'Microsoft YaHei 12',
    'monospace-font-name': 'Maple Mono 11', 'text-scaling-factor': 1.0,
    'font-antialiasing': 'grayscale', 'font-hinting': 'slight',
}


def check():
    for name, digest in PACKS.items():
        archive = ASSETS / (name + '.tar.xz')
        if archive.is_symlink() or hashlib.sha256(archive.read_bytes()).hexdigest() != digest:
            raise ValueError(f'主题资源校验失败 {archive}')


def unpack(archive, dest):
    """Write ordinary files first. Aliases may only point at real members inside this theme."""
    dest.mkdir()
    aliases = {}
    with tarfile.open(archive, 'r:xz') as source:
        for item in source:
            rel = Path(item.name)
            if rel.is_absolute() or '..' in rel.parts or not rel.parts:
                raise ValueError(f'主题路径无效 {rel}')
            path = dest / rel
            path.parent.mkdir(parents=True, exist_ok=True)
            if item.issym() and not os.path.isabs(item.linkname):
                target = Path(os.path.normpath(path.parent / item.linkname))
                if not target.is_relative_to(dest) or path in aliases:
                    raise ValueError(f'主题别名无效 {rel}')
                aliases[path] = item.linkname
            elif item.isreg():
                with source.extractfile(item) as src, path.open('xb') as out:
                    shutil.copyfileobj(src, out)
            else:
                raise ValueError(f'不支持的主题文件 {rel}')
    for path, name in aliases.items():
        if not (path.parent / name).exists():
            raise ValueError(f'主题别名缺少目标 {path}')
        path.symlink_to(name)


def build(stage):
    for name in PACKS:
        unpack(ASSETS / (name + '.tar.xz'), stage / name)
    if shutil.which('gtk-update-icon-cache'):
        subprocess.run(['gtk-update-icon-cache', '-q', '-f', stage / 'Win11'], check=True)


def write_defaults(schemas):
    lines = ['[org.gnome.shell.extensions.winbar]']
    lines.extend(f'{key}={json.dumps(value)}' for key, value in WINBAR.items())
    (schemas / '90_gwinome.gschema.override').write_text('\n'.join(lines) + '\n')


def settings(changes=None, *, schemas=None):
    keys = list(PROFILE)
    bar = [*WINBAR, *WINBAR_CHECKS]
    if schemas:
        keys += [*REFERENCE, *bar]
    out = subprocess.check_output(['gjs', '-m', HERE / 'appearance.js',
                                   json.dumps(keys), json.dumps(changes or {}),
                                   str(schemas or ''), json.dumps(bar)],
                                  text=True)
    return json.loads(out)


def report(schemas):
    current = settings(schemas=schemas)['effective']
    for group in [PROFILE, WINBAR, WINBAR_CHECKS, REFERENCE]:
        for k, v in group.items():
            print(f'{k} = {current[k]}' + ('' if current[k] == v else f'（参考值 {v}）'))
    if shutil.which('fc-match'):
        for family in ['Microsoft YaHei', 'Maple Mono']:
            match = subprocess.check_output(['fc-match', '-f', '%{family}', family], text=True)
            print(f'字体匹配 {family} → {match}')
    if any(current[k] != v for k, v in PROFILE.items()):
        raise ValueError('当前桌面偏好与参考值有差异，已保留用户选择。')
    print('主题文件和 GNOME 外观偏好验证通过。其他差异请按 docs/APPEARANCE.md 核对。')


def validate(saved):
    if not isinstance(saved, dict) or saved.keys() != PROFILE.keys():
        raise ValueError('主题回退记录不完整')
    for key, value in saved.items():
        if value is not None and type(value) is not type(PROFILE[key]):
            raise ValueError(f'主题回退值无效 {key}')


def apply(before, desired):
    """Re-read persistent settings in another process before committing the file transaction."""
    changes = {k: v for k, v in desired.items() if before[k] != v}
    if not changes:
        return
    try:
        settings(changes)
        actual = settings()['user']
        if any(actual[k] != v for k, v in changes.items()):
            raise ValueError('主题设置未能持久化，请在目标桌面账号的会话中安装')
    except BaseException:
        # On partial failure only undo writes from this transaction.
        actual = settings()['user']
        rollback = {k: before[k] for k, v in changes.items() if actual[k] == v}
        if rollback:
            settings(rollback)
        raise


def restore(saved):
    validate(saved)
    current = settings()['user']
    apply(current, {k: saved[k] for k, v in PROFILE.items() if current[k] == v})
