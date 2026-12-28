// SPDX-License-Identifier: GPL-3.0-only
// Only loaded in the temporary headless session created by snip.sh.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Shot from 'resource:///org/gnome/shell/ui/screenshot.js';

function check(ok, message) {
    if (!ok) throw new Error(message);
}

const wait = ms => new Promise(resolve => GLib.timeout_add(0, ms, () => {
    resolve();
    return GLib.SOURCE_REMOVE;
}));

async function test() {
    const app = Main.extensionManager.lookup('taskbar-start@local').stateObj;
    for (let i = 0; i < 100 && (!app.snips?.plans.length || Main.layoutManager._startingUp); i++)
        await wait(100);
    Main.overview.hide();
    await wait(300);
    Shot.showScreenshotUI();
    for (let i = 0; i < 80 && !app.snips.session; i++) await wait(40);
    const s = app.snips.session;
    check(s, 'Capture not opened');
    for (const button of s.tools.slice(0, 2)) {
        const glyph = button.get_child();
        check(glyph.content.get_texture().get_width() >= 2 * glyph.width, 'Low-resolution toolbar icon');
    }

    const seat = global.stage.context.get_backend().get_default_seat();
    const keyboard = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
    const type = async key => {
        for (const state of [Clutter.KeyState.PRESSED, Clutter.KeyState.RELEASED])
            keyboard.notify_keyval(GLib.get_monotonic_time(), key, state);
        await wait(50);
    };
    const drag = (x, y, dx = 0, dy = 0) => {
        for (const down of [true, false]) {
            s.pointer({
                type: () => down ? Clutter.EventType.BUTTON_PRESS : Clutter.EventType.BUTTON_RELEASE,
                get_coords: () => down ? [x, y] : [x + dx, y + dy],
                get_button: () => 1,
                get_state: () => 0,
                get_event_sequence: () => null,
            });
        }
    };
    drag(100, 120, 750, 320);
    await type(Clutter.KEY_t);
    check(s.editorButtons.has('text') && s.tool === 'text', 'Missing text tool');
    drag(180, 160);
    for (const key of [Clutter.KEY_s, Clutter.KEY_space, Clutter.KEY_2, Clutter.KEY_p])
        await type(key);
    check(s.typing.entry.get_text() === 's 2p', 'Shortcut intercepted text');
    await type(Clutter.KEY_Return);
    for (let i = 0; i < 3; i++) {
        drag(184 + i * 20, 165, 20, 0);
        drag(204 + i * 20, 165);
        s.typing.entry.set_text('文字 ' + i);
        await type(Clutter.KEY_Return);
    }
    check(s.strokes.length === 1 && s.strokes[0].path[0][0] === 240, 'Move changed other marks');
    s.undo(false);
    check(s.strokes[0].text === '文字 1', 'Edit undo');
    s.undo(true);
    drag(245, 165);
    s.typing.entry.set_text('cancel');
    await type(Clutter.KEY_Escape);
    check(!s.dead && !s.typing && s.strokes[0].text === '文字 2', 'Escape discarded selection');
    drag(245, 165);
    s.typing.entry.set_text('');
    await type(Clutter.KEY_Return);
    check(!s.strokes.length, 'Empty annotation retained');
    s.undo(false);
    drag(350, 205);
    s.typing.entry.set_text('保存');
    await s.save();
    check(s.strokes.length === 2 && s.busy, 'Export missed active draft or failed');
    console.log('Snip annotation test passed');
}

export default class Probe extends Extension {
    enable() {
        if (GLib.getenv('GWINOME_SNIP_TEST') !== '1') return;
        GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            test().catch(console.error).finally(async () => {
                Main.screenshotUI.close(true);
                Main.extensionManager.disableExtension('taskbar-start@local');
                await wait(100);
                global.context.terminate();
            });
            return GLib.SOURCE_REMOVE;
        });
    }
    disable() {}
}
