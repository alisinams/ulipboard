#!/usr/bin/env bash
# Remove Ulipboard and give Super+V back to GNOME.
set -euo pipefail

UUID="ulipboard@alisinams.github.io"
DEST="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$UUID"
STATE_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/ulipboard"

gnome-extensions disable "$UUID" 2>/dev/null || true
python3 - "$(gsettings get org.gnome.shell enabled-extensions)" "$UUID" <<'PY' | xargs -0 gsettings set org.gnome.shell enabled-extensions
import ast, sys
raw, uuid = sys.argv[1], sys.argv[2]
exts = [e for e in ast.literal_eval(raw.removeprefix("@as ")) if e != uuid]
sys.stdout.write(str(exts))
PY

rm -rf "$DEST"

if [[ -f "$STATE_DIR/message-tray-shortcut.bak" ]]; then
    gsettings set org.gnome.shell.keybindings toggle-message-tray "$(cat "$STATE_DIR/message-tray-shortcut.bak")"
else
    gsettings reset org.gnome.shell.keybindings toggle-message-tray
fi

if [[ "${1:-}" == "--purge" ]]; then
    rm -rf "$STATE_DIR"
    echo "Ulipboard removed, history deleted."
else
    rm -f "$STATE_DIR/message-tray-shortcut.bak"
    echo "Ulipboard removed. Your history is still in $STATE_DIR (run with --purge to delete it)."
fi
