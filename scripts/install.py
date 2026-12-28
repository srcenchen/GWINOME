# SPDX-License-Identifier: GPL-3.0-only
"""Per-user build, installation and removal. Never change the live Shell session."""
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
    from . import dependencies
else:
    import dependencies

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / 'src'
EXTENSIONS = SRC / 'extensions'
NATIVE = SRC / 'native'
ASSETS = SRC / 'assets'
HOME = Path.home()
UUIDS = {'taskbar': 'taskbar-start@local', 'ding': 'ding@rastersoft.com',
         'kimpanel': 'kimpanel@kde.org'}
BINS = ['winbar', 'winbar-settings', 'winbar-run', 'winbar-project', 'winbar-manager']
APPS = ['Run', 'TaskbarSettings', 'TaskManager', 'Snip']
OPTIONS = {'gtk', 'desktop', 'fcitx'}


def xdg(key, default):
    path = Path(os.environ.get(f'XDG_{key}_HOME') or HOME / default)
    if not path.is_absolute() or '..' in path.parts:
        raise ValueError(f'XDG_{key}_HOME 必须是绝对路径')
    return path


def locations(options):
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
    if 'fcitx' in options:
        paths.update(kimpanel=ext / UUIDS['kimpanel'],
                     module=HOME / '.local/lib/fcitx5/libwinexpress.so',
                     addon=data / 'fcitx5/addon/winexpress.conf')
    return paths


def check_sources(options):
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


def build_extension(name, dest):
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
    subprocess.run(['glib-compile-schemas', '--strict', dest / 'schemas'], check=True)


def build(stage, paths, offline):
    target = Path(os.environ.get('CARGO_TARGET_DIR') or ROOT / 'target').absolute()
    for crate in ['winbar', 'task-manager']:
        command = ['cargo', 'build', '--locked', '--release', '--target-dir', target,
                   '--manifest-path', NATIVE / crate / 'Cargo.toml']
        if offline:
            command.append('--offline')
        subprocess.run(command, check=True)
    for name in UUIDS.keys() & paths.keys():
        build_extension(name, stage / name)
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
        subprocess.run(['bash', NATIVE / 'fcitx5/compile-express.sh', stage], check=True)
        (stage / '.local/lib/fcitx5/libwinexpress.so').rename(stage / 'module')
        (stage / '.local/share/fcitx5/addon/winexpress.conf').rename(stage / 'addon')
    if 'gtk3' in paths:
        for v in ('3', '4'):
            shutil.copyfile(ASSETS / f'styles/gtk{v}.css', stage / ('gtk' + v))
            (stage / ('lights' + v)).mkdir()
            for icon in (ASSETS / 'styles').glob('*.svg'):
                shutil.copyfile(icon, stage / ('lights' + v) / icon.name)


def fingerprint(root):
    """Cover directory contents, names, empty directories and permissions."""
    digest = hashlib.sha256()
    for p in [root, *sorted(root.rglob('*'))] if root.is_dir() else [root]:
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
            elif fingerprint(path) != previous[name]['sha256']:
                conflicts.append(f'安装后被修改 {path}')
    if conflicts:
        raise ValueError('\n'.join(conflicts) + '\n已停止，未覆盖任何文件。请参见 docs/INSTALL.md。')


def deploy(paths, stage):
    """Rename within each destination filesystem and undo changes on failure."""
    saved = []
    placed = set()
    try:
        for key, dest in paths.items():
            if stage is None and not dest.exists():
                continue
            dest.parent.mkdir(parents=True, exist_ok=True)
            temp = Path(tempfile.mkdtemp(prefix='.GWINOME-', dir=dest.parent))
            saved.append((dest, temp))
            if stage is not None:
                src = stage / key
                copy = shutil.copytree if src.is_dir() else shutil.copy2
                copy(src, temp / 'new')
            if dest.exists():
                dest.rename(temp / 'old')
            if stage is not None:
                (temp / 'new').rename(dest)
                placed.add(dest)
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
    options = {name for name in OPTIONS if getattr(args, 'with_' + name)}
    if receipt.exists():
        data = json.loads(receipt.read_text())
        installed = set(data['options'])
        previous = data['files']
        if (data['version'] != 1 or not installed <= OPTIONS
                or set(previous) != set(locations(installed))):
            raise ValueError(f'无法识别安装清单 {receipt}')
        options |= installed
    elif args.uninstall:
        print('没有找到本脚本的安装清单，未移除任何文件。')
        return

    paths = locations(options)
    if not (args.check or args.deps_only or args.print_deps):
        verify(paths, previous)
    if args.uninstall:
        deploy({**paths, 'receipt': receipt}, None)
        print('已卸载本脚本安装的文件，保留个人设置与历史记录。请注销后重新登录。')
        return

    dependencies.prepare(options, auto=not (args.check or args.skip_deps or args.offline),
                         preview=args.print_deps)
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
        build(stage, paths, args.offline)
        files = {key: {'path': str(path), 'sha256': fingerprint(stage / key)}
                 for key, path in paths.items()}
        (stage / 'receipt').write_text(json.dumps(
            {'version': 1, 'options': sorted(options), 'files': files}, indent=2) + '\n')
        verify(paths, previous)
        deploy({**paths, 'receipt': receipt}, stage)
    print('安装完成。保存工作并注销，重新登录后执行')
    for name in ('ding', 'kimpanel', 'taskbar'):
        if name in paths:
            print('gnome-extensions enable', UUIDS[name])


def main():
    parser = argparse.ArgumentParser(prog='./install.sh', description='为当前用户构建并安装 GWINOME，不自动启用扩展。')
    group = parser.add_mutually_exclusive_group()
    group.add_argument('--check', action='store_true', help='只检查依赖和 schema')
    group.add_argument('--uninstall', action='store_true', help='仅移除本脚本安装的文件')
    group.add_argument('--print-deps', action='store_true', help='显示当前发行版的完整依赖命令')
    group.add_argument('--deps-only', action='store_true', help='只安装和检查系统依赖')
    parser.add_argument('--skip-deps', action='store_true', help='检查依赖，禁止调用包管理器')
    parser.add_argument('--offline', action='store_true', help='禁止安装系统包，Cargo 仅使用本地缓存')
    parser.add_argument('--with-gtk', action='store_true', help='安装 GTK 3/4 样式')
    parser.add_argument('--with-desktop', action='store_true', help='安装 DING 桌面图标扩展')
    parser.add_argument('--with-fcitx', action='store_true', help='安装 Kimpanel 和 Fcitx 5 表情输入模块')
    args = parser.parse_args()
    if sys.version_info < (3, 10):
        raise ValueError('请使用 Python 3.10 或更高版本')
    if args.deps_only and (args.skip_deps or args.offline):
        parser.error('--deps-only 不能与 --skip-deps 或 --offline 组合')
    if args.uninstall and any(getattr(args, 'with_' + key) for key in OPTIONS):
        parser.error('--uninstall 会移除所有已安装组件，请勿附带组件选项')
    if sys.platform != 'linux' or os.geteuid() == 0:
        raise ValueError('仅限 Linux 普通用户，请勿使用 sudo。')
    receipt = xdg('STATE', '.local/state') / 'win11Theme/install.json'
    if receipt.is_symlink() or receipt.resolve() != receipt:
        raise ValueError('安装清单路径包含软链接')
    if args.check or args.print_deps or args.deps_only or (args.uninstall and not receipt.exists()):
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
