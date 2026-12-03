'use strict';
/**
 * Admin commands (run on the server with the app STOPPED: sudo systemctl stop zv-task-hub):
 *   node cli.js status                      counts of every table + settings check
 *   node cli.js setup                       create / repair tables and load all data once (safe to repeat)
 *   node cli.js reload-delegation           = reloadDelegationFromOldSystem (wipe Delegation tab, load the old app's data again)
 *   node cli.js reload-checklist            = reloadChecklistFromOldSystem (wipe PC Checklist, load the 4 old checklist sheets again)
 *   node cli.js run <functionName>          run any server function, e.g. nightlyJob / dailyJob / queueJob / writeEmSheets_
 *   node cli.js backup                      write a backup copy now (data/backups)
 *   node cli.js restore <backup.sqlite>     replace the database by a backup (the current one is kept as *.before-restore)
 *   node cli.js set <KEY> <value>           change a setting, e.g. set TEST_MODE off
 */
const fs = require('fs');
const path = require('path');
const cfg = require('./config');

const [cmd, ...rest] = process.argv.slice(2);
if (!cmd || cmd === 'help') { console.log(fs.readFileSync(__filename, 'utf8').split('*/')[0]); process.exit(0); }

require('./pidlock').acquire(cfg.DATA_DIR, 'cli ' + cmd);

if (cmd === 'restore') {
  const src = path.resolve(rest[0] || '');
  if (!rest[0] || !fs.existsSync(src)) { console.error('Backup file not found: ' + src); process.exit(1); }
  const { DatabaseSync } = require('node:sqlite');
  const t = new DatabaseSync(src, { readOnly: true });
  const ok = t.prepare('PRAGMA integrity_check').get().integrity_check; t.close();
  if (ok !== 'ok') { console.error('That backup is damaged: ' + ok); process.exit(1); }
  const keep = cfg.DB_FILE + '.before-restore-' + Date.now();
  if (fs.existsSync(cfg.DB_FILE)) {
    const { Store } = require('./store');
    const cur = new Store(cfg.DB_FILE);
    cur.backup(keep);
    cur.close();   // must be closed BEFORE the file is replaced, or its journal would be written into the restored copy
    ['', '-wal', '-shm'].forEach(x => { try { fs.unlinkSync(cfg.DB_FILE + x); } catch (e) { /* none */ } });
  }
  fs.copyFileSync(src, cfg.DB_FILE + '.restoring');
  fs.renameSync(cfg.DB_FILE + '.restoring', cfg.DB_FILE);
  const chk = new DatabaseSync(cfg.DB_FILE);
  const after = chk.prepare('PRAGMA integrity_check').get().integrity_check; chk.close();
  if (after !== 'ok') { console.error('Restored copy failed its check (' + after + ') — the previous database is in ' + keep); process.exit(1); }
  console.log('Restored from ' + src + '\nPrevious database kept as ' + keep);
  process.exit(0);
}

const { Store } = require('./store');
const { createRuntime } = require('./gas');
const store = new Store(cfg.DB_FILE);
const log = (l, m) => (l === 'error' ? console.error : console.log)(m);
const rt = createRuntime({ store, srcDir: cfg.SRC_DIR, filesDir: cfg.FILES_DIR, baseUrl: cfg.BASE_URL, log });
const P = rt.ctx.PropertiesService.getScriptProperties();
const counts = () => rt.sheetNames().map(n => n + ': ' + Math.max(0, rt.ctx.SpreadsheetApp.getActive().getSheetByName(n).getLastRow() - 1)).join('\n  ');

try {
  if (cmd === 'status') {
    console.log('Database: ' + cfg.DB_FILE + '  (integrity: ' + store.integrity() + ')');
    console.log('Tables:\n  ' + (counts() || '(empty — run: node cli.js setup)'));
    ['TEST_MODE', 'TEST_EMAIL', 'AUTO_MAIL', 'REMINDER_HOUR', 'DEL_IMPORT_DAY', 'EM_UPDATED_AT', 'SRV_DAILY_DAY', 'SRV_NIGHTLY_DAY', 'SRV_BACKUP_DAY'].forEach(k => console.log('  ' + k + ' = ' + (P.getProperty(k) || '')));
    console.log('Public link: ' + cfg.BASE_URL + ' · email: ' + (process.env.SMTP_USER ? process.env.SMTP_USER + (process.env.SMTP_PASS ? ' (password set)' : ' (NO password)') : 'NOT SET'));
  } else if (cmd === 'setup') {
    rt.call('setup', []);
    P.setProperty('WEBAPP_URL', cfg.BASE_URL + '/exec'); rt.commit();
    console.log('Setup done.\n  ' + counts());
  } else if (cmd === 'reload-checklist') {
    console.log(JSON.stringify(rt.call('reloadChecklistFromOldSystem', []), null, 2));
  } else if (cmd === 'reload-delegation') {
    console.log(JSON.stringify(rt.call('reloadDelegationFromOldSystem', []), null, 2));
  } else if (cmd === 'run') {
    if (!rest[0] || !rt.has(rest[0])) throw new Error('Unknown function ' + rest[0]);
    const r = rt.call(rest[0], rest.slice(1).map(a => { try { return JSON.parse(a); } catch (e) { return a; } }));
    console.log(r === undefined ? 'done' : JSON.stringify(r, null, 2).slice(0, 20000));
  } else if (cmd === 'backup') {
    const f = path.join(cfg.BACKUP_DIR, 'zv-task-hub-' + new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-') + '-manual.sqlite');
    store.backup(f); console.log('Backup written: ' + f);
  } else if (cmd === 'set') {
    if (!rest[0]) throw new Error('Usage: node cli.js set KEY value');
    P.setProperty(rest[0], rest.slice(1).join(' ')); rt.commit(); console.log(rest[0] + ' = ' + P.getProperty(rest[0]));
  } else throw new Error('Unknown command ' + cmd + ' (node cli.js help)');
} catch (e) { console.error('ERROR: ' + ((e && e.stack) || e)); process.exitCode = 1; }
