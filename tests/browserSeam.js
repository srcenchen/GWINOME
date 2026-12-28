// SPDX-License-Identifier: GPL-3.0-only
// Loaded only in the private headless Shell started by browserSeam.sh.
import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Mtk from 'gi://Mtk';
import Shell from 'gi://Shell';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import {BrowserSeam} from './browserSeam.js';

// Draw just the repair pass on red. Any change to red outside the gap
// means the shader would have overwritten existing window content.
const Sample = GObject.registerClass(class Sample extends BrowserSeam {
    detect(...args) {
        this.checks++;
        super.detect(...args);
    }

    vfunc_paint(node, context) {
        const actor = this.get_actor();
        actor.continue_paint(context);
        this.paintTexture(node, this.texture, actor.width, actor.height, this.now, this.dirty);
    }
});

async function test() {
    // A 64x144 logical window at 150% in a larger, reused buffer.
    const pixels = new Uint8Array(128 * 320 * 4).fill(255);
    const clear = (y, x = 0, width = 96) =>
        pixels.fill(0, 4 * (128 * y + x), 4 * (128 * y + x + width));
    clear(30);             // outside the toolbar area
    clear(99);             // the one row that needs repair
    clear(103, 40, 16);    // local transparency
    clear(110);
    clear(111);            // two-row gap
    // Distinct toolbar, separator and page colors on both light and dark themes.
    const separator = x => x < 48 ? [225, 227, 225] : [68, 71, 70];
    for (let x = 0; x < 96; x++) {
        pixels.set([60, 60, 60, 255], 4 * (128 * 97 + x));
        pixels.set([...separator(x), 255], 4 * (128 * 98 + x));
        pixels.set([21, 42, 63, 255], 4 * (128 * 100 + x)); // page
        pixels.set([0, 0, 0, 255], 4 * (128 * 120 + x));    // black border
        pixels.set([0, 0, 0, 128], 4 * (128 * 130 + x));    // shadow
    }
    const actor = new Clutter.Actor({
        width: 64, height: 144, background_color: new Cogl.Color({red: 255, alpha: 255}),
    });
    const seam = new Sample();
    seam.scale = 1.5;
    seam.checks = 0;
    seam.dirty = true;
    const ctx = global.stage.context.get_backend().get_cogl_context();
    const texture = () => Cogl.Texture2D.new_from_data(ctx, 128, 320, Cogl.PixelFormat.RGBA_8888_PRE, 128 * 4, pixels);
    seam.texture = texture();
    actor.add_effect(seam);
    global.stage.add_child(actor);
    actor.allocate(new Clutter.ActorBox({x1: 0, y1: 0, x2: 64, y2: 144}));
    const rect = new Mtk.Rectangle({x: 0, y: 0, width: 64, height: 144});
    const paint = () => global.stage.paint_to_content(rect, 1.5, null, Clutter.PaintFlag.NO_CURSORS).get_texture();
    for (let frame = 0; frame < 60; frame++) {
        seam.now = 1 + Math.floor(frame * 1_000_000 / 60);
        paint();
    }
    if (seam.checks !== 4)
        throw new Error(`Expected 4 lookups for 60 paints, got ${seam.checks}`);
    const beforeScroll = paint();
    pixels.fill(255, 4 * 128 * 100, 4 * 128 * 101);
    seam.texture = texture();
    const afterScroll = paint();
    seam.now += 1_000_000;
    seam.dirty = false;
    paint();
    if (seam.checks !== 4)
        throw new Error('Unchanged surface rescanned');
    seam.reset();
    paint();
    if (seam.checks !== 5)
        throw new Error('Invalidated cache was not rebuilt');
    actor.destroy();
    for (const image of [beforeScroll, afterScroll])
        await checkRepair(image, separator);
    console.log('Browser seam test passed');
}

async function checkRepair(image, separator) {
    const stream = Gio.MemoryOutputStream.new_resizable();
    await Shell.Screenshot.composite_to_stream(image, 0, 0, 96, 216, 1, null, 0, 0, 1, stream);
    stream.close(null);
    const input = Gio.MemoryInputStream.new_from_bytes(stream.steal_as_bytes());
    const pix = GdkPixbuf.Pixbuf.new_from_stream(input, null);
    const data = pix.get_pixels();
    for (let y = 0; y < 216; y++) {
        for (let x = 0; x < 96; x++) {
            const expected = y === 99 ? separator(x) : [255, 0, 0];
            const i = y * pix.rowstride + x * pix.n_channels;
            if (expected.some((value, n) => data[i + n] !== value))
                throw new Error(`Unexpected pixel at (${x}, ${y}): ${data.slice(i, i + 3).join(',')}`);
        }
    }
}

export default class Test extends Extension {
    enable() {
        GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            test().catch(console.error).finally(() => global.context.terminate());
            return GLib.SOURCE_REMOVE;
        });
    }

    disable() {}
}
