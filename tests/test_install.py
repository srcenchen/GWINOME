# SPDX-License-Identifier: GPL-3.0-only
"""No package manager, build, or live desktop is used by these tests."""
from contextlib import ExitStack, redirect_stdout
from io import StringIO
from pathlib import Path
import json
import re
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from scripts import dependencies as deps, install


class DistributionTests(unittest.TestCase):
    def test_ids_and_derivatives(self):
        for manager, ids in {
            'pacman': ('arch', 'cachyos', 'manjaro', 'endeavouros'),
            'apt-get': ('debian', 'ubuntu', 'linuxmint', 'pop'),
            'dnf': ('fedora',),
            'zypper': ('opensuse-tumbleweed',),
        }.items():
            for distro in ids:
                with self.subTest(distro=distro):
                    self.assertEqual(deps.manager_for({'ID': distro}), manager)
        self.assertEqual(deps.manager_for({'ID': 'derivative', 'ID_LIKE': 'other ubuntu debian'}), 'apt-get')
        self.assertEqual(deps.manager_for({'ID': 'arch', 'ID_LIKE': 'debian'}), 'pacman')

    def test_no_guessing_for_unsupported_or_immutable_systems(self):
        for release in ({}, {'ID': 'nixos'}, {'ID': 'fedora', 'VARIANT_ID': 'silverblue'},
                        {'ID': 'opensuse-microos', 'ID_LIKE': 'suse'},
                        {'ID': 'steamos', 'ID_LIKE': 'arch'}, {'ID': 'rocky', 'ID_LIKE': 'rhel fedora'}):
            self.assertIsNone(deps.manager_for(release))
        self.assertIsNone(deps.manager_for({'ID': 'fedora'}, ostree=True))

    def test_package_lists_and_optional_components(self):
        for manager, gtk, desktop, module in [
            ('pacman', 'gtk4', 'gnome-desktop-4', 'fcitx5'),
            ('apt-get', 'libgtk-4-dev', 'gir1.2-gnomedesktop-4.0', 'fcitx5-modules-dev'),
            ('dnf', 'gtk4-devel', 'gnome-desktop4', 'fcitx5-devel'),
            ('zypper', 'gtk4-devel', 'typelib-1_0-GnomeDesktop-4_0', 'fcitx5-devel'),
        ]:
            for options in (set(), {'desktop'}, {'fcitx'}, install.OPTIONS):
                with self.subTest(manager=manager, options=options):
                    keys = {key for group in deps.requirements(options) for key in group.values()} | {'svg'}
                    self.assertFalse(keys - deps.PACKAGES[manager].keys())
                    argv = deps.command(manager, keys)
                    self.assertEqual(argv[:2], ['sudo', manager])
                    self.assertEqual(len(set(argv)), len(argv))
                    self.assertIn(gtk, argv)
                    self.assertEqual(desktop in argv, 'desktop' in options)
                    self.assertEqual(module in argv, 'fcitx' in options)
                    self.assertNotIn('-y', argv)

    @patch('shutil.which', return_value='/usr/bin/gnome-shell')
    @patch('subprocess.check_output')
    def test_version_check_matches_only_major_51(self, output, which):
        with redirect_stdout(StringIO()):
            for version in ('50.51', '52', '151.0', 'unknown'):
                output.return_value = 'GNOME Shell ' + version
                with self.assertRaises(ValueError):
                    deps.check_shell()
            output.return_value = 'GNOME Shell 51.2'
            deps.check_shell()


