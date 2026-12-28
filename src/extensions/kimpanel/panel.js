import GLib from 'gi://GLib';
import Clutter from 'gi://Clutter';
import Graphene from 'gi://Graphene';
import St from 'gi://St';
import GObject from 'gi://GObject';
import Mtk from 'gi://Mtk';
import Pango from 'gi://Pango';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Params from 'resource:///org/gnome/shell/misc/params.js';
import * as BoxPointer from 'resource:///org/gnome/shell/ui/boxpointer.js';

const point = (x, y) => new Graphene.Point({x, y});
// Same geometry as FluentDE's IM list. Keep the cursor and popup still.
const arrive = [point(0, 0), point(0, 1)];
const release = [point(1, 0), point(1, 1)];
const arrange = [point(.55, .55), point(0, 1)];

function useMotion() {
    const {enable_animations, reduced_motion} = St.Settings.get();
    return enable_animations && (!St.ReducedMotion || reduced_motion !== St.ReducedMotion.REDUCE);
}

function createLabel(params) {
    let label = new St.Label(params);
    label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
    label.clutter_text.line_wrap = false;
    return label;
}

export class InputPanel extends GObject.Object {
    static {
        GObject.registerClass(this);
    }

    _init(params) {
        params = Params.parse(params, {kimpanel : null});
        this.kimpanel = params.kimpanel;
        this._arrowSide = St.Side.TOP;
        // create boxpointer as UI
        this.panel = new BoxPointer.BoxPointer(this._arrowSide,
                                               {x_align : Clutter.ActorAlign.START});
        this.panel.style_class = 'popup-menu-boxpointer';
        this.panel.add_style_class_name('popup-menu');
        this.panel.add_style_class_name('minwidth-zero');
        this.panel.add_style_class_name('kimpanel-popup-boxpointer');

        this._cursor = new St.Label({});
        this._cursor.connectObject('notify::allocation',()=>{
            if (!this.visible || this._placeAgain) return;
            this._placeAgain = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE,()=>{
                this._placeAgain=0;
                if (this.visible && this.panel)this.panel.queue_relayout();
                return GLib.SOURCE_REMOVE;
            });
        },this.panel);

        this.layout = new St.BoxLayout({
            style_class : 'popup-menu-content',
            orientation : Clutter.Orientation.VERTICAL,
        });
        this.layout.add_style_class_name('kimpanel-popup-content');
        this.panel.bin.set_child(this.layout);

        this.upperLayout = new St.BoxLayout();
        this.layout.add_child(this.upperLayout);
        this._buildList();

        this.text_style = this.kimpanel.getTextStyle();
        this.auxText = createLabel({
            style_class : 'kimpanel-label',
            style : this.text_style,
            text : ''
        });
        this.preeditText = createLabel({
            style_class : 'kimpanel-label',
            style : this.text_style,
            text : ''
        });

