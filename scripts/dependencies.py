# SPDX-License-Identifier: GPL-3.0-only
"""Resolve system dependencies by capability, then re-check the actual tools."""
from pathlib import Path
import platform
import re
import shlex
import shutil
import subprocess


INSTALL = {
    'pacman': ['pacman', '-S', '--needed'],
    'apt-get': ['apt-get', 'install'],
    'dnf': ['dnf', 'install'],
    'zypper': ['zypper', 'install'],
}

# A capability can require several packages, e.g. Fcitx headers and modules.
PACKAGES = {
    'pacman': {
        'cc': 'gcc', 'pkg-config': 'pkgconf', 'rustc': 'rust', 'cargo': 'rust',
        'glib': 'glib2', 'gtk4': 'gtk4', 'pixbuf': 'gdk-pixbuf2', 'svg': 'glycin',
        'gnome-extensions': 'gnome-shell', 'gjs': 'gjs', 'gtk-launch': 'gtk3', 'GnomeBluetooth': 'gnome-bluetooth-3.0',
        'NM': 'libnm', 'AccountsService': 'accountsservice', 'Graphene': 'graphene',
        'Atk': 'at-spi2-core', 'msgfmt': 'gettext', 'Gtk': 'gtk4',
        'Adw': 'libadwaita', 'GnomeDesktop': 'gnome-desktop-4', 'nautilus': 'nautilus',
        'pinyin': 'fcitx5-chinese-addons', 'g++': 'gcc', 'fcitx5': 'fcitx5', 'fcitx-dev': 'fcitx5',
    },
    'apt-get': {
        'cc': 'build-essential', 'pkg-config': 'pkg-config', 'rustc': 'rustc', 'cargo': 'cargo',
        'glib': 'libglib2.0-bin libglib2.0-dev gir1.2-glib-2.0', 'gtk4': 'libgtk-4-dev',
        'pixbuf': 'libgdk-pixbuf-2.0-dev gir1.2-gdkpixbuf-2.0', 'svg': 'glycin-loaders',
        'gnome-extensions': 'gnome-shell', 'gjs': 'gjs', 'gtk-launch': 'libgtk-3-bin', 'GnomeBluetooth': 'gir1.2-gnomebluetooth-3.0',
        'NM': 'gir1.2-nm-1.0', 'AccountsService': 'gir1.2-accountsservice-1.0',
        'Graphene': 'gir1.2-graphene-1.0', 'Atk': 'gir1.2-atk-1.0',
        'msgfmt': 'gettext', 'Gtk': 'gir1.2-gtk-4.0', 'Adw': 'gir1.2-adw-1',
        'GnomeDesktop': 'gir1.2-gnomedesktop-4.0', 'nautilus': 'nautilus',
        'pinyin': 'fcitx5-pinyin', 'g++': 'g++', 'fcitx5': 'fcitx5', 'fcitx-dev': 'libfcitx5core-dev fcitx5-modules-dev',
    },
    'dnf': {
        'cc': 'gcc', 'pkg-config': 'pkgconf-pkg-config', 'rustc': 'rust', 'cargo': 'cargo',
        'glib': 'glib2 glib2-devel', 'gtk4': 'gtk4-devel', 'pixbuf': 'gdk-pixbuf2-devel',
        'svg': 'glycin-loaders', 'gnome-extensions': 'gnome-shell', 'gjs': 'gjs', 'gtk-launch': 'gtk3',
        'GnomeBluetooth': 'gnome-bluetooth-libs', 'NM': 'NetworkManager-libnm',
        'AccountsService': 'accountsservice-libs', 'Graphene': 'graphene', 'Atk': 'atk',
        'msgfmt': 'gettext', 'Gtk': 'gtk4', 'Adw': 'libadwaita',
        'GnomeDesktop': 'gnome-desktop4', 'nautilus': 'nautilus',
        'pinyin': 'fcitx5-chinese-addons', 'g++': 'gcc-c++', 'fcitx5': 'fcitx5', 'fcitx-dev': 'fcitx5-devel',
    },
    'zypper': {
        'cc': 'gcc', 'pkg-config': 'pkgconf-pkg-config', 'rustc': 'rust', 'cargo': 'cargo',
        'glib': 'glib2-tools glib2-devel typelib-1_0-Gio-2_0 typelib-1_0-GLibUnix-2_0',
        'gtk4': 'gtk4-devel',
        'pixbuf': 'gdk-pixbuf-devel typelib-1_0-GdkPixbuf-2_0', 'svg': 'glycin-loaders',
        'gnome-extensions': 'gnome-extensions', 'gjs': 'gjs', 'gtk-launch': 'gtk3-tools',
        'GnomeBluetooth': 'typelib-1_0-GnomeBluetooth-3_0', 'NM': 'typelib-1_0-NM-1_0',
        'AccountsService': 'typelib-1_0-AccountsService-1_0', 'Graphene': 'typelib-1_0-Graphene-1_0',
        'Atk': 'typelib-1_0-Atk-1_0', 'msgfmt': 'gettext-tools', 'Gtk': 'typelib-1_0-Gtk-4_0',
        'Adw': 'typelib-1_0-Adw-1', 'GnomeDesktop': 'typelib-1_0-GnomeDesktop-4_0',
        'nautilus': 'nautilus', 'pinyin': 'fcitx5-chinese-addons', 'g++': 'gcc-c++', 'fcitx5': 'fcitx5', 'fcitx-dev': 'fcitx5-devel',
    },
}


