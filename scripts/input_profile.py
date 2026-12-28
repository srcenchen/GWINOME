# SPDX-License-Identifier: GPL-3.0-only
"""Fcitx rewrites its INI files. Own selected keys, never an entire existing file."""
from configparser import ConfigParser
from pathlib import Path
import re

SOURCE = Path(__file__).resolve().parents[1] / 'src/native/fcitx5'
SKINS = ('FluentLight-solid', 'FluentDark-solid')


def navigation():
    keys = ConfigParser(interpolation=None)
    keys.read(SOURCE / 'keys.conf')
    return {s: dict(keys[s]) for s in keys.sections()}


PRESETS = {
    'config': {
        'Hotkey': {'AltTriggerKeys': '', 'EnumerateWithTriggerKeys': 'True'},
        'Hotkey/TriggerKeys': {'0': 'Control+space', '1': 'Shift_L', '2': 'Shift_R'},
        'Hotkey/AltTriggerKeys': {'0': None, '1': None},
        'Behavior': {
            'ActiveByDefault': 'True', 'ShareInputState': 'No', 'PreeditEnabledByDefault': 'True',
            'ShowInputMethodInformation': 'True', 'showInputMethodInformationWhenFocusIn': 'False',
            'CompactInputMethodInformation': 'True', 'ShowFirstInputMethodInformation': 'True',
            'DefaultPageSize': '7',
        },
    },
    'conf/pinyin.conf': {
        '': {'PageSize': '7', 'PreeditCursorPositionAtBeginning': 'False', 'FirstRun': 'False'},
        **navigation(),
    },
    'conf/kimpanel.conf': {'': {'PreferTextIcon': 'True'}},
    'conf/classicui.conf': {'': {
        'Vertical Candidate List': 'False', 'WheelForPaging': 'True',
        'Font': 'Microsoft YaHei 12', 'MenuFont': 'Microsoft YaHei 11',
        'TrayFont': 'Microsoft YaHei Medium 11', 'PreferTextIcon': 'True',
        'Theme': SKINS[0], 'DarkTheme': SKINS[1], 'UseDarkTheme': 'False',
        'UseAccentColor': 'False', 'EnableFractionalScale': 'True',
    }},
    # Only bootstrap an empty account. Existing groups and keyboard layouts are private.
    'profile': {
        'Groups/0': {'Name': 'Default', 'Default Layout': 'us', 'DefaultIM': 'pinyin'},
        'Groups/0/Items/0': {'Name': 'keyboard-us', 'Layout': ''},
        'Groups/0/Items/1': {'Name': 'pinyin', 'Layout': ''},
        'GroupOrder': {'0': 'Default'},
    },
}


def merge(text, preset, saved=None):
    """Preserve comments, unknown sections and unrelated keys verbatim."""
    sections = {'': []}
    section = ''
    for line in text.splitlines(keepends=True):
        header = re.fullmatch(r'\[([^\]]+)\]', line.strip())
        if header:
            section = header[1]
            if section in sections:
                raise ValueError(f'配置段重复 [{section}]')
            sections[section] = []
        sections[section].append(line)
    backup = {}
    for section, values in preset.items():
        lines = sections.get(section, [f'[{section}]\n'])
        for key, target in values.items():
            matches = [i for i, line in enumerate(lines)
                       if '=' in line and line.split('=', 1)[0].strip() == key]
            if len(matches) > 1:
                raise ValueError(f'配置键重复 [{section}] {key}')
            pos = matches[0] if matches else None
            old = lines[pos].split('=', 1)[1].strip() if matches else None
            if saved is not None:
                if old != target or key not in saved.get(section, {}):
                    continue
                target = saved[section][key]
                if target is not None and (not isinstance(target, str) or '\n' in target or '\r' in target):
                    raise ValueError('输入法回退值无效')
            if old == target:
                continue
            backup.setdefault(section, {})[key] = old
            if target is None:
                lines[pos] = ''
            elif pos is None:
                if lines and not lines[-1].endswith('\n'):
                    lines.append('\n')
                lines.append(f'{key}={target}\n')
            else:
                lines[pos] = f'{key}={target}\n'
        if section in backup and section and not ''.join(lines[1:]).strip():
            sections.pop(section, None)
        elif section in backup:
            sections[section] = lines
    return ''.join(line for lines in sections.values() for line in lines), backup


def window_buttons(root, saved=None):
    """Let GNOME control the layout even after a theme wrote GTK overrides."""
    presets = {f'gtk-{major}.0/settings.ini': {'Settings': {'gtk-decoration-layout': None}}
               for major in (3, 4)}
    return prepare(root, saved, presets)


def prepare(root, saved=None, presets=PRESETS):
    changes = {}
    record = {'path': str(root), 'keys': {}}
    if saved is not None and saved['path'] != str(root):
        raise ValueError('请恢复原来的配置目录后重试')
    for name, preset in presets.items():
        path = root / name
        if path.resolve() != path or path.is_symlink():
            raise ValueError(f'保留配置软链接 {path}')
        if saved is not None and (name not in saved['keys'] or not path.exists()):
            continue
        before = path.read_bytes() if path.exists() else None
        if name == 'profile' and before is not None:
            # Leave any newly selected or added input methods intact on removal.
            if saved is None or before != merge('', preset)[0].encode():
                continue
        old = saved['keys'][name] if saved is not None else None
        updated, backup = merge((before or b'').decode(), preset, old['values'] if old else None)
        if backup:
            record['keys'][name] = {'values': backup, 'created': before is None}
            after = None if old and old['created'] and not updated.strip() else updated.encode()
            changes[path] = (before, after)
    return changes, record


def environment(lib):
    if not lib.is_absolute() or any(c in str(lib) for c in '\n\r:"$'):
        raise ValueError('Fcitx 模块目录无效')
    lines = [f'FCITX_ADDON_DIRS={lib}/fcitx5:${{HOME}}/.local/lib/fcitx5',
             'XMODIFIERS=@im=fcitx']
    if list(lib.glob('gtk-*/**/immodules/*fcitx5.so')):
        lines.append('GTK_IM_MODULE=fcitx')
    if list(lib.glob('qt*/plugins/platforminputcontexts/*fcitx5*.so')):
        lines += ['QT_IM_MODULE=fcitx', 'QT_IM_MODULES=fcitx;wayland;ibus']
    return '\n'.join(lines) + '\n'
