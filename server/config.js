'use strict';
// Settings from server/.env (KEY=value lines) or the environment. See .env.example.
const fs = require('fs');
const path = require('path');
const envFile = process.env.ZV_ENV_FILE || path.join(__dirname, '.env');
if (fs.existsSync(envFile)) {
  fs.readFileSync(envFile, 'utf8').split(/\r?\n/).forEach(line => {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m || line.trim().startsWith('#')) return;
    let v = m[2];
    if (/^".*"$|^'.*'$/.test(v)) v = v.slice(1, -1);
    if (!(m[1] in process.env)) process.env[m[1]] = v;
  });
}
const E = process.env;
const DATA_DIR = path.resolve(__dirname, E.DATA_DIR || 'data');
const PORT = Number(E.PORT || 8080);
module.exports = {
  ENV_FILE: envFile,
  PORT,
  HOST: E.HOST || '127.0.0.1',
  BASE_URL: String(E.BASE_URL || ('http://localhost:' + PORT)).replace(/\/+$/, ''),
  APP_PASSWORD: E.APP_PASSWORD || '',
  SRC_DIR: path.resolve(__dirname, E.SRC_DIR || '../src'),
  DATA_DIR,
  DB_FILE: path.join(DATA_DIR, 'zv-task-hub.sqlite'),
  FILES_DIR: path.join(DATA_DIR, 'files'),
  BACKUP_DIR: path.join(DATA_DIR, 'backups'),
  LOG_DIR: path.join(DATA_DIR, 'logs'),
  BACKUP_KEEP_DAYS: Number(E.BACKUP_KEEP_DAYS || 60),
  MAX_BODY: 25 * 1024 * 1024,
  NO_JOBS: E.NO_JOBS === '1',
};
