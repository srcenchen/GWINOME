# SPDX-License-Identifier: GPL-3.0-only
"""Per-user installation and removal. Do not restart Shell or enable extensions."""
import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

if __package__:
    from . import dependencies, input_profile, themes
else:
    import dependencies
    import input_profile
    import themes

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / 'src'
EXTENSIONS = SRC / 'extensions'
NATIVE = SRC / 'native'
ASSETS = SRC / 'assets'
HOME = Path.home()
UPSTREAM = {'ding': 'ding@rastersoft.com', 'kimpanel': 'kimpanel@kde.org'}
UUIDS = {'taskbar': 'taskbar-start@local', 'ding': 'ding@gwinome.local',
         'kimpanel': 'kimpanel@gwinome.local'}
BINS = ['winbar', 'winbar-settings', 'winbar-run', 'winbar-project', 'winbar-manager']
APPS = ['Run', 'TaskbarSettings', 'TaskManager', 'Snip']
OPTIONS = {'gtk', 'desktop', 'fcitx', 'themes'}


def xdg(key, default):
    path = Path(os.environ.get(f'XDG_{key}_HOME') or HOME / default)
    if not path.is_absolute() or '..' in path.parts:
        raise ValueError(f'XDG_{key}_HOME 必须是绝对路径')
    return path


def locations(options, *, legacy=False):
    data = xdg('DATA', '.local/share')
    apps = data / 'applications'
    ext = data / 'gnome-shell/extensions'
    paths = {'taskbar': ext / UUIDS['taskbar'],
             'icon': data / 'icons/hicolor/scalable/apps/local.winbar.TaskManager.svg'}
    for app in APPS:
        paths[app] = apps / f'local.winbar.{app}.desktop'
    if 'desktop' in options:
        paths['ding'] = ext / UUIDS['ding']
    if 'gtk' in options:
        for v in ('3', '4'):
            folder = xdg('CONFIG', '.config') / f'gtk-{v}.0'
            paths['lights' + v] = folder / 'lights'
            paths['gtk' + v] = folder / 'gtk.css'
    if 'themes' in options:
        for name in themes.PACKS:
            paths[name] = data / ('themes' if name == 'adw-gtk3' else 'icons') / name
    if 'fcitx' in options:
        paths.update(kimpanel=ext / UUIDS['kimpanel'],
                     module=HOME / '.local/lib/fcitx5/libwinexpress.so',
                     addon=data / 'fcitx5/addon/winexpress.conf')
        if not legacy:
            paths.update(anchor=HOME / '.local/lib/fcitx5/libpinyinanchor.so',
                         anchor_addon=data / 'fcitx5/addon/pinyinanchor.conf',
                         input_env=xdg('CONFIG', '.config') / 'environment.d/99-gwinome-fcitx5.conf')
            for skin in input_profile.SKINS:
                paths[skin] = data / 'fcitx5/themes' / skin
    return paths


def check_sources(options):
    if 'themes' in options:
        themes.check()
        themes.settings()
        print('已校验 Win11 图标、Mac-Static 光标和 adw-gtk3 主题。')
    subprocess.run(['gjs', '-c', """
        const bundle = imports.gi.Gio.Resource.load(ARGV[0]);
        bundle.lookup_data('/local/winbar/art/1f600.rgba', 0);
    """, EXTENSIONS / 'taskbar/express.gresource'], check=True)
    for name in UUIDS.keys() & locations(options).keys():
        meta = json.loads((EXTENSIONS / name / 'metadata.json').read_text())
        if meta['uuid'] != UUIDS[name] or '51' not in meta['shell-version']:
            raise ValueError(f'{name} 的 metadata.json 与安装目标不符')
        subprocess.run(['glib-compile-schemas', '--strict', '--dry-run',
                        EXTENSIONS / name / 'schemas'], check=True)


