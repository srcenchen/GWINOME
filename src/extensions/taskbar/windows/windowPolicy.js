// Desktop metadata is advisory. A native app match always takes precedence,
// and a colliding alias must not silently group unrelated windows.
const key = value => value?.trim().toLowerCase().replace(/\.desktop$/, '') || '';
function record(index, name, id) {
    if (!name) return;
    if (!index.has(name)) index.set(name, id);
    else if (index.get(name) !== id) index.set(name, null);
}

export class ApplicationIndex {
    constructor(desktops) {
        this.ids = new Map();
        this.classes = new Map();
        this.executables = new Map();
        for (const info of desktops) {
            const id = info.get_id();
            if (!id) continue;
            const name = key(id);
            record(this.ids, name, id);
            record(this.classes, key(info.get_startup_wm_class?.()), id);
            // A common wrapper (shell, interpreter, runtime) alone is
            // insufficient. Require a matching desktop-id component.
            const exe = key(info.get_executable()?.split('/').pop());
            if (exe && name.endsWith('.' + exe))
                record(this.executables, exe, id);
        }
    }

    resolve(w) {
        for (const name of [key(w.get_sandboxed_app_id?.()), key(w.get_gtk_application_id?.())])
            if (this.ids.has(name)) return this.ids.get(name);
        const cls = key(w.get_wm_class());
        const instance = key(w.get_wm_class_instance?.());
        for (const index of [this.classes, this.ids, this.executables]) {
            if (index.has(cls)) return index.get(cls);
            if (index.has(instance)) return index.get(instance);
        }
        return null;
    }
}

// The tab list is in MRU order. A focused app keeps its native tray action,
// even when it has another window that could be restored.
export function trayWindow(windows, workspace, pid, owner = null) {
    // Sandboxed GTK clients can share a bus name with their indicator even
    // when the bus reports the proxy's PID instead of the window's PID.
    const matches = windows.filter(w => !w.skip_taskbar &&
        ((pid > 0 && w.get_pid() === pid) || (owner && w.get_gtk_unique_bus_name() === owner)));
    const win = matches.find(w => w.located_on_workspace(workspace)) ?? matches[0];
    return win && (win.minimized || !win.has_focus()) ? win : null;
}

// On first map only, bound resizable, standalone main windows to the usable
// display. Do not move a window that already fits or override a user's resize.
export function fitNewWindow(w) {
    if (w.skip_taskbar || w.get_transient_for() || w.get_monitor() < 0 ||
        w.get_maximize_flags() || w.is_fullscreen() || !w.allows_resize() ||
        !w.allows_move() || w.get_tile_match?.()) return;
    const area = w.get_work_area_current_monitor();
    const r = w.get_frame_rect();
    if (area.width <= 0 || area.height <= 0 ||
        (r.width <= area.width && r.height <= area.height)) return;
    const [known, minW, minH] = w.get_min_size();
    const size = (v, limit, min) => Math.min(v, Math.max(known ? min : 1, limit));
    const width = size(r.width, area.width, minW);
    const height = size(r.height, area.height, minH);
    if (width === r.width && height === r.height) return;
    const fit = (pos, size, start, limit) => Math.max(start, Math.min(pos, start + limit - size));
    w.move_resize_frame(false, fit(r.x, width, area.x, area.width),
        fit(r.y, height, area.y, area.height), width, height);
}

// Count button slots from the outer edge, honoring the configured side.
export function maximizeSlot(layout) {
    const [left = '', right = ''] = layout.split(':');
    for (const [fromRight, group] of [[true, right], [false, left]]) {
        const buttons = group.split(',').map(s => s.trim()).filter(Boolean);
        if (fromRight) buttons.reverse();
        const index = buttons.indexOf('maximize');
        if (index >= 0) return {fromRight, index};
    }
    return null;
}

// The trigger and popup must follow the same layout, including left-hand
// controls. Return the center of the button in stage coordinates.
export function maximizeCenter(slot, x, width, scale) {
    if (!slot || width < 46 * scale * (slot.index + 1)) return null;
    const offset = (slot.index + 0.5) * 46 * scale;
    return x + (slot.fromRight ? width - offset : offset);
}