def manager_for(release, ostree=False):
    distro = release.get('ID', '').lower()
    variant = release.get('VARIANT_ID', '').lower()
    if (ostree or variant in {'silverblue', 'kinoite', 'coreos', 'onyx', 'sericea', 'sway-atomic'}
            or distro in {'opensuse-microos', 'opensuse-aeon', 'opensuse-kalpa', 'aeon', 'kalpa',
                          'steamos', 'nixos', 'gentoo', 'rhel', 'centos', 'almalinux', 'rocky'}):
        return None
    for name in [distro, *release.get('ID_LIKE', '').lower().split()]:
        if name in {'arch', 'cachyos', 'endeavouros', 'manjaro'}:
            return 'pacman'
        if name in {'debian', 'ubuntu', 'linuxmint', 'pop'}:
            return 'apt-get'
        if name == 'fedora':
            return 'dnf'
        if name in {'opensuse-tumbleweed', 'opensuse', 'suse'}:
            return 'zypper'
    return None


def detect():
    try:
        release = platform.freedesktop_os_release()
    except OSError:
        release = {}
    manager = manager_for(release, Path('/run/ostree-booted').exists())
    label = release.get('PRETTY_NAME') or release.get('ID', '未知 Linux')
    print(f'检测到 {label}，依赖管理方式为 {manager or "手动安装"}。')
    return manager


def requirements(options):
    tools = {cmd: cmd for cmd in ('cc', 'pkg-config', 'rustc', 'cargo', 'gjs',
                                   'gnome-extensions', 'gtk-launch')}
    tools.update({'glib-compile-schemas': 'glib', 'gdbus': 'glib'})
    libraries = {'gtk4 >= 4.12': 'gtk4', 'gdk-pixbuf-2.0': 'pixbuf', 'glib-2.0': 'glib'}
    types = {'GnomeBluetooth': 'GnomeBluetooth', 'NM': 'NM', 'AccountsService': 'AccountsService',
             'GdkPixbuf': 'pixbuf', 'Graphene': 'Graphene', 'GioUnix': 'glib', 'Atk': 'Atk'}
    if options & {'desktop', 'fcitx'}:
        tools['msgfmt'] = 'msgfmt'
    if 'desktop' in options:
        tools['nautilus'] = 'nautilus'
        types.update({'Gtk': 'Gtk', 'Adw': 'Adw', 'GnomeDesktop': 'GnomeDesktop',
                      'GdkWayland': 'Gtk', 'GLibUnix': 'glib'})
    if 'fcitx' in options:
        tools.update({'g++': 'g++', 'fcitx5': 'fcitx5'})
        libraries.update({'Fcitx5Core >= 5.1': 'fcitx-dev', 'Fcitx5Module': 'fcitx-dev'})
    return tools, libraries, types