def build_extension(name, dest, *, appearance=False, compat50=False):
    source = EXTENSIONS / name
    for path in source.rglob('*'):
        if path.is_symlink():
            raise ValueError(f'扩展源码中包含软链接 {path}')
        if not path.is_file():
            continue
        rel = path.relative_to(source)
        if path.suffix == '.po':
            domain = 'ding' if name == 'ding' else 'gnome-shell-extensions-kimpanel'
            mo = dest / 'locale' / path.stem / 'LC_MESSAGES' / (domain + '.mo')
            mo.parent.mkdir(parents=True, exist_ok=True)
            subprocess.run(['msgfmt', path, '-o', mo], check=True)
        elif (path.suffix in {'.js', '.css', '.svg', '.xml', '.theme'}
              or path.name in {'metadata.json', 'express.gresource', 'COPYING',
                               'Fluent-System-Icons-LICENSE', 'LICENSE-fluent', 'LICENSE-unicode'}):
            (dest / rel).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy(path, dest / rel)
    if compat50:
        path = dest / 'metadata.json'
        meta = json.loads(path.read_text())
        meta['shell-version'] = ['50', '51']
        path.write_text(json.dumps(meta, ensure_ascii=False, indent=2) + '\n')
    if name == 'taskbar' and appearance:
        themes.write_defaults(dest / 'schemas')
    subprocess.run(['glib-compile-schemas', '--strict', dest / 'schemas'], check=True)


def build(stage, paths, offline, *, compat50=False):
    target = Path(os.environ.get('CARGO_TARGET_DIR') or ROOT / 'target').absolute()
    for crate in ['winbar', 'task-manager']:
        command = ['cargo', 'build', '--locked', '--release', '--target-dir', target,
                   '--manifest-path', NATIVE / crate / 'Cargo.toml']
        if offline:
            command.append('--offline')
        subprocess.run(command, check=True)
    for name in UUIDS.keys() & paths.keys():
        build_extension(name, stage / name, appearance='Win11' in paths, compat50=compat50)
    for binary in BINS:
        shutil.copy(target / 'release' / binary, stage / 'taskbar' / binary)
    shutil.copyfile(ROOT / 'LICENSE', stage / 'taskbar/COPYING')
    shutil.copyfile(NATIVE / 'task-manager/taskmanager.svg', stage / 'icon')
    directory = str(paths['taskbar'])
    if any(c in directory for c in '\r\n\t"\\`$%'):
        raise ValueError('XDG_DATA_HOME 含启动器不支持的特殊字符')
    for app in APPS:
        template = 'local.winbar.Snip.desktop' if app == 'Snip' else app + '.desktop.in'
        text = (ASSETS / 'launchers' / template).read_text().replace('@DIR@', directory)
        (stage / app).write_text(text)
    if 'ding' in paths:
        shutil.copy(target / 'release/winbar-desktop', stage / 'ding/app/')
        # ZIP extractors may drop the executable bit on the two GJS entry points.
        for entry in ('ding.js', 'createThumbnail.js'):
            (stage / 'ding/app' / entry).chmod(0o755)
    if 'module' in paths:
        for script, name, binary, addon in [('express', 'winexpress', 'module', 'addon'),
                                            ('anchor', 'pinyinanchor', 'anchor', 'anchor_addon')]:
            subprocess.run(['bash', NATIVE / f'fcitx5/compile-{script}.sh', stage], check=True)
            (stage / f'.local/lib/fcitx5/lib{name}.so').rename(stage / binary)
            (stage / f'.local/share/fcitx5/addon/{name}.conf').rename(stage / addon)
        for skin in input_profile.SKINS:
            shutil.copytree(ASSETS / 'fcitx5' / skin, stage / skin)
            shutil.copyfile(ASSETS / 'fcitx5/LICENSE', stage / skin / 'LICENSE')
        lib = subprocess.check_output(['pkg-config', '--variable=libdir', 'Fcitx5Core'],
                                      env={**os.environ, 'PKG_CONFIG_SYSROOT_DIR': '/'}, text=True).strip()
        (stage / 'input_env').write_text(input_profile.environment(Path(lib)))
    if 'gtk3' in paths:
        for v in ('3', '4'):
            shutil.copyfile(ASSETS / f'styles/gtk{v}.css', stage / ('gtk' + v))
            (stage / ('lights' + v)).mkdir()
            for icon in (ASSETS / 'styles').glob('*.svg'):
                shutil.copyfile(icon, stage / ('lights' + v) / icon.name)
    if 'Win11' in paths:
        themes.build(stage)


