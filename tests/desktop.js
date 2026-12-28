// SPDX-License-Identifier: GPL-3.0-only
// Exercise the actual surfaces while the isolated snip test has Start open.
import Clutter from 'gi://Clutter';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import Mtk from 'gi://Mtk';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

async function sample(x, y) {
    // BACKGROUND needs the scene around the strip. Crop only after painting.
    const rect = new Mtk.Rectangle({x: 0, y: 0, width: global.stage.width, height: global.stage.height});
    const texture = global.stage.paint_to_content(rect, 1, null, Clutter.PaintFlag.NO_CURSORS).get_texture();
    const out = Gio.MemoryOutputStream.new_resizable();
    await Shell.Screenshot.composite_to_stream(texture, x, y, 96, 1, 1, null, 0, 0, 1, out);
    out.close(null);
    const input = Gio.MemoryInputStream.new_from_bytes(out.steal_as_bytes());
    const pixbuf = GdkPixbuf.Pixbuf.new_from_stream(input, null);
    const bytes = pixbuf.get_pixels();
    return Array.from({length: 24}, (_, i) => bytes[4 * i * pixbuf.n_channels]);
}

export async function checkPanels(app, monitor, wait) {
    const bg = new St.Widget({style: 'background-color: black;', width: monitor.width, height: monitor.height});
    Main.layoutManager._backgroundGroup.add_child(bg);
    const menu = app.bridge.status.quickSettings.menu;
    async function checkBlur(actor, name, dx, dy) {
        await wait(350);
        const [x, y] = actor.get_transformed_position().map(Math.round);
        // Put a sharp black/white boundary under a blank area of the surface.
        const band = new St.Widget({style: 'background-color: white;', x: x + dx + 48,
            width: 180, height: monitor.height});
        bg.add_child(band);
        await wait(250);
        const row = await sample(x + dx, y + dy);
        band.destroy();
        const low = row[0], high = row.at(-1);
        const transition = row.filter(v => v > low + 2 && v < high - 2);
        if (high - low < 10 || transition.length < 4)
            throw new Error(name + ' has no visible blur: ' + row.join(' '));
    }
    try {
        await checkBlur(app._card, 'Start', 67, 12);
        app.close(true);
        await wait(300);
        await checkBlur(app.bridge.monitors.get(monitor.index).bar, 'Taskbar', 102, 22);
        menu.open();
        await checkBlur(menu.box, 'Quick settings', 55, 13);
    } finally {
        menu.close({animate: false});
        bg.destroy();
    }
    console.log('Panel blur test passed');
}
