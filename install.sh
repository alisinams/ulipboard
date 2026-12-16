#!/usr/bin/env bash
# Install Ulipboard for the current user.
set -euo pipefail

UUID="ulipboard@alisinams.github.io"
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEST="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$UUID"
STATE_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/ulipboard"

if ! command -v gnome-shell >/dev/null 2>&1; then
    echo "Ulipboard needs GNOME Shell (Ubuntu's default desktop)." >&2
    exit 1
fi

echo "==> Installing files to $DEST"
mkdir -p "$DEST/schemas"
cp "$SRC"/metadata.json "$SRC"/extension.js "$SRC"/prefs.js "$SRC"/stylesheet.css "$DEST/"
cp "$SRC"/schemas/*.gschema.xml "$DEST/schemas/"
glib-compile-schemas "$DEST/schemas"

echo "==> Freeing Super+V (GNOME uses it for the notification list; Super+M still opens it)"
mkdir -p "$STATE_DIR"
current="$(gsettings get org.gnome.shell.keybindings toggle-message-tray)"
if [[ ! -f "$STATE_DIR/message-tray-shortcut.bak" ]]; then
    echo "$current" > "$STATE_DIR/message-tray-shortcut.bak"
fi
python3 - "$current" <<'PY' | xargs -0 gsettings set org.gnome.shell.keybindings toggle-message-tray
import ast, sys
keys = [k for k in ast.literal_eval(sys.argv[1].removeprefix("@as ")) if k.lower() != "<super>v"]
sys.stdout.write(str(keys or ["<Super>m"]))
PY

echo "==> Enabling the extension"
gsettings set org.gnome.shell disable-user-extensions false
if ! gnome-extensions enable "$UUID" 2>/dev/null; then
    # GNOME on Wayland only notices new extensions after you log in again,
    # so add it to the enabled list directly; it starts on next login.
    python3 - "$(gsettings get org.gnome.shell enabled-extensions)" "$UUID" <<'PY' | xargs -0 gsettings set org.gnome.shell enabled-extensions
import ast, sys
raw, uuid = sys.argv[1], sys.argv[2]
exts = ast.literal_eval(raw.removeprefix("@as "))
if uuid not in exts:
    exts.append(uuid)
sys.stdout.write(str(exts))
PY
    echo
    echo "Done. Log out and log back in once, then press Super+V."
else
    echo
    echo "Done. Press Super+V to open your clipboard history."
fi