def fingerprint(root, *, theme=False):
    """Cover directory contents, names, empty directories and permissions."""
    digest = hashlib.sha256()
    for p in [root, *sorted(root.rglob('*'))] if root.is_dir() else [root]:
        if theme and p != root and p.is_symlink():
            # Fingerprint the alias itself. Never read a user-modified link target.
            digest.update(os.fsencode(p.relative_to(root)) + b'\0link\0' + os.fsencode(os.readlink(p)) + b'\0')
            continue
        if p.is_symlink() or not (p.is_dir() or p.is_file()):
            raise ValueError(f'保留软链接或特殊文件 {p}')
        digest.update(os.fsencode(p.relative_to(root)) + b'\0')
        digest.update(str(p.stat().st_mode).encode() + b'\0')
        if p.is_file():
            digest.update(hashlib.sha256(p.read_bytes()).digest())
    return digest.hexdigest()


def verify(paths, previous):
    conflicts = []
    for name, path in paths.items():
        if path.resolve() != path or path.is_symlink():
            conflicts.append(f'目录或文件为软链接 {path}')
        elif name in previous and previous[name]['path'] != str(path):
            conflicts.append(f'安装路径已改变 {path}，请恢复原来的 XDG 环境')
        elif path.exists():
            if name not in previous:
                conflicts.append(f'已存在且不属于本安装程序 {path}')
            elif fingerprint(path, theme=name in themes.PACKS) != previous[name]['sha256']:
                conflicts.append(f'安装后被修改 {path}')
    if conflicts:
        raise ValueError('\n'.join(conflicts) + '\n已停止，未覆盖任何文件。请参见 docs/INSTALL.md。')


def extension_migration(paths, previous, *, uninstall=False):
    """Accept only the two exact old paths. Verify them like all managed files."""
    retired = {}
    for key, uuid in UPSTREAM.items():
        if key not in previous:
            continue
        old = paths[key].with_name(uuid)
        if previous[key]['path'] != str(old):
            continue
        if uninstall:
            paths[key] = old
        else:
            retired[key] = old
    return retired


def deploy(paths, stage, apply_settings=None, edits=None, retired=()):
    """Rename within each destination filesystem and undo changes on failure."""
    saved = []
    placed = set()
    retire = object()
    try:
        edits = edits or {}
        pending = [*paths.items(), *((None, path) for path in edits)]
        pending.extend((retire, path) for path in retired)
        for key, dest in pending:
            if key is None:
                before, after = edits[dest]
                if dest.resolve() != dest or (dest.read_bytes() if dest.exists() else None) != before:
                    raise ValueError(f'部署时配置发生变化 {dest}')
                remove = after is None
            else:
                remove = stage is None or key is retire
            if remove and not dest.exists():
                continue
            dest.parent.mkdir(parents=True, exist_ok=True)
            temp = Path(tempfile.mkdtemp(prefix='.GWINOME-', dir=dest.parent))
            saved.append((dest, temp))
            if not remove and key is None:
                (temp / 'new').write_bytes(after)
                (temp / 'new').chmod(dest.stat().st_mode & 0o777 if dest.exists() else 0o600)
            elif not remove:
                src = stage / key
                if src.is_dir():
                    shutil.copytree(src, temp / 'new', symlinks=key in themes.PACKS)
                else:
                    shutil.copy2(src, temp / 'new')
            if dest.exists():
                dest.rename(temp / 'old')
            if not remove:
                (temp / 'new').rename(dest)
                placed.add(dest)
        if apply_settings:
            apply_settings()
    except BaseException:
        for dest, temp in reversed(saved):
            if (temp / 'old').exists():
                if dest.exists():
                    dest.rename(temp / 'discard')
                (temp / 'old').rename(dest)
            elif dest in placed and dest.exists():
                dest.rename(temp / 'discard')
            shutil.rmtree(temp)
        raise
    for _, temp in saved:
        shutil.rmtree(temp)


