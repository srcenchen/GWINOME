// SPDX-License-Identifier: GPL-3.0-only
// A missing user value must be reset on removal, even if a system default changed.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const keys = JSON.parse(ARGV[0]);
const changes = JSON.parse(ARGV[1]);
const desktop = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
const windows = new Gio.Settings({schema_id: 'org.gnome.desktop.wm.preferences'});
const winbarKeys = JSON.parse(ARGV[3]);
let winbar;
if (ARGV[2]) {
    const source = Gio.SettingsSchemaSource.new_from_directory(ARGV[2], null, false);
    winbar = new Gio.Settings({settings_schema: source.lookup('org.gnome.shell.extensions.winbar', false)});
}
const schema = key => winbarKeys.includes(key) ? winbar : key === 'button-layout' ? windows : desktop;
const user = {}, effective = {};
for (const key of keys) {
    const s = schema(key);
    user[key] = s.get_user_value(key)?.deepUnpack() ?? null;
    effective[key] = s.get_value(key).deepUnpack();
}

if (Object.keys(changes).length) {
    desktop.delay();
    windows.delay();
    for (const [key, value] of Object.entries(changes)) {
        const s = schema(key);
        if (!keys.includes(key) || !s.is_writable(key))
            throw new Error(`主题偏好不可写 ${key}`);
        if (value === null)
            s.reset(key);
        else if (!s.set_value(key, new GLib.Variant(s.get_value(key).get_type_string(), value)))
            throw new Error(`无法应用主题偏好 ${key}`);
    }
    desktop.apply();
    windows.apply();
    Gio.Settings.sync();
}
print(JSON.stringify({user, effective}));
