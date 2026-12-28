// SPDX-License-Identifier: GPL-3.0-only
import {trayWindow} from '../src/extensions/taskbar/windows/windowPolicy.js';

const current = {};
function windowFor(pid, {workspace = current, minimized = false, focused = false, skip = false, owner = null} = {}) {
    return {
        get_pid: () => pid,
        get_gtk_unique_bus_name: () => owner,
        located_on_workspace: ws => ws === workspace,
        has_focus: () => focused,
        skip_taskbar: skip,
        minimized,
    };
}

const covered = windowFor(42);
const minimized = windowFor(42, {minimized: true});
const focused = windowFor(42, {focused: true});
const remote = windowFor(42, {workspace: {}});
const other = windowFor(43, {focused: true});
const skipped = windowFor(42, {skip: true});
const sandboxed = windowFor(44, {owner: ':1.42'});

for (const [name, windows, pid, expected, owner] of [
    ['covered', [other, covered], 42, covered],
    ['minimized', [other, minimized], 42, minimized],
    ['current workspace first', [remote, covered], 42, covered],
    ['other workspace only', [remote], 42, remote],
    ['most recent first', [skipped, minimized, covered], 42, minimized],
    ['keep foreground action', [focused, minimized], 42, null],
    ['no task window', [other, skipped], 42, null],
    ['unknown process', [windowFor(0)], 0, null],
    ['GTK bus owner', [other, sandboxed], 45, sandboxed, ':1.42'],
    ['different GTK bus owner', [sandboxed], 45, null, ':1.43'],
]) {
    if (trayWindow(windows, current, pid, owner) !== expected)
        throw new Error(`Unexpected tray target: ${name}`);
}