def install(args, receipt):
    previous = {}
    appearance = None
    inputs = None
    layout = None
    legacy = False
    options = {name for name in OPTIONS if getattr(args, 'with_' + name)}
    if args.all or {'gtk', 'desktop', 'fcitx'} <= options:
        options = OPTIONS.copy()
    if 'themes' in options:
        options.add('gtk')
    if receipt.exists():
        data = json.loads(receipt.read_text())
        installed = set(data['options'])
        previous = data['files']
        legacy = data['version'] == 1
        if (data['version'] not in (1, 2) or not installed <= OPTIONS
                or set(previous) != set(locations(installed, legacy=legacy))):
            raise ValueError(f'无法识别安装清单 {receipt}')
        if 'fcitx' in installed and not legacy:
            inputs = data['input']
            if inputs['path'] != str(xdg('CONFIG', '.config') / 'fcitx5'):
                raise ValueError('输入法配置目录已改变，请恢复原来的 XDG 环境')
        if 'themes' in installed:
            layout = data.get('layout')
            appearance = data.get('appearance')
            themes.validate(appearance)
        options |= installed
    elif args.uninstall:
        print('没有找到本脚本的安装清单，未移除任何文件。')
        return

    if args.verify_appearance:
        if appearance is None:
            raise ValueError('尚未安装主题组件，请使用 --with-themes 或全选安装')
        paths = locations(options)
        keys = [*themes.PACKS, 'gtk3', 'gtk4', 'lights3', 'lights4']
        extension_migration(paths, previous, uninstall=True)
        keys.extend(k for k in ('taskbar', 'ding', 'kimpanel', 'module', 'addon', 'anchor',
                                'anchor_addon', 'input_env', *input_profile.SKINS)
                    if k in paths)
        verify({k: paths[k] for k in keys}, previous)
        missing = [k for k in keys if not paths[k].exists()]
        if missing:
            raise ValueError('主题文件缺失 ' + ', '.join(missing))
        themes.report(paths['taskbar'] / 'schemas')
        return

    paths = locations(options, legacy=legacy and args.uninstall)
    retired = extension_migration(paths, previous, uninstall=args.uninstall)

    def preflight():
        verify(retired, previous)
        verify(paths, {k: v for k, v in previous.items() if k not in retired})

    if not (args.check or args.deps_only or args.print_deps):
        preflight()
    if args.uninstall:
        restore = (lambda: themes.restore(appearance)) if appearance is not None else None
        edits = input_profile.prepare(xdg('CONFIG', '.config') / 'fcitx5', inputs)[0] if inputs else {}
        if layout:
            edits.update(input_profile.window_buttons(xdg('CONFIG', '.config'), layout)[0])
        deploy({**paths, 'receipt': receipt}, None, restore, edits)
        print('已卸载本脚本安装的文件，保留个人设置与历史记录。请注销后重新登录。')
        return

    shell = dependencies.prepare(options, auto=not (args.check or args.skip_deps or args.offline),
                                 preview=args.print_deps, compat50=args.compat_50)
    if args.print_deps:
        return
    print('依赖检查通过。')
    if args.deps_only:
        return
    check_sources(options)
    print('资源与 schema 检查通过。目标目录', paths['taskbar'])
    if args.check:
        return

    with tempfile.TemporaryDirectory(prefix='GWINOME-') as folder:
        stage = Path(folder)
        build(stage, paths, args.offline, compat50=shell == '50')
        files = {key: {'path': str(path), 'sha256': fingerprint(stage / key, theme=key in themes.PACKS)}
                 for key, path in paths.items()}
        record = {'version': 2, 'options': sorted(options), 'files': files}
        edits = {}
        if 'fcitx' in options:
            if inputs is None:
                edits, inputs = input_profile.prepare(xdg('CONFIG', '.config') / 'fcitx5')
            record['input'] = inputs
        apply_settings = None
        if 'themes' in options:
            if appearance is None:
                appearance = themes.settings()['user']
                themes.validate(appearance)
                apply_settings = lambda: themes.apply(appearance, themes.PROFILE)
            if layout is None:
                overrides, layout = input_profile.window_buttons(xdg('CONFIG', '.config'))
                edits.update(overrides)
            record['layout'] = layout
            record['appearance'] = appearance
        (stage / 'receipt').write_text(json.dumps(record, indent=2) + '\n')
        preflight()
        deploy({**paths, 'receipt': receipt}, stage, apply_settings, edits, retired.values())
    print('安装完成。保存工作并注销，重新登录后执行')
    for name in ('ding', 'kimpanel', 'taskbar'):
        if name in paths:
            if name in UPSTREAM:
                print(f'如已启用 {UPSTREAM[name]}，请先停用，避免两份扩展同时接管。')
            print('gnome-extensions enable', UUIDS[name])
    if 'themes' in options:
        print('./install.sh --verify-appearance')


