#!/usr/bin/env bash
# Optional: switch keyboard layout (input source) with Alt+Shift, like on Windows.
# Works with both the left and right Alt/Shift keys. Super+Space keeps working.
# Run with --undo to restore GNOME's defaults.
set -euo pipefail

SCHEMA=org.gnome.desktop.wm.keybindings

if [[ "${1:-}" == "--undo" ]]; then
    gsettings reset $SCHEMA switch-input-source
    gsettings reset $SCHEMA switch-input-source-backward
    echo "Layout switching shortcuts restored to GNOME defaults."
    exit 0
fi

# In layouts such as Persian (ir), the right Alt key is AltGr (ISO_Level3_Shift),
# not Alt_R, so the last two entries make right Alt+Shift work there too.
gsettings set $SCHEMA switch-input-source \
    "['<Super>space', 'XF86Keyboard', '<Alt>Shift_L', '<Shift>Alt_L', '<Alt>Shift_R', '<Shift>Alt_R', '<Mod5>Shift_R', '<Shift>ISO_Level3_Shift']"
gsettings set $SCHEMA switch-input-source-backward \
    "['<Shift><Super>space', '<Shift>XF86Keyboard']"

echo "Alt+Shift now switches between your keyboard layouts:"
gsettings get org.gnome.desktop.input-sources sources
