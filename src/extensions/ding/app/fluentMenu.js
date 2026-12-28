// SPDX-License-Identifier: GPL-3.0-only
// Only the presentation lives here. The desktop owns actions, targets and permissions.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import Gdk from 'gi://Gdk?version=4.0';

const paths = {
    view: ['M3 3h5v5H3z M12 3h5v5h-5z M3 12h5v5H3z M12 12h5v5h-5z', '#126bb0'],
    sort: ['M6 3v14m-3-3 3 3 3-3M14 17V3l-3 3m3-3 3 3', '#156ab3'],
    refresh: ['M16 4v5h-5M16 9a6.5 6.5 0 1 0-.7 4.4', '#086cba'],
    new: ['M10 2.5a7.5 7.5 0 1 0 .01 0M6.5 10h7M10 6.5v7', '#1471b6'],
    monitor: ['M3 3.5h14q1 0 1 1V13q0 1-1 1H3q-1 0-1-1V4.5q0-1 1-1M10 14v3m-3 0h6', '#266baa'],
    brush: ['M8 12 15 3a1.6 1.6 0 0 1 2.3 2.2L10 14m0 0Q10 18 2 17c3-2 1-6 6-5z', '#8453aa'],
    terminal: ['M3 3.5h14q1 0 1 1v11q0 1-1 1H3q-1 0-1-1v-11q0-1 1-1M5.5 7l3 3-3 3M11 13h3'],
    more: ['M2.5 4.5h13v9h-13z M6 7.5h12V17H6z M9.5 12.5h.1m2.3 0h.1m2.3 0h.1'],
    cut: ['M8 13 15.5 2M4.5 2 12 13M6 12a2.8 2.8 0 1 0 .01 0M14 12a2.8 2.8 0 1 0 .01 0'],
    copy: ['M7 2.5h9q1 0 1 1V13q0 1-1 1H7q-1 0-1-1V3.5q0-1 1-1M3 6v10q0 1 1 1h9', '#116bb4'],
    path: ['M8.5 6 11 3.5a4 4 0 0 1 5.5 5.6l-2.7 2.5M6 8.5 3.5 11a4 4 0 0 0 5.6 5.5l2.5-2.7M7 13l6-6'],
    rename: ['M7 3h5M7 17h5M9.5 3v14M6 6H3q-1 0-1 1v6q0 1 1 1h3m7 0h4q1 0 1-1V7q0-1-1-1h-4', '#136cae'],
    trash: ['M3 5h14M8 2.5h4M5 5l.8 11q0 1 1 1h6.4q1 0 1-1L15 5M8.5 8.5v5.2M11.5 8.5v5.2'],
    info: ['M10 2.5a7.5 7.5 0 1 0 .01 0M10 9v5M10 6v.5', '#096ab7'],
    open: ['M8 4H4q-1 0-1 1v11q0 1 1 1h11q1 0 1-1v-4M9 11l8-8M11 3h6v6', '#136cae'],
};
const cache = new Map();
function icon(name) {
    if (!cache.has(name)) {
        if (!paths[name])
            return Gio.ThemedIcon.new(name);
        const [d, stroke = '#242526'] = paths[name];
        const data = new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 20 20"><path fill="none" stroke="${stroke}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" d="${d}"/></svg>`);
        cache.set(name, Gio.BytesIcon.new(new GLib.Bytes(data)));
    }
    return cache.get(name);
}

export function row(menu, label, action, image, target, accel) {
    const item = typeof action === 'string' ? Gio.MenuItem.new(label, null) : Gio.MenuItem.new_submenu(label, action);
    if (typeof action === 'string')
        item.set_action_and_target_value('app.' + action, typeof target === 'string' ? GLib.Variant.new_string(target) : target ?? null);
    if (image)
        item.set_icon(icon(image));
    if (accel)
        item.set_attribute_value('accel', GLib.Variant.new_string(accel));
    menu.append_item(item);
}

// GtkModelButton creates its own GtkImage, but normally only exposes it in
// iconic mode (which hides the text). Keep GTK's action and keyboard machinery.
function formatChildren(widget) {
    for (let w = widget.get_first_child(); w; w = w.get_next_sibling()) {
        if (w.get_css_name() === 'modelbutton') {
            for (let child = w.get_first_child(); child; child = child.get_next_sibling()) {
                if (child instanceof Gtk.Image && w.icon) {
                    if (!child._observing) {
                        child._observing = true;
                        child.connect('notify::visible', img => { if (!img.visible) img.visible = true; });
                    }
                    child.gicon = w.icon;
                    child.visible = true;
                } else if (child.get_css_name() === 'label') {
                    child.hexpand = true;
                    child.xalign = 0;
                }
            }
        }
        formatChildren(w);
    }
}