        this.upperLayout.add_child(this.auxText);
        this.upperLayout.add_child(this.preeditText);
        this.visible = this._closing = false;
        const settle = () => {
            if (useMotion() || !this.panel?.visible)
                return;
            this.layout.remove_transition('translation-y');
            this.layout.translation_y = 0;
            if (this._closing)
                this._finishHide();
        };
        St.Settings.get().connectObject('notify::reduced-motion', settle,
            'notify::enable-animations', settle, this.panel);
        this.panel.hide();
    }

    destroy() {
        if (!this.kimpanel) {
            return;
        }
        if(this._placeAgain) GLib.source_remove(this._placeAgain);
        this._placeAgain=0;
        this._follow(null);
        if (this._searchLayer)
            this.detachSearch(this._searchLayer);
        this.hide(true);
        this.kimpanel = null;
        this.layout = null;
        this.upperLayout = null;
        this.lookupTableLayout = null;
        this.auxText = null;
        this.preeditText = null;
        this.panel.destroy();
        this.panel = null;
        this._cursor.destroy();
        this._cursor = null;
    }

    setAuxText(text) {
        const mode = !this.kimpanel.showLookupTable && !this.kimpanel.showPreedit &&
            (text === '拼' || text === 'en');
        this.auxText.style_class = mode ? 'ime-mode' : 'kimpanel-label';
        this.auxText.set_text(mode ? (text === '拼' ? '中' : '英') : text);
        if (!this.auxText.visible) {
            this.auxText.show();
        }
    }
    setPreeditText(text, pos) {
        let charArray = [...text ];
        let cat = charArray.slice(0, pos).join('') + "|" +
                  charArray.slice(pos).join('');
        this.preeditText.set_text(cat);
        if (!this.preeditText.visible)
            this.preeditText.show();
    }
    _buildList() {
        this._stacked = this.kimpanel.isLookupTableVertical();
        this._expanded = false;
        this._wheel = 0;
        this._strip = new St.BoxLayout({reactive: true, visible: false});
        this.lookupTableLayout = new St.BoxLayout({x_expand: true});
        this._strip.add_child(this.lookupTableLayout);
        this.layout.add_child(this._strip);
        this._actions = new St.BoxLayout({style_class: 'ime-actions'});
        this._strip.add_child(this._actions);
        const button = (name, symbol, callback) => {
            const icon = new St.Icon({icon_name: symbol + '-symbolic', style_class: 'ime-chevron'});
            const b = new St.Button({style_class: 'ime-control', accessible_name: name,
                can_focus: false, child: icon, track_hover: true});
            b.connect('clicked', callback);
            this._actions.add_child(b);
            return b;
        };
        this._back = button('上一页', 'go-previous', () => this._page(-1));
        this._next = button('下一页', 'go-next', () => this._page(1));
        this._expand = button('展开候选词', 'go-down', () => {
            this._expanded = !this._expanded;
            this._orient();
            this._fade(this.lookupTableLayout);
        });
        this._strip.connect('scroll-event', (_actor, event) => {
            // Wheels and touchpads deliver both a native and an emulated event.
            if (event.get_flags() & Clutter.EventFlags.FLAG_POINTER_EMULATED)
                return Clutter.EVENT_STOP;
            const dir = event.get_scroll_direction();
            if (dir === Clutter.ScrollDirection.SMOOTH) {
                const [dx, dy] = event.get_scroll_delta();
                const delta = Math.abs(dx) > Math.abs(dy) ? dx : dy;
                const now = GLib.get_monotonic_time();
                if (now - this._lastScroll > 300000 || this._wheel * delta < 0)
                    this._wheel = 0;
                this._lastScroll = now;
                this._wheel += delta;
                if (Math.abs(this._wheel) < 1)
                    return Clutter.EVENT_STOP;
                this._page(Math.sign(this._wheel));
                this._wheel = 0;
            } else {
                this._page([Clutter.ScrollDirection.UP, Clutter.ScrollDirection.LEFT].includes(dir) ? -1 : 1);
            }
            return Clutter.EVENT_STOP;
        });
        this._orient();
    }

    _page(step) {
        const k = this.kimpanel;
        if (!k?.showLookupTable || !(step > 0 ? k.hasNext : k.hasPrev))
            return;
        if (!this._stacked && !this._expanded) {
            // Don't move a page button out from under the pointer.
            const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
            this._pageWidth = Math.round(this._strip.width / scale);
        }
        k.emit(step > 0 ? 'LookupTablePageDown' : 'LookupTablePageUp');
    }

    _fade(actor) {
        if (!useMotion())
            return;
        actor.remove_transition('opacity');
        actor.opacity = 108;
        actor.ease({opacity: 255, duration: 83, mode: Clutter.AnimationMode.LINEAR});
    }

    _orient() {
        const vertical = this._stacked || this._expanded;
        this.lookupTableLayout.orientation = this._strip.orientation =
            vertical ? Clutter.Orientation.VERTICAL : Clutter.Orientation.HORIZONTAL;
        this._layoutWidth(vertical);
        this._actions.x_align = vertical ? Clutter.ActorAlign.END : Clutter.ActorAlign.CENTER;
        this._expand.visible = !this._stacked && this.lookupTableLayout.get_n_children() > 1;
        this._expand.accessible_name = this._expanded ? '收起候选词' : '展开候选词';
        this._expand.child.icon_name = this._expanded ? 'pan-up-symbolic' : 'pan-down-symbolic';
        this._actions.visible = this._expand.visible || this._back.visible;
    }

    _layoutWidth(vertical) {
        const min = vertical ? 0 : Math.max(this._edgeWidth || 0, this._pageWidth || 0);
        if (this._min === min)
            return;
        this._min = min;
        this._strip.style = min ? 'min-width: ' + min + 'px;' : '';
    }

    _newItem(index) {
        const row = new St.BoxLayout({x_expand: true});
        const item = new St.Button({style_class: 'ime-choice', child: row,
            can_focus: false, track_hover: true, x_expand: true, x_align: Clutter.ActorAlign.FILL,
            clip_to_allocation: true});
        const center = {y_align: Clutter.ActorAlign.CENTER};
        item.mark = new St.Widget({...center, style_class: 'ime-accent', opacity: 0, scale_y: 0.25});
        item.mark.set_pivot_point(0.5, 0.5);
        item.number = createLabel({...center, style_class: 'ime-number'});
        item.word = createLabel({...center, style_class: 'ime-word', style: this.text_style});
        item.word.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        item.word.clutter_text.set_single_line_mode(true);
        row.add_child(item.mark);
        row.add_child(item.number);
        row.add_child(item.word);
        item.connect('clicked', () => {
            if (this.kimpanel?.showLookupTable && this.kimpanel.label[index])
                this.kimpanel.selectCandidate(index);
        });
        item.connect('notify::pressed', () => {
            item.word.ease({scale_x: item.pressed ? 0.95 : 1, scale_y: item.pressed ? 0.95 : 1,
                duration: useMotion() ? 167 : 0, mode: Clutter.AnimationMode.LINEAR});
            for (const axis of ['scale-x', 'scale-y'])
                item.word.get_transition(axis)?.set_cubic_bezier_progress(...(item.pressed ? arrive : arrange));
        });
        item.word.set_pivot_point(0.5, 0.5);
        this.lookupTableLayout.add_child(item);
        return item;
    }

    setLookupTable(label, table, visible) {
        const len = visible ? table.length : 0;
        const items = this.lookupTableLayout.get_children();
        while (items.length > len)
            items.pop().destroy();
        this._strip.visible = len > 0;
        if (!len) {
            this._expanded = false;
            this._pageWidth = this._edgeWidth = 0;
            this._wheel = 0;
            return;
        }
        for (let i = 0; i < len; i++) {
            const item = items[i] ?? this._newItem(i);
            const number = (label[i] ?? '').trim().replace(/^(\d+)[.、]$/, '$1');
            const word = table[i].replace(/[\r\n\u2028\u2029]+/gu, ' ')
                .replace(/([\u{1F000}-\u{1FAFF}])(?![\uFE0E\uFE0F\u200D\u{1F3FB}-\u{1F3FF}])/gu,
                    (c, cp) => /\p{Extended_Pictographic}/u.test(cp) && !/\p{Emoji_Presentation}/u.test(cp) ? cp + '\uFE0F' : cp);
            item.reactive = Boolean(label[i]);
            if (item.number.text !== number || item.word.text !== word) {
                item.number.text = number;
                item.number.visible = Boolean(number);
                item.word.text = word;
                item.accessible_name = [number, word].join(' ').trim();
            }
        }
        const {hasPrev, hasNext} = this.kimpanel;
        this._back.visible = this._next.visible = hasPrev || hasNext;
        this._back.reactive = hasPrev;
        this._next.reactive = hasNext;
        this._back.opacity = hasPrev ? 255 : 78;
        this._next.opacity = hasNext ? 255 : 78;
        this._orient();
    }

    setLookupTableCursor(cursor) {
        for (const [index, item] of this.lookupTableLayout.get_children().entries()) {
            const on = index === cursor;
            if (item.activeChoice === on)
                continue;
            item.activeChoice = on;
            if (on)
                item.add_style_pseudo_class('selected');
            else
                item.remove_style_pseudo_class('selected');
            const animate = item.mapped && useMotion();
            item.mark.ease({opacity: on ? 255 : 0, duration: animate ? 83 : 0,
                mode: Clutter.AnimationMode.LINEAR});
            item.mark.ease({scale_y: on ? 1 : .25, duration: animate ? 167 : 0,
                mode: Clutter.AnimationMode.LINEAR});
            item.mark.get_transition('scale-y')?.set_cubic_bezier_progress(...(on ? arrive : release));
        }
    }
    setVertical(vertical) {
        this._stacked = vertical;
        this._orient();
    }
    updateFont(textStyle) {
        this.text_style = textStyle;
        this.auxText.set_style(textStyle);
        this.preeditText.set_style(textStyle);
        for (const item of this.lookupTableLayout.get_children())
            item.word.set_style(textStyle);
    }
    hideAux() {
        if (this.auxText.visible)
            this.auxText.hide();
    }
    hidePreedit() {
        if (this.preeditText.visible)
            this.preeditText.hide();
    }

    // A GNOME modal grab only dispatches pointer events to its own subtree.
    // The Start menu uses a full-stage layer with the same origin as uiGroup.
    attachSearch(layer, entry) {
        if (!this.panel || this._searchLayer || this.panel.get_parent() !== Main.uiGroup)
            return;
        this._searchLayer = layer;
        this._searchEntry = entry;
        Main.layoutManager.removeChrome(this.panel);
        layer.add_child(this.panel);
        layer.connectObject('destroy', () => this.detachSearch(layer), this.panel);
    }

    detachSearch(layer) {
        if (!this.panel || this._searchLayer !== layer)
            return;
        layer.disconnectObject(this.panel);
        this._searchLayer = this._searchEntry = null;
        this.hide(true);
        if (this.panel.get_parent() === layer) {
            layer.remove_child(this.panel);
            Main.layoutManager.addChrome(this.panel);
        }
    }

    _follow(window) {
        if(this._tracking===window)return;
        this._tracking?.disconnectObject(this.panel);
        this._tracking=window;
        if (window) window.connectObject('position-changed',()=>{
            if(this.visible && this.kimpanel && global.display.focus_window===window)
                this.updatePosition();
        }, 'unmanaged',()=> { this._tracking=null; },this.panel);
    }
    updatePosition() {
        let kimpanel = this.kimpanel;
        let x = kimpanel.x;
        let y = kimpanel.y;
        let w = kimpanel.w;
        let h = kimpanel.h;
        let rect;
        const focusWindow = global.display.focus_window;
        if (kimpanel.relative && focusWindow) {
            let shellScale =
                St.ThemeContext.get_for_stage(global.stage).scale_factor;
            rect = new Mtk.Rectangle({
                x : x * (shellScale / kimpanel.scale),
                y : y * (shellScale / kimpanel.scale),
                width : w * (shellScale / kimpanel.scale),
                height : h * (shellScale / kimpanel.scale)}
            );
            rect = focusWindow.protocol_to_stage_rect(rect);
            let window =
                focusWindow.get_buffer_rect();
            if (window) {
                rect.x += window.x;
                rect.y += window.y;
            }
        } else {
            rect = new Mtk.Rectangle({x : x, y : y, width : w, height : h});
            if (focusWindow) {
                rect = focusWindow.protocol_to_stage_rect(rect);
            }
        }
        // Shell sometimes reports the first preedit rectangle after processing
        // the first one or two keys. Use the actual insertion point in St.Entry.
        if (this._searchEntry && !kimpanel.relative &&
            this._searchEntry.contains(global.stage.get_key_focus())) {
            const text = this._searchEntry.clutter_text;
            const pos = text.get_cursor_position();
            const [valid, offset, top, height] = text.position_to_coords(
                pos < 0 ? [...text.get_text()].length : pos);
            if (valid) {
                const [tx, ty] = text.get_transformed_position();
                rect.x = Math.round(tx + offset);
                rect.y = Math.round(ty + top);
                rect.height = Math.max(1, Math.round(height));
            }
        }
        // Based on the implementation, it should always return an index
        // Unless there is no monitor at all.
        let monitorIndex = global.display.get_monitor_index_for_rect(rect);
        let monitor = null;
        if (monitorIndex >= 0 && monitorIndex < Main.layoutManager.monitors.length) {
            monitor = Main.layoutManager.getWorkAreaForMonitor(monitorIndex);
        }

        x = rect.x;
        y = rect.y;
        w = 1; // Align to the leading edge of a block cursor.
        h = rect.height;

        let panel_height = this.panel.get_height();

        if (h == 0) {
            h = 20;
            y = y - 20;
        }

        // Cap the position within monitor.
        if (monitor) {
            if (y + panel_height + h >= monitor.y + monitor.height) {
                this._arrowSide = St.Side.BOTTOM;

                if (y + h >= monitor.y + monitor.height) {
                    y = monitor.y + monitor.height - 1;
                    h = 1;
                }
            } else {
                this._arrowSide = St.Side.TOP;
            }

            if (x < monitor.x) {
                x = monitor.x;
            }
            if (x >= monitor.x + monitor.width) {
                x = monitor.x + monitor.width - 1;
            }
        }

        if (monitor && this._strip.visible) {
            const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
            const room = (monitor.x + monitor.width - x) / scale;
            const reserve = Math.min(570, Math.floor(monitor.width / scale) - 30);
            this._edgeWidth = room < reserve + 12 ? Math.max(0, reserve) : 0;
            this._layoutWidth(this._expanded || this._stacked);
        }
        // BoxPointer reads transformed extents during its own allocation.
        // Translate the invisible anchor now, independently of sibling order.
        this._cursor.set_translation(x, y, 0);
        this._cursor.set_size((w == 0 ? 1 : w), (h == 0 ? 1 : h));

        this.panel._arrowSide = this._arrowSide;

        this.visible = kimpanel.showAux || kimpanel.showPreedit ||
                       kimpanel.showLookupTable;
        this._follow(this.visible && kimpanel.relative ? focusWindow : null);
        if (this.visible) {
            this._presentAt(x, y, h);
        } else {
            this.hide();
        }
    }

    _cancelSpotWait() {
        if (this._spotWait)
            GLib.source_remove(this._spotWait);
        this._spotWait = 0;
    }

    _presentAt(x, y, h) {
        // The next lookup can beat its caret rectangle over D-Bus. Never
        // repurpose a still-visible exit animation for a different word.
        if (this._closing) {
            this._closing = false;
            this.layout.remove_all_transitions();
            this.panel.close(BoxPointer.PopupAnimation.NONE);
            this.layout.translation_y = 0;
        }
        const last = this._shownSpot;
        if (!this.panel.visible && last && x === last.x && y === last.y && h === last.h) {
            // Some clients legitimately reuse the same spot and send no
            // new rectangle. Bound the wait once, independent of key repeat.
            if (!this._spotWait) {
                this._spotWait = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 50, () => {
                    this._spotWait = 0;
                    if (this.visible && this.kimpanel && !Main.sessionMode.isLocked)
                        this.show();
                    return GLib.SOURCE_REMOVE;
                });
            }
            return;
        }
        this._cancelSpotWait();
        this._shownSpot = {x, y, h};
        this.show();
    }

    show() {
        this.panel.setPosition(this._cursor, 0.0);
        if (this.panel.visible && !this._closing)
            return;
        // Only the content moves vertically. Keep the leading edge fixed.
        this._closing = false;
        this.layout.remove_all_transitions();
        this._strip.reactive = this._expand.reactive = true;
        if (!this.panel.visible) {
            this.layout.opacity = 255;
            this.layout.translation_y = this._offset(10);
            this.panel.open(BoxPointer.PopupAnimation.NONE);
        }
        this.panel.get_parent().set_child_above_sibling(this.panel, null);
        this._animate(true);
    }

    _offset(n) {
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        return n * scale * (this._arrowSide === St.Side.TOP ? 1 : -1);
    }

    _animate(enter) {
        const target = {translation_y: enter ? 0 : this._offset(10)};
        if (!useMotion()) {
            this.layout.set(target);
            if (!enter)
                this._finishHide();
            return;
        }
        this.layout.ease({...target, duration: enter ? 250 : 167,
            mode: Clutter.AnimationMode.LINEAR,
            onComplete: () => {
                if (!enter && this._closing)
                    this._finishHide();
            }});
        if (this.panel.visible)
            this.layout.get_transition('translation-y')?.set_cubic_bezier_progress(...(enter ? arrive : release));
    }

    hide(immediate = false) {
        this._cancelSpotWait();
        if (immediate)
            this._shownSpot = null;
        this.visible = false;
        this._follow(null);
        if (!this.panel.visible)
            return;
        if (immediate || Main.sessionMode.isLocked || !this.panel.mapped) {
            this._closing = false;
            this.layout.remove_all_transitions();
            this._finishHide();
            return;
        }
        if (this._closing)
            return;
        this._closing = true;
        this.layout.remove_all_transitions();
        this._expanded = false;
        this._pageWidth = this._edgeWidth = this._wheel = 0;
        this._strip.reactive = this._expand.reactive = false;
        this._back.reactive = this._next.reactive = false;
        for (const item of this.lookupTableLayout.get_children())
            item.reactive = false;
        this._animate(false);
    }

    _finishHide() {
        this._closing = false;
        this.panel.close(BoxPointer.PopupAnimation.NONE);
        this.layout.translation_y = 0;
        this.setLookupTable([], [], false);
        this.hideAux();
        this.hidePreedit();
    }
}
