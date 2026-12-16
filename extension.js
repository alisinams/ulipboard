// Ulipboard: a Windows-style clipboard history for GNOME Shell.
// Press Super+V, pick a recent copy, and it is pasted into the focused window.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {ensureActorVisibleInScrollView} from 'resource:///org/gnome/shell/misc/animationUtils.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

const CLIPBOARD = St.ClipboardType.CLIPBOARD;
const MAX_ITEM_LENGTH = 512 * 1024;       // ignore copies bigger than this
const PREVIEW_LENGTH = 220;
const PANEL_WIDTH = 440;
const SAVE_DELAY_MS = 1500;

// Password managers mark secrets with these MIME types; never record them.
const SECRET_MIME_TYPES = [
    'x-kde-passwordManagerHint',
    'application/x-keepassxc-secret',
];

// Terminals paste with Ctrl+Shift+V instead of Ctrl+V.
const TERMINAL_HINTS = [
    'terminal', 'console', 'kgx', 'ptyxis', 'kitty', 'alacritty', 'konsole',
    'tilix', 'terminator', 'wezterm', 'ghostty', 'foot', 'xterm', 'urxvt',
    'blackbox', 'warp', 'guake', 'tilda', 'yakuake', 'contour', 'rio',
];

// evdev key codes (linux/input-event-codes.h). Using key codes instead of
// keyvals makes the paste shortcut work on non-Latin layouts too.
const KEY_LEFTCTRL = 29;
const KEY_LEFTSHIFT = 42;
const KEY_V = 47;

/* ------------------------------------------------------------------ */
/* History store                                                       */
/* ------------------------------------------------------------------ */

class History {
    constructor(settings) {
        this._settings = settings;
        this._dir = GLib.build_filenamev([GLib.get_user_data_dir(), 'ulipboard']);
        this._file = GLib.build_filenamev([this._dir, 'history.json']);
        this._saveId = 0;
        this.items = [];
        this._load();
    }

    _load() {
        if (!this._settings.get_boolean('save-history'))
            return;
        try {
            const [ok, bytes] = GLib.file_get_contents(this._file);
            if (!ok)
                return;
            const data = JSON.parse(new TextDecoder().decode(bytes));
            if (Array.isArray(data?.items)) {
                this.items = data.items
                    .filter(i => typeof i?.text === 'string' && i.text.length > 0)
                    .map(i => ({text: i.text, pinned: !!i.pinned, time: i.time ?? 0}));
            }
        } catch {
            // No history yet, or an unreadable file: start empty.
        }
    }

    saveNow() {
        if (this._saveId) {
            GLib.source_remove(this._saveId);
            this._saveId = 0;
        }
        try {
            if (!this._settings.get_boolean('save-history')) {
                if (GLib.file_test(this._file, GLib.FileTest.EXISTS))
                    GLib.unlink(this._file);
                return;
            }
            GLib.mkdir_with_parents(this._dir, 0o700);
            const json = JSON.stringify({version: 1, items: this.items});
            GLib.file_set_contents(this._file, json);
            GLib.chmod(this._file, 0o600);
        } catch (e) {
            console.error(`Ulipboard: could not save history: ${e.message}`);
        }
    }

    _scheduleSave() {
        if (this._saveId)
            return;
        this._saveId = GLib.timeout_add(GLib.PRIORITY_LOW, SAVE_DELAY_MS, () => {
            this._saveId = 0;
            this.saveNow();
            return GLib.SOURCE_REMOVE;
        });
    }

    _trim() {
        const limit = this._settings.get_int('history-size');
        let unpinned = 0;
        this.items = this.items.filter(item => item.pinned || ++unpinned <= limit);
    }

    add(text) {
        if (!text || !text.trim() || text.length > MAX_ITEM_LENGTH)
            return;
        const existing = this.items.findIndex(i => i.text === text);
        let pinned = false;
        if (existing >= 0) {
            pinned = this.items[existing].pinned;
            this.items.splice(existing, 1);
        }
        this.items.unshift({text, pinned, time: Date.now()});
        this._trim();
        this._scheduleSave();
    }

    remove(item) {
        this.items = this.items.filter(i => i !== item);
        this._scheduleSave();
    }

    applyLimit() {
        this._trim();
        this._scheduleSave();
    }

    togglePin(item) {
        item.pinned = !item.pinned;
        this._trim();
        this._scheduleSave();
    }

    clearUnpinned() {
        this.items = this.items.filter(i => i.pinned);
        this._scheduleSave();
    }

