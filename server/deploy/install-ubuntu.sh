#!/usr/bin/env bash
# One-time install on a fresh Ubuntu 22.04 / 24.04 VPS. Run as root:  bash install-ubuntu.sh tasks.example.com
set -euo pipefail
DOMAIN="${1:?usage: bash install-ubuntu.sh <your-domain>}"
APP=/opt/zv-task-hub

# Node.js 22 LTS (built-in SQLite) + nginx + HTTPS certificate tool
curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
apt-get install -y nodejs nginx certbot python3-certbot-nginx sqlite3
node -e "require('node:sqlite')" || { echo "Node.js with built-in SQLite (22.13+) is required"; exit 1; }

id zvtasks >/dev/null 2>&1 || useradd --system --home "$APP" --shell /usr/sbin/nologin zvtasks
test -f "$APP/server/server.js" || { echo "Copy the project to $APP first (see README → VPS)"; exit 1; }
cd "$APP/server"
npm ci --omit=dev || npm install --omit=dev
mkdir -p data
if [ ! -f .env ]; then cp .env.example .env; sed -i "s#^BASE_URL=.*#BASE_URL=https://$DOMAIN#" .env; fi
chmod 600 .env
chown -R zvtasks:zvtasks "$APP/server/data" .env

cp deploy/zv-task-hub.service /etc/systemd/system/
sed "s/tasks.example.com/$DOMAIN/" deploy/nginx-zv-task-hub.conf > /etc/nginx/sites-available/zv-task-hub
ln -sf /etc/nginx/sites-available/zv-task-hub /etc/nginx/sites-enabled/zv-task-hub
rm -f /etc/nginx/sites-enabled/default
nginx -t && systemctl reload nginx
ufw allow OpenSSH >/dev/null 2>&1 || true; ufw allow 'Nginx Full' >/dev/null 2>&1 || true; ufw --force enable >/dev/null 2>&1 || true

# copy of every backup to a second folder every night (add an off-site copy too — README)
echo "30 3 * * * root mkdir -p /var/backups/zv-task-hub && cp -u $APP/server/data/backups/*.sqlite /var/backups/zv-task-hub/ && find /var/backups/zv-task-hub -mtime +90 -delete" > /etc/cron.d/zv-task-hub-backup

systemctl daemon-reload
systemctl enable zv-task-hub
echo
echo "Installed. Next:"
echo "  1. nano $APP/server/.env     → put SMTP_PASS (Gmail App Password), optional APP_PASSWORD"
echo "  2. systemctl start zv-task-hub && journalctl -u zv-task-hub -f    (first start loads all data once)"
echo "  3. certbot --nginx -d $DOMAIN    (free HTTPS)"
echo "  4. open https://$DOMAIN"
