/* DING: Desktop Icons New Generation for GNOME Shell
 *
 * Copyright (C) 2019 Sergio Costas (rastersoft@gmail.com)
 * Based on code original (C) Carlos Soriano
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, version 3 of the License.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 */
// SPDX-License-Identifier: GPL-3.0-only
'use strict';
import Gtk from 'gi://Gtk?version=4.0';
import * as DBusUtils from './dbusUtils.js';
import * as DesktopIconsUtil from './desktopIconsUtil.js';
import * as SignalManager from './signalManager.js';

import Gdk from 'gi://Gdk?version=4.0';
import * as Prefs from './preferences.js';

// Put a native entry over the title, keeping IME composition and keyboard handling.
export var AskRenamePopup = class extends SignalManager.SignalManager {
    constructor(manager, fileItem, allowReturnOnSameName, closeCB) {
        super();
        this._manager = manager;
        this._fileItem = fileItem;
        this._closeCB = closeCB;
        const original = fileItem.fileName;
        const entry = this._entry = new Gtk.Entry({text: original, xalign: 0.5, width_chars: 10, max_width_chars: 10});
        entry.max_width_chars = Math.max(10, Math.min(34, Math.ceil(entry.create_pango_layout(original).get_pixel_size()[0] / 8) + 2));
        entry.update_property([Gtk.AccessibleProperty.LABEL], ['重命名']);
        const popover = this._popover = new Gtk.Popover({has_arrow: false, child: entry, position: Gtk.PositionType.BOTTOM});
        popover.add_css_class('desk-rename');
        popover.set_parent(fileItem.container);
        popover.set_pointing_to(new Gdk.Rectangle({x: Math.floor(fileItem.width / 2), y: Prefs.getIconSize() + 4, width: 1, height: 1}));
        this.connectSignal(entry, 'changed', () => this._validate());
        this.connectSignal(entry, 'activate', () => this._commit());
        this.connectSignal(popover, 'closed', () => this._cleanAll());
        this._manager.showPopup();
        fileItem._label.opacity = 0;
        popover.popup();
        entry.grab_focus_without_selecting();
        const {offset} = DesktopIconsUtil.getFileExtensionOffset(original, {isDirectory: fileItem.isDirectory});
        entry.select_region(0, Array.from(original.substring(0, offset)).length);
    }

    _cleanAll() {
        if (this._done) return;
        this._done = true;
        this.disconnectAllSignals();
        if (this._fileItem._label)
            this._fileItem._label.opacity = 1;
        this._manager.hidePopup();
        this._closeCB();
        this._popover.unparent();
    }

    _validate() {
        const entry = this._entry;
        const name = entry.text;
        const parent = this._fileItem.file.get_parent();
        const invalid = !name || name === '.' || name === '..' || name.includes('/') ||
            (name !== this._fileItem.fileName && parent.get_child(name).query_exists(null));
        if (invalid) entry.add_css_class('error');
        else entry.remove_css_class('error');
        entry.tooltip_text = invalid ? '请输入有效且未被使用的名称' : null;
        return !invalid;
    }

    _commit() {
        if (!this._validate()) {
            this._entry.error_bell();
            return;
        }
        const name = this._entry.text;
        const same = name === this._fileItem.fileName;
        const uri = this._fileItem.file.get_uri();
        this.closeWindow();
        if (!same)
            DBusUtils.RemoteFileOperations.RenameURIRemote(uri, name,
                (_result, err) => { if (err) this._manager.dbusManager.doNotify('重命名失败', err.message); }
            ).catch(e => this._manager.dbusManager.doNotify('重命名失败', e.message));
    }

    closeWindow() {
        this._popover.popdown();
        this._cleanAll();
    }
};