    // Pinned items first, then the rest, each group newest first.
    ordered() {
        return [
            ...this.items.filter(i => i.pinned),
            ...this.items.filter(i => !i.pinned),
        ];
    }

    destroy() {
        this.saveNow();
    }
}

/* ------------------------------------------------------------------ */
/* Popup                                                               */
/* ------------------------------------------------------------------ */

function previewOf(text) {
    const flat = text.replace(/\s+/g, ' ').trim();
    return flat.length > PREVIEW_LENGTH ? `${flat.slice(0, PREVIEW_LENGTH)}…` : flat;
}

const UlipboardPopup = GObject.registerClass({
    Signals: {'chosen': {param_types: [GObject.TYPE_STRING]}},
}, class UlipboardPopup extends St.Widget {
    _init(history) {
        super._init({reactive: true, x: 0, y: 0});
        this.add_constraint(new Clutter.BindConstraint({
            source: global.stage,
            coordinate: Clutter.BindCoordinate.ALL,
        }));

        this._history = history;
        this._rows = [];
        this._selected = 0;
        this._grab = null;

        this._panel = new St.BoxLayout({
            style_class: 'ulipboard-panel',
            orientation: Clutter.Orientation.VERTICAL,
            width: PANEL_WIDTH,
        });
        this.add_child(this._panel);

        // Header: title + "Clear all"
        const header = new St.BoxLayout({style_class: 'ulipboard-header'});
        header.add_child(new St.Label({
            text: 'Clipboard',
            style_class: 'ulipboard-title',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        }));
        const clearButton = new St.Button({
            label: 'Clear all',
            style_class: 'ulipboard-clear',
            can_focus: false,
        });
        clearButton.connect('clicked', () => {
            this._history.clearUnpinned();
            this._refresh();
        });
        header.add_child(clearButton);
        this._panel.add_child(header);

        // Search
        this._entry = new St.Entry({
            style_class: 'ulipboard-search',
            hint_text: 'Type to search…',
            can_focus: true,
        });
        this._entry.clutter_text.connect('text-changed', () => {
            this._selected = 0;
            this._refresh();
        });
        this._entry.clutter_text.connect('key-press-event',
            (_actor, event) => this._onKeyPress(event));
        this._panel.add_child(this._entry);

        // List
        this._list = new St.BoxLayout({
            style_class: 'ulipboard-list',
            orientation: Clutter.Orientation.VERTICAL,
        });
        this._scroll = new St.ScrollView({
            style_class: 'ulipboard-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            overlay_scrollbars: true,
            child: this._list,
        });
        this._panel.add_child(this._scroll);

        this._panel.add_child(new St.Label({
            style_class: 'ulipboard-hint',
            text: '↑↓ select · Enter paste · Ctrl+P pin · Shift+Del remove · Esc close',
        }));

        // Click outside the panel closes the popup.
        this.connect('button-press-event', (_actor, event) => {
            const [x, y] = event.get_coords();
            const [px, py] = this._panel.get_transformed_position();
            const [pw, ph] = this._panel.get_transformed_size();
            if (x < px || y < py || x > px + pw || y > py + ph) {
                this.close();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

        Main.layoutManager.connectObject('system-modal-opened', () => this.close(), this);
        Main.uiGroup.add_child(this);
    }

    open() {
        this._refresh();
        this._place();

        this._grab = Main.pushModal(this, {actionMode: Shell.ActionMode.POPUP});
        this._entry.grab_key_focus();

        this._panel.opacity = 0;
        this._panel.ease({
            opacity: 255,
            duration: 120,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });
        return true;
    }

    close() {
        if (this._closed)
            return;
        this._closed = true;
        if (this._grab) {
            Main.popModal(this._grab);
            this._grab = null;
        }
        this.destroy();
    }

    // Show the panel next to the mouse pointer, kept inside its monitor.
    _place() {
        const [pointerX, pointerY] = global.get_pointer();
        const index = global.display.get_current_monitor();
        const monitor = Main.layoutManager.monitors[index] ?? Main.layoutManager.primaryMonitor;
        const workArea = Main.layoutManager.getWorkAreaForMonitor(monitor.index);

        const maxHeight = Math.floor(workArea.height * 0.7);
        this._scroll.style = `max-height: ${Math.max(160, maxHeight - 140)}px;`;

        const [, natHeight] = this._panel.get_preferred_height(PANEL_WIDTH);
        const height = Math.min(natHeight, maxHeight);

        const margin = 12;
        let x = pointerX + 8;
        let y = pointerY + 8;
        x = Math.min(x, workArea.x + workArea.width - PANEL_WIDTH - margin);
        y = Math.min(y, workArea.y + workArea.height - height - margin);
        x = Math.max(x, workArea.x + margin);
        y = Math.max(y, workArea.y + margin);
        this._panel.set_position(Math.round(x), Math.round(y));
    }

    _visibleItems() {
        const query = this._entry.get_text().trim().toLowerCase();
        const items = this._history.ordered();
        return query ? items.filter(i => i.text.toLowerCase().includes(query)) : items;
    }

    _refresh() {
        this._list.destroy_all_children();
        this._rows = [];
        const items = this._visibleItems();

        if (items.length === 0) {
            this._list.add_child(new St.Label({
                style_class: 'ulipboard-empty',
                text: this._history.items.length === 0
                    ? 'Nothing copied yet.\nCopy some text and it will show up here.'
                    : 'No matches.',
                x_align: Clutter.ActorAlign.CENTER,
            }));
            return;
        }

        items.forEach((item, index) => {
            const row = new St.BoxLayout({
                style_class: 'ulipboard-row',
                reactive: true,
                track_hover: true,
            });
            if (item.pinned)
                row.add_style_class_name('pinned');

            const body = new St.Button({
                style_class: 'ulipboard-item',
                x_expand: true,
                can_focus: false,
            });
            const label = new St.Label({
                text: previewOf(item.text),
                style_class: 'ulipboard-item-label',
                x_expand: true,
            });
            label.clutter_text.line_wrap = true;
            body.set_child(label);
            body.connect('clicked', () => this._choose(item));
            row.add_child(body);

            const pin = new St.Button({
                style_class: 'ulipboard-action ulipboard-pin',
                child: new St.Icon({icon_name: 'view-pin-symbolic', icon_size: 14}),
                can_focus: false,
                y_align: Clutter.ActorAlign.CENTER,
            });
            pin.connect('clicked', () => {
                this._history.togglePin(item);
                this._refresh();
            });
            row.add_child(pin);

            const remove = new St.Button({
                style_class: 'ulipboard-action',
                child: new St.Icon({icon_name: 'window-close-symbolic', icon_size: 14}),
                can_focus: false,
                y_align: Clutter.ActorAlign.CENTER,
            });
            remove.connect('clicked', () => {
                this._history.remove(item);
                this._refresh();
            });
            row.add_child(remove);

            row.connect('notify::hover', () => {
                if (row.hover)
                    this._select(index, false);
            });

            this._list.add_child(row);
            this._rows.push({row, item});
        });

        this._select(Math.min(this._selected, this._rows.length - 1), true);
    }

    _select(index, scroll) {
        if (this._rows.length === 0)
            return;
        index = Math.max(0, Math.min(index, this._rows.length - 1));
        this._rows[this._selected]?.row.remove_style_pseudo_class('selected');
        this._selected = index;
        const {row} = this._rows[index];
        row.add_style_pseudo_class('selected');
        if (scroll)
            ensureActorVisibleInScrollView(this._scroll, row);
    }

    _choose(item) {
        this.emit('chosen', item.text);
        this.close();
    }

    _onKeyPress(event) {
        const symbol = event.get_key_symbol();
        const state = event.get_state();
        const ctrl = (state & Clutter.ModifierType.CONTROL_MASK) !== 0;
        const shift = (state & Clutter.ModifierType.SHIFT_MASK) !== 0;
        const current = this._rows[this._selected]?.item;

        switch (symbol) {
        case Clutter.KEY_Escape:
            this.close();
            return Clutter.EVENT_STOP;
        case Clutter.KEY_Down:
            this._select(this._selected + 1, true);
            return Clutter.EVENT_STOP;
        case Clutter.KEY_Up:
            this._select(this._selected - 1, true);
            return Clutter.EVENT_STOP;
        case Clutter.KEY_Page_Down:
            this._select(this._selected + 6, true);
            return Clutter.EVENT_STOP;
        case Clutter.KEY_Page_Up:
            this._select(this._selected - 6, true);
            return Clutter.EVENT_STOP;
        case Clutter.KEY_Return:
        case Clutter.KEY_KP_Enter:
        case Clutter.KEY_ISO_Enter:
            if (current)
                this._choose(current);
            return Clutter.EVENT_STOP;
        case Clutter.KEY_Delete:
        case Clutter.KEY_KP_Delete:
            if (current && (shift || this._entry.get_text() === '')) {
                this._history.remove(current);
                this._refresh();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        }

        if (ctrl && (symbol === Clutter.KEY_p || symbol === Clutter.KEY_P) && current) {
            this._history.togglePin(current);
            this._refresh();
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    }
});

/* ------------------------------------------------------------------ */
/* Extension                                                           */
/* ------------------------------------------------------------------ */

export default class UlipboardExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._history = new History(this._settings);
        this._clipboard = St.Clipboard.get_default();
        this._popup = null;
        this._pasteTimeoutId = 0;
        this._virtualKeyboard = null;

        this._selection = global.display.get_selection();
        this._selection.connectObject('owner-changed',
            (_sel, type, source) => this._onOwnerChanged(type, source), this);

        this._settings.connectObject(
            'changed::history-size', () => this._history.applyLimit(),
            'changed::save-history', () => this._history.saveNow(),
            this);

        Main.wm.addKeybinding('toggle-ulipboard', this._settings,
            Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
            Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW,
            () => this._toggle());

        // Record whatever is on the clipboard right now.
        this._readClipboard();
    }

    disable() {
        Main.wm.removeKeybinding('toggle-ulipboard');
        this._selection?.disconnectObject(this);
        this._settings?.disconnectObject(this);
        if (this._pasteTimeoutId) {
            GLib.source_remove(this._pasteTimeoutId);
            this._pasteTimeoutId = 0;
        }
        this._popup?.close();
        this._popup = null;
        this._history?.destroy();
        this._history = null;
        this._virtualKeyboard = null;
        this._selection = null;
        this._clipboard = null;
        this._settings = null;
    }

    _onOwnerChanged(type, source) {
        if (type !== Meta.SelectionType.SELECTION_CLIPBOARD || !source)
            return;
        let mimeTypes = [];
        try {
            mimeTypes = source.get_mimetypes() ?? [];
        } catch {}
        if (mimeTypes.some(m => SECRET_MIME_TYPES.includes(m)))
            return;
        this._readClipboard();
    }

    _readClipboard() {
        this._clipboard.get_text(CLIPBOARD, (_clip, text) => {
            if (text && this._history)
                this._history.add(text);
        });
    }

    _toggle() {
        if (this._popup) {
            this._popup.close();
            return;
        }
        const targetWindow = global.display.focus_window;
        this._popup = new UlipboardPopup(this._history);
        this._popup.connect('destroy', () => {
            this._popup = null;
        });
        this._popup.connect('chosen', (_popup, text) => this._paste(text, targetWindow));
        this._popup.open();
    }

    _paste(text, targetWindow) {
        this._clipboard.set_text(CLIPBOARD, text);
        this._history.add(text);

        if (!this._settings.get_boolean('auto-paste'))
            return;

        // Give the clipboard and window focus a moment to settle, then
        // press Ctrl+V (or Ctrl+Shift+V in terminals).
        if (this._pasteTimeoutId)
            GLib.source_remove(this._pasteTimeoutId);
        this._pasteTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 80, () => {
            this._pasteTimeoutId = 0;
            this._sendPasteKeys(this._isTerminal(targetWindow));
            return GLib.SOURCE_REMOVE;
        });
    }

    _isTerminal(window) {
        if (!window)
            return false;
        const ids = [window.get_wm_class(), window.get_wm_class_instance(),
            window.get_gtk_application_id(), window.get_sandboxed_app_id()]
            .filter(Boolean).map(s => s.toLowerCase());
        return ids.some(id => TERMINAL_HINTS.some(hint => id.includes(hint)));
    }

    _sendPasteKeys(withShift) {
        if (!this._virtualKeyboard) {
            const seat = global.stage.context.get_backend().get_default_seat();
            this._virtualKeyboard =
                seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        }
        const kb = this._virtualKeyboard;
        const now = () => GLib.get_monotonic_time();
        const {PRESSED, RELEASED} = Clutter.KeyState;

        kb.notify_key(now(), KEY_LEFTCTRL, PRESSED);
        if (withShift)
            kb.notify_key(now(), KEY_LEFTSHIFT, PRESSED);
        kb.notify_key(now(), KEY_V, PRESSED);
        kb.notify_key(now(), KEY_V, RELEASED);
        if (withShift)
            kb.notify_key(now(), KEY_LEFTSHIFT, RELEASED);
        kb.notify_key(now(), KEY_LEFTCTRL, RELEASED);
    }
}
