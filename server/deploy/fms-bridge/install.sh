#!/bin/sh
# Installs (or updates) the FMS bridge. Run as root from this folder:  sh install.sh
# Undo:  systemctl disable --now zv-fms-bridge.timer
set -e
cd "$(dirname "$0")"
install -d -o root -g root -m 0755 /usr/local/lib/zv-fms-bridge
install -o root -g root -m 0644 fms-bridge.js /usr/local/lib/zv-fms-bridge/fms-bridge.js
install -o root -g root -m 0644 zv-fms-bridge.service zv-fms-bridge.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now zv-fms-bridge.timer
systemctl start zv-fms-bridge.service
ls -l /var/lib/zv-fms-bridge
