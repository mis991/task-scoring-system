'use strict';
/**
 * Old vs New check for Last Week, run on a COPY of the local database (the running app is not touched).
 *   node tools/em-compare-report.js [YYYY-MM-DD]      (date = "today"; default: the real today)
 * Reads the 5 FMS sheets and the old EM dashboard through the service account in .env (read only),
 * then writes data/em-checks/<Monday>.md and .json and prints the summary.
 * Nothing is written to any Google Sheet: the copy's live EM sheet is switched off, and gas.js refuses
 * writes to the FMS sheets and the old dashboard.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const cfg = require('../config');
const { DatabaseSync } = require('node:sqlite');

const today = process.argv[2] || '';
if (today && !/^\d{4}-\d{2}-\d{2}$/.test(today)) { console.error('Date must be YYYY-MM-DD'); process.exit(1); }
if (!fs.existsSync(cfg.DB_FILE)) { console.error('No database at ' + cfg.DB_FILE); process.exit(1); }

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zv-em-check-'));
const copy = path.join(tmp, 'db.sqlite');
const src = new DatabaseSync(cfg.DB_FILE, { readOnly: true });
src.prepare('VACUUM INTO ?').run(copy);
src.close();

const { Store } = require('../store');
const { createRuntime } = require('../gas');
const store = new Store(copy);
const rt = createRuntime({ store, srcDir: cfg.SRC_DIR, filesDir: path.join(tmp, 'files'), baseUrl: 'http://localhost', log: (l, m) => { if (l === 'error') console.error(m); } });
let code = 0;
try {
  rt.ctx.PropertiesService.getScriptProperties().setProperty('EM_LIVE_SHEET_ID', '');   // the copy never writes the live EM sheet

  const fms = rt.call('fmsRefresh_', [{ force: true }]);
  const srcs = Object.values((fms && fms.sources) || {});
  // The old dashboard is built from imported ranges: read while it is still loading, its week cells are empty and
  // most scores show N/A. Seen on 4 Dec 2026. Such a read is retried (up to 4 times, 2 minutes apart).
  const loading = r => r.stale.some(s => !s.week) || r.rows.filter(x => x.oldFinal === 'N/A' && x.newFinal !== 'N/A').length > 10;
  let res;
  for (let i = 1; ; i++) {
    const old = rt.call('emOldFetch_', [today || undefined]);
    res = JSON.parse(JSON.stringify(rt.call('emCompare_', [old, today ? { today } : {}])));
    if (!loading(res) || i >= 4) break;
    console.log('Old dashboard looks half-loaded (read ' + i + '); reading again in 2 minutes');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 120000);
  }
  const P = res.period, S = res.summary;
  // The local database is a copy: checklist / delegation work done elsewhere after its last entry is missing here.
  const lastLocal = rt.evalJs("(function () { let m = ''; [[SHEET.CL, 'Actual'], [SHEET.DEL, 'CompletedAt']].forEach(function (p) { readAll_(p[0]).forEach(function (r) { if (r[p[1]] instanceof Date) { const y = ymd_(r[p[1]]); if (y > m) m = y; } }); }); return m; })()");
  const gap = lastLocal < P.to;
  const localOnly = r => gap && r.unexplained.length && r.unexplained.every(u => /checklist/i.test(u));

  const L = [];
  L.push('# Old vs New — Last Week ' + P.from + ' to ' + P.to, '');
  L.push('Run ' + new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC · old dashboard read ' + (res.oldAt || '?') + ' (its week starts ' + (res.oldFrom || '?') + ')', '');
  L.push('**' + S.same + ' same · ' + S.explained + ' explained · ' + S.unexplained + ' unexplained**', '');
  if (res.oldFrom && res.oldFrom !== P.from) L.push('> WARNING: the old dashboard still shows the week starting ' + res.oldFrom + ', not ' + P.from + '. It has not been updated yet: run this again later.', '');
  if (res.stale && res.stale.length) L.push('> Old dashboard tabs not updated for this week: ' + res.stale.map(x => x.name + ' (shows ' + (x.week || 'nothing') + ')').join(', '), '');
  if (gap) L.push('> NOTE: the local checklist / delegation data ends on ' + lastLocal + ', before this week ends (' + P.to + '). A difference in PC Checklist only is marked "local data missing" and is probably not a real difference. D2C, Hiring and Firing are read live and are reliable.', '');
  L.push('## FMS sheets read', '');
  srcs.forEach(s => L.push('- ' + s.name + (s.doer ? ' (' + s.doer + ')' : '') + ': ' + (s.ok ? 'read, ' + s.steps + ' steps' + (s.flagged ? ', ' + s.flagged + ' flagged' : '') : 'NOT READ — ' + s.error)));
  L.push('');
  const list = st => res.rows.filter(r => r.status === st);
  [['unexplained', 'Unexplained (need a look)'], ['explained', 'Explained']].forEach(([st, title]) => {
    const rows = list(st);
    L.push('## ' + title + ' (' + rows.length + ')', '');
    rows.forEach(r => {
      L.push('- **' + r.name + '** (' + r.empId + ', ' + r.location + '): old ' + r.oldFinal + ' → new ' + r.newFinal);
      if (r.reasons.length) L.push('  - reasons: ' + r.reasons.map(k => res.reasonLabels[k] || k).join('; '));
      if (r.unexplained.length) L.push('  - UNEXPLAINED: ' + r.unexplained.join(', ') + (localOnly(r) ? ' (local data missing after ' + lastLocal + ')' : ''));
      const d = r.fields.filter(f => !f.same);
      if (d.length) L.push('  - differs: ' + d.map(f => f.label + ' ' + f.old + ' → ' + f.new).join(' · '));
    });
    L.push('');
  });
  if (res.error) L.push('Error from the old dashboard read: ' + res.error, '');

  const out = path.join(cfg.DATA_DIR, 'em-checks');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, P.from + '.md'), L.join('\n'));
  fs.writeFileSync(path.join(out, P.from + '.json'), JSON.stringify({ res, fms: srcs }, null, 1));
  const real = res.rows.filter(r => r.status === 'unexplained' && !localOnly(r)).length;
  if (gap) console.log('Local checklist data ends ' + lastLocal + '. Unexplained not caused by that: ' + real);
  console.log('Week ' + P.from + '–' + P.to + ': ' + S.same + ' same, ' + S.explained + ' explained, ' + S.unexplained + ' unexplained' +
    (res.oldFrom && res.oldFrom !== P.from ? ' — OLD DASHBOARD NOT UPDATED YET (shows ' + res.oldFrom + ')' : '') +
    (srcs.some(s => !s.ok) ? ' — some FMS sheets not read' : ''));
  console.log('Report: ' + path.join(out, P.from + '.md'));
  if (S.unexplained || loading(res) || srcs.some(s => !s.ok) || (res.oldFrom && res.oldFrom !== P.from)) code = 2;
} catch (e) {
  console.error('Check failed: ' + (e && e.stack || e)); code = 1;
} finally {
  store.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
process.exit(code);