def main():
    parser = argparse.ArgumentParser(prog='./install.sh', description='为当前用户构建并安装 GWINOME，不自动启用扩展。')
    group = parser.add_mutually_exclusive_group()
    group.add_argument('--check', action='store_true', help='只检查依赖和 schema')
    group.add_argument('--verify-appearance', action='store_true', help='只读核对已安装主题和 GNOME 外观偏好')
    group.add_argument('--uninstall', action='store_true', help='仅移除本脚本安装的文件')
    group.add_argument('--print-deps', action='store_true', help='显示当前发行版的完整依赖命令')
    group.add_argument('--deps-only', action='store_true', help='只安装和检查系统依赖')
    parser.add_argument('--skip-deps', action='store_true', help='检查依赖，禁止调用包管理器')
    parser.add_argument('--offline', action='store_true', help='禁止安装系统包，Cargo 仅使用本地缓存')
    parser.add_argument('--compat-50', action='store_true', help='显式启用 GNOME Shell 50 兼容安装，默认仍要求 51')
    parser.add_argument('--all', action='store_true', help='全选脚本组件，含图标、光标、GTK 和外观偏好')
    parser.add_argument('--with-themes', action='store_true', help='安装并应用 Win11 图标、Mac-Static 光标和 adw-gtk3，包含 --with-gtk')
    parser.add_argument('--with-gtk', action='store_true', help='安装 GTK 3/4 样式')
    parser.add_argument('--with-desktop', action='store_true', help='安装 DING 桌面图标扩展')
    parser.add_argument('--with-fcitx', action='store_true', help='应用拼音预设，安装候选框定位、Kimpanel 和表情输入模块')
    args = parser.parse_args()
    if sys.version_info < (3, 10):
        raise ValueError('请使用 Python 3.10 或更高版本')
    if args.deps_only and (args.skip_deps or args.offline):
        parser.error('--deps-only 不能与 --skip-deps 或 --offline 组合')
    if (args.uninstall or args.verify_appearance) and (args.all or any(getattr(args, 'with_' + key) for key in OPTIONS)):
        parser.error('卸载或验证已安装主题时，请勿附带组件选项')
    if sys.platform != 'linux' or os.geteuid() == 0:
        raise ValueError('仅限 Linux 普通用户，请勿使用 sudo。')
    receipt = xdg('STATE', '.local/state') / 'win11Theme/install.json'
    if receipt.is_symlink() or receipt.resolve() != receipt:
        raise ValueError('安装清单路径包含软链接')
    if args.check or args.verify_appearance or args.print_deps or args.deps_only or (args.uninstall and not receipt.exists()):
        install(args, receipt)
        return
    receipt.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    fd = os.open(receipt.parent, os.O_DIRECTORY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        install(args, receipt)
    finally:
        os.close(fd)


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, KeyError, TypeError, subprocess.CalledProcessError) as exc:
        sys.exit(f'GWINOME 安装程序停止。{exc}')
