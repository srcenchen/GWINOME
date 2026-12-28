/* DING: Desktop Icons New Generation for GNOME Shell
 *
 * Copyright (C) 2025 Sergio Costas (rastersoft@gmail.com)
 *
 * Some code from Gtk4 DING version by (C) Sundeep Mediratta (smedius@gmail.com)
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
import {place, row, reopen} from './fluentMenu.js';
import * as DBusUtils from './dbusUtils.js';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import GioUnix from 'gi://GioUnix';
import Gtk from 'gi://Gtk?version=4.0';
import Gdk from 'gi://Gdk?version=4.0';
import * as Prefs from './preferences.js';

import * as TemplatesScriptsManager from './templatesScriptsManager.js';
import * as DesktopIconsUtil from './desktopIconsUtil.js';
import * as MenuHelper from './menuHelper.js';
import * as Enums from './enums.js';

const Gettext = imports.gettext.domain('ding');

const _ = Gettext.gettext;

export var DesktopMenu = class extends MenuHelper.MenuHelper {
    constructor(desktopManager, mainApp, dbusManager) {
        super(desktopManager, mainApp);

        this._dbusManager = dbusManager;
        this._lastBgMenu = null;
        this.templatesMonitor = new TemplatesScriptsManager.TemplatesScriptsManager(
            DesktopIconsUtil.getTemplatesDir(),
            TemplatesScriptsManager.TemplatesScriptsManagerFlags.HIDE_EXTENSIONS
        );
        this._desktopDir = DesktopIconsUtil.getDesktopDir();
        this._addActions();
    }

    setClickCoordinates(x, y) {
        this._clickX = Math.floor(x);
        this._clickY = Math.floor(y);
    }

    _newDocument(menuItem, variantPath) {
        const file = Gio.File.new_for_path(variantPath.get_string()[0]);
        if ((file === null) || !file.query_exists(null))
            return;


        const fullName = file.get_basename();
        const finalName = this._desktopManager.getDesktopUniqueFileName(fullName);

        const destination = Gio.File.new_for_path(GLib.build_filenamev([GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DESKTOP), finalName]));

        try {
            file.copy(destination, Gio.FileCopyFlags.NONE, null, null);
            const info = new Gio.FileInfo();
            info.set_attribute_string('metadata::nautilus-drop-position', `${this._clickX},${this._clickY}`);
            info.set_attribute_string('metadata::nautilus-icon-position', '');
            info.set_attribute_string('metadata::nautilus-icon-position2', '');
            destination.set_attributes_from_info(info, Gio.FileQueryInfoFlags.NONE, null);
        } catch (e) {
            console.error(e, `Failed to create template ${e.message}`);
            const header = _('Template Creation Failed');
            const text = _('Error while trying to create a Document');
            this._dbusManager.doNotify(header, text);
        }
    }

    _onOpenDesktopInFilesClicked() {
        const context = Gdk.Display.get_default().get_app_launch_context();
        // context.set_timestamp(Gtk.get_current_event_time());
        Gio.AppInfo.launch_default_for_uri_async(this._desktopDir.get_uri(),
            context, null,
            (source, result) => {
                try {
                    Gio.AppInfo.launch_default_for_uri_finish(result);
                } catch (e) {
                    console.log(`Error opening Desktop in Files: ${e.message}`);
                }
            }
        );
    }

    async _createItem(kind) {
        const position = [this._clickX ?? 0, this._clickY ?? 0];
        const manager = this._desktopManager;
        if (manager._renameWindow) return;
        const program = GLib.build_filenamev([manager._codePath, 'winbar-desktop']);
        try {
            const child = Gio.Subprocess.new([program, this._desktopDir.get_path(), kind],
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
            const [,out,err] = await new Promise((resolve, reject) => {
                child.communicate_utf8_async(null, null, (src, res) => {
                    try { resolve(src.communicate_utf8_finish(res)); } catch (e) { reject(e); }
                });
            });
            if (!child.get_successful())
                throw new Error(err.trim());
            const name = out.trim();
            const file = this._desktopDir.get_child(name);
            manager.unselectAll();
            if (Prefs.desktopSettings.get_boolean('show-desktop-icons'))
                manager.newFolderDoRename = name;
            try {
                const info = new Gio.FileInfo();
                info.set_attribute_string('metadata::nautilus-drop-position', position.join(','));
                manager._clearCoordinatesAttribute(info);
                file.set_attributes_from_info(info, Gio.FileQueryInfoFlags.NONE, null);
            } catch (e) {
                console.log('无法保存新图标的位置', e.message);
            }
            await manager._updateDesktop();
        } catch (e) {
            console.error(e, '无法新建项目');
            this._dbusManager.doNotify('无法新建项目', e.message);
        }
    }

    _modernMenu() {
        const menu = new Gio.Menu();
        const view = new Gio.Menu();
        const sizes = this._newSection(view);
        const views = [['超大图标','large'], ['大图标','standard'], ['中等图标','small'], ['小图标','tiny']];
        for (const [i, [text, size]] of views.entries())
            row(sizes, text, 'icon-size', null, size, '<Control><Shift>' + (i + 1));
        const align = this._newSection(view);
        row(align, '自动排列图标', 'keep-arranged');
        if (!this._desktopManager.keepArranged && !this._desktopManager.keepStacked)
            row(align, '整理图标', 'arrange-icons');
        row(this._newSection(view), '显示桌面图标', 'show-desktop-icons');

        const sort = new Gio.Menu();
        for (const [text, order] of [['名称','NAME'],['大小','SIZE'],['项目类型','KIND'],['修改日期','MODIFIEDTIME']])
            row(sort, text, 'arrangeorder', null, order);
        const top = this._newSection(menu);
        row(top, '查看', view, 'view');
        row(top, '排序方式', sort, 'sort');
        row(top, '刷新', 'desktop-refresh', 'refresh', null, 'F5');

        const edit = this._newSection(menu);
        if (this._pasteAction.enabled)
            row(edit, '粘贴', 'paste', 'edit-paste-symbolic', null, '<Control>v');
        const {undo, redo} = this._syncUndoRedo();
        if (undo) row(edit, '撤销', 'undo', 'edit-undo-symbolic');
        if (redo) row(edit, '重做', 'redo', 'edit-redo-symbolic');

        const create = new Gio.Menu();
        row(this._newSection(create), '文件夹', 'new-folder', 'folder');
        const formats = this._newSection(create);
        row(formats, '位图图像', 'create-file', 'image-x-generic', 'bmp');
        row(formats, '文本文档', 'create-file', 'text-x-generic', 'text');
        row(formats, '压缩(zipped)文件夹', 'create-file', 'package-x-generic', 'zip');
        const templates = this.templatesMonitor.createMenu();
        if (templates)
            row(create, '模板', templates, 'folder-templates');
        row(this._newSection(menu), '新建', create, 'new');
        const preferences = this._newSection(menu);
        row(preferences, '显示设置', 'display-settings', 'monitor');
        row(preferences, '个性化', 'change-background', 'brush');
        row(this._newSection(menu), '在终端中打开', 'open-in-terminal-desktop', 'terminal');
        row(this._newSection(menu), '显示更多选项', 'desktop-more', 'more', null, '<Shift>F10');
        return menu;
    }

    _addActions() {
        this._mainApp.add_action(Prefs.desktopSettings.create_action('show-desktop-icons'));
        this._mainApp.add_action(Prefs.desktopSettings.create_action('icon-size'));
        this._addNewAction('desktop-more', null, () => reopen(this._lastBgMenu, last => {
            if (this._lastBgMenu === last)
                this.showDesktopMenu(last.x, last.y, last.grid, true);
        }));
        this._addNewAction('desktop-refresh', null, () => this._desktopManager._updateDesktop().catch(logError));
        this._addNewAction('create-file', null, (_a, param) => this._createItem(param.deepUnpack()), 's');
        this._addNewAction('changeDesktopIconSettings', null, Prefs.showPreferences);
        this._addNewAction('new-folder', ['<Control><Shift>n'], () => this._createItem('folder'));
        this._addNewAction('create-template', null, this._newDocument.bind(this), 's');
        this._pasteAction = this._addNewAction('paste', null, () => this._desktopManager.doPaste(true).catch(logError));
        this._addNewAction('undo', ['<Control>z'], () => {
            DBusUtils.RemoteFileOperations.UndoRemote();
        });
        this._addNewAction('redo', ['<Control><Shift>z'], () => {
            DBusUtils.RemoteFileOperations.RedoRemote();
        });
        this._addNewAction('select-all', null, () => this._desktopManager.selectAll());
        this._addNewAction('arrange-icons', null, () => this._desktopManager.sortAllFilesFromGridsByPosition());
        this._mainApp.add_action(Prefs.desktopSettings.create_action('keep-arranged'));
        this._addNewActionBoolean('keep-stacked');
        this._addNewActionBoolean('sort-special-folders');
        const sort = Gio.SimpleAction.new_stateful('arrangeorder', new GLib.VariantType('s'), Prefs.desktopSettings.get_value('arrangeorder'));
        sort.connect('activate', (_action, value) => {
            const m = this._desktopManager;
            if (!Prefs.desktopSettings.get_value('arrangeorder').equal(value))
                Prefs.desktopSettings.set_value('arrangeorder', value);
            else if (m.keepStacked)
                m.doStacks(true);
            else
                m.doSorts(true);
        });
        Prefs.desktopSettings.connect('changed::arrangeorder', settings => sort.set_state(settings.get_value('arrangeorder')));
        this._mainApp.add_action(sort);
        this._addNewAction('show-in-files', null, () => this._onOpenDesktopInFilesClicked());
        this._addNewAction('open-in-terminal-desktop', null, () => {
            DesktopIconsUtil.launchTerminal(this._desktopDir.get_path(), null);
        });
        this._addNewAction('change-background', null, () => {
            const desktopFile = GioUnix.DesktopAppInfo.new('gnome-background-panel.desktop');
            const context = Gdk.Display.get_default().get_app_launch_context();
            context.set_timestamp(Gdk.CURRENT_TIME);
            desktopFile.launch([], context);
        });
        this._addNewAction('show-settings', null, () => {
            Prefs.showPreferences();
        });
        this._addNewAction('display-settings', null, () => {
            const desktopFile = GioUnix.DesktopAppInfo.new('gnome-display-panel.desktop');
            const context = Gdk.Display.get_default().get_app_launch_context();
            context.set_timestamp(Gdk.CURRENT_TIME);
            desktopFile.launch([], context);
        });
    }

    showDesktopMenu(x, y, grid, classic = false) {
        // A remote clipboard source must never delay opening the menu.
        const formats = Gdk.Display.get_default().get_clipboard().get_formats();
        this._pasteAction.enabled = [Enums.DndTargetInfo.GNOME_CLIPBOARD, Enums.DndTargetInfo.URI_LIST]
            .some(type => formats?.contain_mime_type(type));
        if (this._lastBgMenu?.menuPopover.get_parent())
            this._lastBgMenu.grid.remove(this._lastBgMenu.menuPopover);

        const menu = classic ? this._createDesktopBackgroundMenu() : this._modernMenu();
        const menuPopover = Gtk.PopoverMenu.new_from_model_full(menu, Gtk.PopoverMenuFlags.NESTED);
        menuPopover.add_css_class('desktopmenu');
        place(menuPopover, x, y);
        grid.put(menuPopover, x, y);
        menuPopover.show();
        menuPopover.popup();
        this._lastBgMenu = {menuPopover, grid, x, y};
    }

    _syncUndoRedo() {
        if (!DBusUtils.RemoteFileOperations.isAvailable)
            return {undo: false, redo: false};

        switch (DBusUtils.RemoteFileOperations.UndoStatus()) {
        case Enums.UndoStatus.UNDO:
            return {undo: true, redo: false};
        case Enums.UndoStatus.REDO:
            return {undo: false, redo: true};
        default:
            return {undo: false, redo: false};
        }
    }

    _addSortingSubMenu() {
        const arrangeSubMenu = new Gio.Menu();

        const section = this._newSection(arrangeSubMenu);
        this._newMenuElement(_('Keep Arranged...'), 'keep-arranged', section);
        this._newMenuElement(_('Keep Stacked by type...'), 'keep-stacked', section);
        this._newMenuElement(_('Sort Home/Drives/Trash...'), 'sort-special-folders', section);

        this._newMenuElement(_('Sort by Name'), 'arrangeorder', section, GLib.Variant.new_string('NAME'));
        this._newMenuElement(_('Sort by Name Descending'), 'arrangeorder', section, GLib.Variant.new_string('DESCENDINGNAME'));
        this._newMenuElement(_('Sort by Modified Time'), 'arrangeorder', section, GLib.Variant.new_string('MODIFIEDTIME'));
        this._newMenuElement(_('Sort by Type'), 'arrangeorder', section, GLib.Variant.new_string('KIND'));
        this._newMenuElement(_('Sort by Size'), 'arrangeorder', section, GLib.Variant.new_string('SIZE'));

        return arrangeSubMenu;
    }

    _createDesktopBackgroundMenu() {
        const menuContainer = new Gio.Menu();
        let section = this._newSection(menuContainer);
        this._newMenuElement(_('New Folder'), 'new-folder', section);

        const templates = this.templatesMonitor.createMenu();
        if (templates !== null)
            section.append_submenu(_('New Document'), templates);


        section = this._newSection(menuContainer);
        this._newMenuElement(_('Paste'), 'paste', section);
        const undoredo = this._syncUndoRedo();
        if (undoredo.undo)
            this._newMenuElement(_('Undo'), 'undo', section);

        if (undoredo.redo)
            this._newMenuElement(_('Redo'), 'redo', section);


        section = this._newSection(menuContainer);
        this._newMenuElement(_('Select All'), 'select-all', section);

        section = this._newSection(menuContainer);
        this._newMenuElement(_('Arrange Icons'), 'arrange-icons', section);
        section.append_submenu(_('Arrange By...'), this._addSortingSubMenu());

        section = this._newSection(menuContainer);
        this._newMenuElement(_('Show Desktop in Files'), 'show-in-files', section);
        this._newMenuElement(_('Open in Terminal'), 'open-in-terminal-desktop', section);

        section = this._newSection(menuContainer);
        this._newMenuElement(_('Change Background…'), 'change-background', section);

        section = this._newSection(menuContainer);
        this._newMenuElement(_('Desktop Icons Settings'), 'show-settings', section);
        this._newMenuElement(_('Display Settings'), 'display-settings', section);

        return menuContainer;
    }
};