def command(manager, capabilities):
    packages = PACKAGES[manager]
    names = [name for key in packages if key in capabilities for name in packages[key].split()]
    return ['sudo', *INSTALL[manager], *dict.fromkeys(names)]


GI_PROBE = """
    imports.gi.versions.GnomeBluetooth = '3.0';
    imports.gi.versions.Gtk = '4.0';
    imports.gi.versions.GnomeDesktop = '4.0';
    for (const name of ARGV) {
        try { void imports.gi[name]; } catch (e) { print(name); }
    }
    try {
        if (!imports.gi.GdkPixbuf.Pixbuf.get_formats().some(f => f.get_name() === 'svg'))
            print('svg');
    } catch (e) { print('svg'); }
"""


def missing(options):
    tools, libraries, types = requirements(options)
    gaps = {name: key for name, key in tools.items() if not shutil.which(name)}
    if 'fcitx' in options and not Path('/usr/share/fcitx5/inputmethod/pinyin.conf').is_file():
        gaps['Fcitx 5 拼音'] = 'pinyin'
    for spec, key in libraries.items():
        if 'pkg-config' in gaps or subprocess.run(['pkg-config', '--exists', spec]).returncode:
            gaps[spec] = key
    providers = {**types, 'svg': 'svg'}
    if 'gjs' in gaps:
        gaps.update(providers)
    else:
        output = subprocess.check_output(['gjs', '-c', GI_PROBE, *types], text=True)
        for name in output.splitlines():
            gaps[name] = providers[name]
    return gaps


def check_shell(compat50=False):
    if not shutil.which('gnome-shell'):
        raise ValueError('请先准备 GNOME Shell 51。')
    shell = subprocess.check_output(['gnome-shell', '--version'], text=True).strip()
    print(shell)
    version = re.search(r'\b(\d+)(?:\.\d+)*$', shell)
    if not version or version[1] not in (('50', '51') if compat50 else ('51',)):
        raise ValueError('默认支持 GNOME Shell 51。Shell 50.1 可使用 --compat-50 进行兼容安装。')
    return version[1]


def prepare(options, *, auto, preview=False, compat50=False):
    manager = detect()
    if preview:
        if not manager:
            raise ValueError('该系统请按 docs/INSTALL.md 手动准备依赖。')
        capabilities = {key for group in requirements(options) for key in group.values()}
        print('所选组件的完整依赖命令（仅显示）')
        if 'fcitx' in options:
            capabilities.add('pinyin')
        print(shlex.join(command(manager, capabilities | {'svg'})))
        return

    shell = check_shell(compat50)
    gaps = missing(options)
    if gaps:
        print('缺少或版本不符的依赖', ', '.join(gaps))
        if not manager:
            raise ValueError('该系统请按 docs/INSTALL.md 手动准备依赖。')
        argv = command(manager, set(gaps.values()))
        print(shlex.join(argv), flush=True)
        if not auto:
            raise ValueError('未安装系统包。请手动补齐，或运行 ./install.sh --deps-only 并附上相同组件选项。')
        if not shutil.which(manager) or not shutil.which('sudo'):
            raise ValueError('找不到 sudo 或对应包管理器，请手动安装上述依赖。')
        subprocess.run(argv, check=True)
        shell = check_shell(compat50)
        gaps = missing(options)
        if gaps:
            raise ValueError('安装后仍缺少或版本不符，请检查软件源和 PATH。' + ', '.join(gaps))

    rust = subprocess.check_output(['rustc', '--version'], text=True).strip()
    print(rust)
    if tuple(map(int, rust.split()[1].split('.')[:2])) < (1, 88):
        raise ValueError('项目使用 let 链，需要 rustc 1.88 或更高版本。请更新当前工具链。')
    return shell
