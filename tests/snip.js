// SPDX-License-Identifier: GPL-3.0-only
// Only loaded in the temporary headless session created by snip.sh.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

function check(ok, message) {
    if (!ok) throw new Error(message);
}

const wait = ms => new Promise(resolve => GLib.timeout_add(0, ms, () => {
    resolve();
    return GLib.SOURCE_REMOVE;
}));

async function test() {
    // Shell 50 can start the probe before finishing the taskbar's imports.
    let app;
    for (let i = 0; i < 100; i++) {
        app = Main.extensionManager.lookup('taskbar-start@local')?.stateObj;
        if (app?.snips?.plans.length && !Main.layoutManager._startingUp) break;
        await wait(100);
    }
    check(app?.snips?.plans.length, 'Taskbar did not become ready');

    // A valid St.Button can still ignore every click when its mask is zero.
    const seat = global.stage.context.get_backend().get_default_seat();
    const mouse = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
    mouse.notify_absolute_motion(GLib.get_monotonic_time(), 400, 400);
    await wait(400);
    Main.overview.hide();
    for (let i = 0; i < 60 && Main.overview.visible; i++) await wait(50);
    await wait(350);
    const m = Main.layoutManager.primaryMonitor;
    const start = app.bridge.monitors.get(m.index).nodes.get('start').actor;
    const [x, y] = start.get_transformed_position();
    const [w, h] = start.get_transformed_size();
    mouse.notify_absolute_motion(GLib.get_monotonic_time(), x + w / 2, y + h / 2);
    await wait(100);
    for (const state of [Clutter.ButtonState.PRESSED, Clutter.ButtonState.RELEASED]) {
        mouse.notify_button(GLib.get_monotonic_time(), 1, state);
        await wait(80);
    }
    for (let i = 0; i < 40 && !app._session; i++) await wait(50);
    check(app._session && app._modal, 'Click failed to open Start');
    if (GLib.getenv('GWINOME_PINYIN_TEST') === '1') {
        app.close(true);
    } else {
        const {checkPanels} = await import('./desktop.js');
        await checkPanels(app, m, wait);
    }
    await wait(250);
    const keyboard = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
    const chord = [Clutter.KEY_Control_L, Clutter.KEY_Alt_L, Clutter.KEY_a];
    for (const state of [Clutter.KeyState.PRESSED, Clutter.KeyState.RELEASED]) {
        for (const key of state === Clutter.KeyState.PRESSED ? chord : [...chord].reverse()) {
            keyboard.notify_keyval(GLib.get_monotonic_time(), key, state);
            await wait(55);
        }
    }
    for (let i = 0; i < 80 && !app.snips.session; i++) await wait(40);
    check(app.snips.session, 'Ctrl+Alt+A failed to open Capture');
    app.snips.session.close(true);
    await wait(400);
    app.snips.actions.activate_action('capture', null);
    for (let i = 0; i < 80 && !app.snips.session; i++) await wait(40);
    const s = app.snips.session;
    check(s, 'Capture not opened');
    for (const button of s.tools.slice(0, 2)) {
        const glyph = button.get_child();
        check(glyph.content.get_texture().get_width() >= 2 * glyph.width, 'Low-resolution toolbar icon');
    }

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
    if (GLib.getenv('GWINOME_PINYIN_TEST') === '1') {
        drag(180, 180);
        await wait(120);
        GLib.spawn_command_line_sync('fcitx5-remote -s pinyin');
        await wait(220);
        const input = s.typing.input;
        let first, samples = 0;
        for (const k of 'zhongwenshurufa') {
            await type(Clutter['KEY_' + k]);
            await wait(100);
            // A visible BoxPointer can still be awaiting its first layout.
            if (!input?.visible || !input.panel.visible || !input.panel.has_allocation()) continue;
            const spot = [input.panel.x, input.panel.y].join(',');
            first ??= spot;
            check(first === spot, 'Candidate panel moved during preedit');
            samples++;
        }
        check(samples >= 10, 'Not enough candidate positions');
        await type(Clutter.KEY_space);
        await wait(250);
        check(/^[\u3400-\u9fff]+$/u.test(s.typing.entry.get_text()) && !input.visible,
            'Pinyin did not commit or candidates stayed open');
        await type(Clutter.KEY_Return);
        console.log('Pinyin candidate test passed');
        return;
    }

    // Drive Clutter's IM path without depending on a particular installed IME.
    const im = global.stage.context.get_backend().get_input_method();
    const pinyin = 'zhong wen shu ru fa ce shi pin yin biao zhu';
    for (const x of [180, 820]) {
        drag(x, 160);
        await wait(60);
        const {entry} = s.typing;
        const text = entry.clutter_text;
        if (x === 180) check(entry.width >= 320 && entry.x === x, 'Small or displaced initial entry');
        im.set_preedit_text(pinyin, pinyin.length, pinyin.length, Clutter.PreeditResetMode.CLEAR);
        await wait(80);
        check(text.has_preedit() && !entry.get_text(), 'Preedit committed too early');
        check(text.width >= text.get_preferred_width(-1)[1] && entry.x + entry.width <= 850,
            'Pinyin clipped or outside selection');
        im.set_preedit_text('', 0, 0, Clutter.PreeditResetMode.CLEAR);
        im.commit('中文输入法测试');
        await wait(80);
        const left = entry.x;
        await type(Clutter.KEY_Return);
        check(s.strokes[0].text === '中文输入法测试' && s.strokes[0].path[0][0] === left,
            'IME commit changed text or position');
        s.undo(false);
    }

    drag(180, 160);
    for (const key of [Clutter.KEY_s, Clutter.KEY_space, Clutter.KEY_2, Clutter.KEY_p])
        await type(key);
    check(s.typing.entry.get_text() === 's 2p', 'Shortcut intercepted text');
    await type(Clutter.KEY_Return);

    // A wider transparent entry must not take clicks meant for adjacent labels.
    const pointer = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
    pointer.notify_absolute_motion(GLib.get_monotonic_time(), 120, 165);
    drag(120, 160);
    await wait(80);
    pointer.notify_absolute_motion(GLib.get_monotonic_time(), 185, 165);
    await wait(60);
    for (const state of [Clutter.ButtonState.PRESSED, Clutter.ButtonState.RELEASED]) {
        pointer.notify_button(GLib.get_monotonic_time(), 1, state);
        await wait(60);
    }
    check(s.typing?.entry.get_text() === 's 2p' && !s.drag, 'Entry blocked neighbouring label');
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