class InstallerTests(unittest.TestCase):
    def setUp(self):
        contexts = ExitStack()
        self.addCleanup(contexts.close)
        self.mock = contexts.enter_context
        self.home = Path(self.mock(tempfile.TemporaryDirectory()))
        self.mock(patch.dict('os.environ', {'XDG_' + k + '_HOME': str(self.home / k)
                                            for k in ('CONFIG', 'DATA', 'STATE')}))
        self.mock(patch.object(install, 'HOME', self.home))
        self.mock(patch('os.geteuid', return_value=1000))
        self.mock(patch('shutil.which', return_value='/mock/tool'))
        self.mock(patch.object(deps, 'detect', return_value='apt-get'))
        self.mock(patch.object(deps, 'check_shell'))
        self.gaps = self.mock(patch.object(deps, 'missing', return_value={'gtk4 >= 4.12': 'gtk4'}))
        self.run = self.mock(patch('subprocess.run'))
        self.mock(patch('subprocess.check_output', return_value='rustc 1.90.0'))
        self.build = self.mock(patch.object(install, 'build'))
        self.deploy = self.mock(patch.object(install, 'deploy'))
        self.output = self.mock(redirect_stdout(StringIO()))

    def invoke(self, *args):
        with patch('sys.argv', ['install.sh', *args]):
            install.main()

    def test_read_only_modes_and_removal_do_not_install_packages(self):
        self.invoke('--print-deps', '--with-fcitx')
        self.assertIn('fcitx5-modules-dev', self.output.getvalue())
        self.invoke('--uninstall')
        self.gaps.assert_not_called()
        self.assertEqual(list(self.home.iterdir()), [])
        for opt in ('--check', '--offline', '--skip-deps'):
            with self.assertRaises(ValueError):
                self.invoke(opt)
        self.run.assert_not_called()
        self.build.assert_not_called()
        self.deploy.assert_not_called()

    def test_install_missing_only_and_recheck(self):
        self.gaps.side_effect = [{'gtk4 >= 4.12': 'gtk4'}, {}]
        self.invoke('--deps-only', '--with-desktop')
        self.run.assert_called_once_with(['sudo', 'apt-get', 'install', 'libgtk-4-dev'], check=True)
        self.assertEqual(self.gaps.call_count, 2)
        self.gaps.assert_called_with({'desktop'})
        self.build.assert_not_called()
        self.assertEqual(list(self.home.iterdir()), [])

    def test_no_elevation_if_already_satisfied(self):
        self.gaps.return_value = {}
        self.invoke('--deps-only')
        self.run.assert_not_called()

    def test_package_transaction_failure_stops_installation(self):
        self.run.side_effect = subprocess.CalledProcessError(1, 'apt-get')
        with self.assertRaises(subprocess.CalledProcessError):
            self.invoke()
        self.build.assert_not_called()
        self.deploy.assert_not_called()

    def test_still_missing_after_install_does_not_retry(self):
        with self.assertRaisesRegex(ValueError, '安装后仍缺少'):
            self.invoke()
        self.run.assert_called_once()
        self.build.assert_not_called()

    def test_unknown_distribution_only_requires_manual_setup_when_missing(self):
        with patch.object(deps, 'detect', return_value=None):
            with self.assertRaisesRegex(ValueError, '手动'):
                self.invoke('--deps-only')
            self.gaps.return_value = {}
            self.invoke('--deps-only')
        self.run.assert_not_called()

    def test_local_conflicts_stop_before_system_changes(self):
        dest = install.locations(set())['taskbar']
        dest.mkdir(parents=True)
        with self.assertRaisesRegex(ValueError, '已存在'):
            self.invoke()
        self.gaps.assert_not_called()
        self.run.assert_not_called()


class SourceLayoutTests(unittest.TestCase):
    def test_relative_imports_and_stylesheets(self):
        root = install.EXTENSIONS / 'taskbar'
        for path in root.rglob('*.js'):
            for ref in re.findall(r"""(?:from\s*|import\s*\(?\s*)['"](\..+?\.js)['"]""", path.read_text()):
                self.assertTrue((path.parent / ref).is_file(), f'{path} -> {ref}')
            for ref in re.findall(r"""get_child\(['"]([^'"]+\.css)['"]\)""", path.read_text()):
                self.assertTrue((path.parent / ref).is_file(), f'{path} -> {ref}')
        for path in root.rglob('*.css'):
            for ref in re.findall(r"""url\(['"]?([^'")]+)['"]?\)""", path.read_text()):
                self.assertTrue((path.parent / ref).is_file(), f'{path} -> {ref}')

    def test_native_display_names(self):
        for name in install.UUIDS:
            metadata = json.loads((install.EXTENSIONS / name / 'metadata.json').read_text())
            self.assertNotIn('gwinome', metadata['name'].casefold(), name)
        for template in (install.ASSETS / 'launchers').glob('*.desktop*'):
            for label in re.findall(r'^Name(?:\[[^\]]+\])?=(.*)$', template.read_text(), re.M):
                self.assertNotIn('gwinome', label.casefold(), template)

    def test_launcher_templates(self):
        for template in (install.ASSETS / 'launchers').iterdir():
            for icon in re.findall(r'^Icon=@DIR@/(.+)$', template.read_text(), re.M):
                self.assertTrue((install.EXTENSIONS / 'taskbar' / icon).is_file())
