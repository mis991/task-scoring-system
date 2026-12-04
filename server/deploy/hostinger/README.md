# Live server: Hostinger VPS (set up 4 Dec 2026)

- **Address:** https://tasks.srv2190301.hstgr.cloud (VPS `srv2190301`, IP 189.72.178.102, KVM 2, Ubuntu 24.04)
- The VPS also runs n8n, fms and zv-insight in Docker, behind **Traefik** (ports 80/443, Let's Encrypt).
  So the bundled nginx script (`install-ubuntu.sh`) is **not** used here.

## How it is wired
```
browser --https--> Traefik (Let's Encrypt, renews by itself)
        --> relay container (alpine/socat, /docker/zv-task-hub/docker-compose.yml)
        --> app on the host, 172.17.0.1:8080 (docker0 only, not reachable from outside)
```
- App: `/opt/zv-task-hub`, systemd service `zv-task-hub` (user `zvtasks`), Node.js 22.
- `.env` (server only, not in git): `HOST=172.17.0.1`, `PORT=8080`, `BASE_URL=https://tasks.srv2190301.hstgr.cloud`.
- Service drop-in `docker.conf` (this folder) → `/etc/systemd/system/zv-task-hub.service.d/`.
- Backups: `server/data/backups` daily, copied nightly to `/var/backups/zv-task-hub` (kept 90 days).
- Deploy access: SSH key `zv-task-hub-deploy` (added in hPanel).

## Update the app after a merge
```powershell
.\server\deploy\upload-to-vps.ps1 root@189.72.178.102
ssh root@189.72.178.102 "cd /opt/zv-task-hub/server && npm ci --omit=dev && systemctl restart zv-task-hub"
```
`upload-to-vps.ps1` never sends `server/data` or `.env`, so the live data stays.

## Own domain later
Point e.g. `tasks.zvsteels.com` to 189.72.178.102, change the `Host(...)` rule in the compose file and `BASE_URL` in `.env`,
then `docker compose up -d` in `/docker/zv-task-hub` and `systemctl restart zv-task-hub`.
