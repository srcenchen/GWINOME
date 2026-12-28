# SPDX-License-Identifier: GPL-3.0-only
from contextlib import redirect_stdout
import io
import json
from pathlib import Path
import tarfile
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from scripts import dependencies, input_profile, install, themes


class AppearanceTest(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)

    @patch('scripts.dependencies.shutil.which', return_value='/usr/bin/gnome-shell')
    @patch('scripts.dependencies.subprocess.check_output')
    def test_opt_in_is_limited_to_shell_50(self, output, _which):
        with redirect_stdout(io.StringIO()):
            for version in ('49.9', '50.1', '51.2', '52.0', '150', 'unknown'):
                output.return_value = 'GNOME Shell ' + version
                if version in ('50.1', '51.2'):
                    self.assertEqual(dependencies.check_shell(True), version[:2])
                else:
                    with self.assertRaises(ValueError):
                        dependencies.check_shell(True)

    def test_legacy_receipt(self):
        old = install.locations({'gtk', 'desktop', 'fcitx'}, legacy=True)
        self.assertEqual(set(install.locations(install.OPTIONS)) - set(old),
                         {*themes.PACKS, *input_profile.SKINS, 'anchor', 'anchor_addon', 'input_env'})

    def test_unsafe_archive_members(self):
        for i, (name, alias) in enumerate([('../outside', ''), ('/outside', ''),
                                          ('link', '../outside'), ('link', '/etc'),
                                          ('link', 'nonexistent')]):
            archive = self.root / 'theme.tar.xz'
            with tarfile.open(archive, 'w:xz') as out:
                item = tarfile.TarInfo(name)
                if alias:
                    item.type, item.linkname = tarfile.SYMTYPE, alias
                out.addfile(item)
            with self.assertRaises(ValueError):
                themes.unpack(archive, self.root / str(i))
            self.assertFalse((self.root / 'outside').exists())

    def test_merge_input_preserves_user_edits(self):
        original = '# personal\n[Behavior]\nDefaultPageSize=5\nOther=yes\n'
        preset = input_profile.PRESETS['config']
        after, saved = input_profile.merge(original, preset)
        self.assertIn('DefaultPageSize=7', after)
        self.assertEqual(input_profile.merge(after, preset, saved)[0], original)
        edited = after.replace('DefaultPageSize=7', 'DefaultPageSize=9')
        self.assertEqual(input_profile.merge(edited, preset, saved)[0], original.replace('=5', '=9'))

    def test_layout_rollback_and_conflicts(self):
        path = self.root / 'gtk-4.0/settings.ini'
        path.parent.mkdir()
        orig = b'[Settings]\nother=1\ngtk-decoration-layout=close:\n'
        path.write_bytes(orig)
        edits, saved = input_profile.window_buttons(self.root)
        install.deploy({}, None, edits=edits)
        self.assertEqual(path.read_bytes(), b'[Settings]\nother=1\n')
        undo, _ = input_profile.window_buttons(self.root, saved)
        path.write_text('edited')
        with self.assertRaises(ValueError):
            install.deploy({}, None, edits=undo)
        self.assertEqual(path.read_text(), 'edited')
        path.write_bytes(edits[path][1])
        install.deploy({}, None, edits=undo)
        self.assertEqual(path.read_bytes(), orig)

    def test_keep_existing_input_group(self):
        p = self.root / 'profile'
        p.write_text('[Groups/0]\nDefaultIM=rime\n')
        edits, _ = input_profile.prepare(self.root)
        self.assertNotIn(p, edits)
        p.unlink()
        edits, saved = input_profile.prepare(self.root)
        self.assertIn(b'DefaultIM=pinyin', edits[p][1])
        install.deploy({}, None, edits=edits)
        rollback, _ = input_profile.prepare(self.root, json.loads(json.dumps(saved)))
        install.deploy({}, None, edits=rollback)
        self.assertFalse(p.exists())
        self.assertFalse((self.root / 'conf/pinyin.conf').exists())

    def test_extension_migration_keeps_unknown_files_and_rolls_back(self):
        old = self.root / install.UPSTREAM['kimpanel']
        old.mkdir()
        (old / 'custom.js').write_text('original')
        previous = {'kimpanel': {'path': str(old), 'sha256': install.fingerprint(old)}}
        paths = {'kimpanel': self.root / install.UUIDS['kimpanel']}
        retired = install.extension_migration(paths, previous)
        self.assertEqual(retired, {'kimpanel': old})
        install.verify(retired, previous)
        stage = self.root / 'stage'
        (stage / 'kimpanel').mkdir(parents=True)
        with self.assertRaises(RuntimeError):
            install.deploy(paths, stage, self.fail_apply, retired=retired.values())
        self.assertFalse(paths['kimpanel'].exists())
        self.assertEqual((old / 'custom.js').read_text(), 'original')
        (old / 'unrelated').touch()
        with self.assertRaises(ValueError):
            install.verify(retired, previous)
        self.assertTrue((old / 'unrelated').exists())
        self.assertFalse(install.extension_migration(paths, previous, uninstall=True))
        self.assertEqual(paths['kimpanel'], old)

    @staticmethod
    def fail_apply():
        raise RuntimeError('simulate GSettings failure')
