# Ulipboard

A Windows-style clipboard history for Ubuntu (GNOME). Press **Super+V** (the Windows key + V), pick one of your recent copies, and it is pasted into the window you were typing in.

![Ulipboard popup](docs/screenshot.png)

## Features

- **Super+V** opens a popup next to your mouse with your recent copies.
- **Auto-paste**: the item you pick goes straight into the focused app. Terminals get Ctrl+Shift+V, everything else gets Ctrl+V.
- **Search**: start typing to filter the list.
- **Pin** items you use often so they stay at the top and are never pushed out.
- **Remembers history** across logout and screen lock (optional).
- **Skips passwords** copied from password managers that mark them (KeePassXC, KDE).
- Works on **Wayland** and with any keyboard layout, including non-Latin ones like Persian.

## Requirements

- Ubuntu 25.04 or newer, or any Linux with **GNOME Shell 48, 49 or 50**
- `git` and `python3` (both are already on Ubuntu)

Check your GNOME version with:

```bash
gnome-shell --version
```

## Install

1. Download the code:

   ```bash
   git clone https://github.com/alisinams/ulipboard.git
   ```

2. Run the installer:

   ```bash
   cd ulipboard && ./install.sh
   ```

3. **Log out and log back in.** GNOME on Wayland only loads new extensions at login, so this is needed once.

4. Copy some text, then press **Super+V**.

The installer:

- copies the extension to `~/.local/share/gnome-shell/extensions/ulipboard@alisinams.github.io`,
- frees **Super+V**, which GNOME uses by default for the notification list (that list still opens with **Super+M**),
- turns the extension on.

Nothing needs `sudo`.

## Update

```bash
cd ulipboard && git pull && ./install.sh
```

Log out and back in to load the new version.

## Uninstall

```bash
cd ulipboard && ./uninstall.sh
```

This gives Super+V back to GNOME. Your history stays in `~/.local/share/ulipboard`; run `./uninstall.sh --purge` to delete it too.

## Keyboard shortcuts in the popup

| Key | Action |
| --- | --- |
| Type anything | Search |
| ↑ / ↓, Page Up / Page Down | Move the selection |
| Enter or click | Paste the selected item |
| Ctrl+P | Pin or unpin the selected item |
| Delete (with an empty search) or Shift+Delete | Remove the selected item |
| Esc or click outside | Close |

## Settings

Open the settings window with:

```bash
gnome-extensions prefs ulipboard@alisinams.github.io
```

Or change them from a terminal:

```bash
# Keep 100 recent copies (pinned items are extra)
gsettings --schemadir ~/.local/share/gnome-shell/extensions/ulipboard@alisinams.github.io/schemas \
  set org.gnome.shell.extensions.ulipboard history-size 100

# Only copy the item to the clipboard, don't paste it
gsettings --schemadir ~/.local/share/gnome-shell/extensions/ulipboard@alisinams.github.io/schemas \
  set org.gnome.shell.extensions.ulipboard auto-paste false

# Use a different shortcut, e.g. Ctrl+Alt+V
gsettings --schemadir ~/.local/share/gnome-shell/extensions/ulipboard@alisinams.github.io/schemas \
  set org.gnome.shell.extensions.ulipboard toggle-ulipboard "['<Control><Alt>v']"
```

| Setting | Default | Meaning |
| --- | --- | --- |
| `toggle-ulipboard` | `['<Super>v']` | Shortcut that opens the popup |
| `history-size` | `50` | How many recent copies to keep |
| `auto-paste` | `true` | Paste the chosen item right away |
| `save-history` | `true` | Keep history on disk across logins |

## Bonus: switch keyboard language with Alt+Shift

If you are used to Windows, you can make **Alt+Shift** switch between your keyboard layouts (for example English and Persian). Super+Space keeps working.

```bash
./scripts/alt-shift-layout.sh
```

To go back to GNOME's default:

```bash
./scripts/alt-shift-layout.sh --undo
```

## Privacy

History is stored as plain text in `~/.local/share/ulipboard/history.json`, readable only by your user. If you don't want anything written to disk, turn off `save-history`; the history then lives in memory and is cleared when you log out or lock the screen.

## Troubleshooting

**Super+V does nothing.** Make sure you logged out and back in after installing, then check the extension is on:

```bash
gnome-extensions info ulipboard@alisinams.github.io
```

`State` should be `ACTIVE`. If it says `ERROR`, look at the log:

```bash
journalctl --user -b -o cat /usr/bin/gnome-shell | grep -i ulipboard
```

**Super+V opens the notification list instead.** Run `./install.sh` again; it frees the shortcut.

**Pasting doesn't work in one app.** Turn off `auto-paste`, pick the item, and press Ctrl+V yourself.

## License

[MIT](LICENSE)
