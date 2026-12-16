import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

export default class UlipboardPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();

        const page = new Adw.PreferencesPage({
            title: 'General',
            icon_name: 'edit-paste-symbolic',
        });
        const group = new Adw.PreferencesGroup({
            title: 'Ulipboard',
            description: 'Press Super+V to open your clipboard history.',
        });
        page.add(group);

        const autoPaste = new Adw.SwitchRow({
            title: 'Paste automatically',
            subtitle: 'Paste the chosen item into the focused window',
        });
        settings.bind('auto-paste', autoPaste, 'active', Gio.SettingsBindFlags.DEFAULT);
        group.add(autoPaste);

        const saveHistory = new Adw.SwitchRow({
            title: 'Remember history',
            subtitle: 'Keep copies after logout and screen lock (stored in ~/.local/share/ulipboard)',
        });
        settings.bind('save-history', saveHistory, 'active', Gio.SettingsBindFlags.DEFAULT);
        group.add(saveHistory);

        const size = new Adw.SpinRow({
            title: 'History size',
            subtitle: 'Recent copies to keep (pinned items are extra)',
            adjustment: new Gtk.Adjustment({lower: 5, upper: 500, step_increment: 5}),
        });
        settings.bind('history-size', size, 'value', Gio.SettingsBindFlags.DEFAULT);
        group.add(size);

        window.add(page);
    }
}