export function place(popover, x, y) {
    popover.connect('map', () => formatChildren(popover));
    popover.set_has_arrow(false);
    popover.set_halign(Gtk.Align.START);
    popover.set_position(Gtk.PositionType.BOTTOM);
    if (x !== null && y !== null)
        popover.set_pointing_to(new Gdk.Rectangle({x: Math.round(x), y: Math.round(y), width: 1, height: 1}));
}

export function reopen(previous, cb) {
    if (!previous) return;
    previous.menuPopover.popdown();
    GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
        if (previous.menuPopover.get_root())
            cb(previous);
        return GLib.SOURCE_REMOVE;
    });
}

function collect(menu, entries) {
    for (let i = 0; i < menu.get_n_items(); ++i) {
        const section = menu.get_item_link(i, 'section');
        if (section)
            collect(section, entries);
        const action = menu.get_item_attribute_value(i, 'action', null)?.deepUnpack();
        if (action?.startsWith('app.'))
            entries.set(action.slice(4), menu.get_item_attribute_value(i, 'target', null));
    }
}

export function compactMenu(standard, manager) {
    const entries = new Map();
    collect(standard, entries);
    const menu = new Gio.Menu();
    const section = () => {
        const group = new Gio.Menu();
        menu.append_section(null, group);
        return group;
    };
    const selected = manager.getCurrentSelection(false) ?? [];
    const pathsOK = selected.length > 0 && selected.every(f => !f.isSpecial && !!f.file?.get_path());
    const commands = new Gtk.Box({orientation: Gtk.Orientation.HORIZONTAL, homogeneous: true, spacing: 3});
    commands.add_css_class('desk-commands');
    if (pathsOK) {
        for (const [action, name, label] of [
            ['cut-file','cut','剪切 (Ctrl+X)'], ['copy-file','copy','复制 (Ctrl+C)'],
            ['rename-file','rename','重命名 (F2)'], ['trash-file','trash','移到回收站 (Delete)'],
        ]) {
            if (!entries.has(action)) continue;
            const button = new Gtk.Button({tooltip_text: label, child: new Gtk.Image({gicon: icon(name), pixel_size: 19})});
            button.add_css_class('flat');
            button.update_property([Gtk.AccessibleProperty.LABEL], [label]);
            button.connect('clicked', () => commands.get_ancestor(Gtk.Popover).popdown());
            button.set_action_target_value(entries.get(action));
            button.set_action_name('app.' + action);
            commands.append(button);
        }
    }
    const hasCommands = !!commands.get_first_child();
    if (hasCommands) {
        const custom = Gio.MenuItem.new(null, null);
        custom.set_attribute_value('custom', GLib.Variant.new_string('commands'));
        section().append_item(custom);
    }
    const group = section();
    const add = (action, label, name, accel) => {
        if (entries.has(action))
            row(group, label, action, name, entries.get(action), accel);
    };
    add('open-selected-files', selected.length > 1 ? '全部打开' : '打开', 'open', 'Return');
    add('open-with', '打开方式…', 'application-x-executable-symbolic');
    add('empty-trash', '清空回收站', 'trash');
    add('eject-drive', '弹出', 'media-eject-symbolic');
    add('umount-drive', '卸载', 'media-eject-symbolic');
    add('extract-here-autoar', '解压到此处', 'package-x-generic');
    add('extract-here', '解压到此处', 'package-x-generic');
    add('compress-file', '压缩为…', 'package-x-generic');
    if (pathsOK)
        row(group, '复制文件地址', 'copy-path', 'path', null, '<Control><Shift>c');
    add('show-properties', '属性', 'info', '<Alt>Return');
    if (entries.has('open-in-terminal'))
        row(section(), '在终端中打开', 'open-in-terminal', 'terminal', entries.get('open-in-terminal'));
    row(section(), '显示更多选项', 'file-more', 'more', null, '<Shift>F10');
    return {menu, commands: hasCommands ? commands : null};
}
