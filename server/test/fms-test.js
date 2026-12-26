'use strict';
/**
 * FMS reader (src/Fms.gs) on the real runtime, with a throw-away database and fake Google Sheets (made-up rows, no real data).
 *   node test/fms-test.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const google = require('../google');
const { Store } = require('../store');
const { createRuntime } = require('../gas');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zv-fms-'));
const store = new Store(path.join(dir, 'db.sqlite'));
let clock = Date.parse('2026-12-03T10:00:00+05:30');
const rt = createRuntime({ store, srcDir: path.join(__dirname, '..', '..', 'src'), filesDir: path.join(dir, 'files'), baseUrl: 'http://x', log: () => {}, now: () => clock });
const ctx = rt.ctx;

/* ---------- fake sheets: { sheetId: grid (row 1 = index 0) } ---------- */
const books = {};
const failing = new Set();
google.openById = id => {
  if (failing.has(id)) throw new Error('The caller does not have permission');
  const grid = books[id];
  if (!grid) throw new Error('Requested entity was not found.');
  return {
    withSerialDates() { this.serial = true; return this; },
    getSheetByName: n => n !== 'FMS' ? null : {
      getLastRow: () => grid.length,
      getRange: (r, c, nr, nc) => ({ getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => { const v = (grid[r - 1 + i] || [])[c - 1 + j]; return v == null ? '' : v; })) }),
    },
  };
};
const col = a => a.split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
/** one FMS data row: ref in A, { 'Q': value, … } */
const row = (ref, cells) => { const r = [ref]; Object.keys(cells).forEach(k => { r[col(k) - 1] = cells[k]; }); return r; };
const sheet = rows => Array.from({ length: 9 }, () => []).concat(rows);   // data from row 10
const plain = x => JSON.parse(JSON.stringify(x));   // values from the script's own context → plain objects (deepStrictEqual)
const src = sys => plain(rt.evalJs('FMS_SOURCES')).filter(s => s.sys === sys);
const serial = (y, m, d, h, mi) => (Date.UTC(y, m - 1, d, h || 0, mi || 0) / 86400000) + 25569;   // sheet day number of an IST wall-clock time

let n = 0;
const t = (name, fn) => { fn(); n++; console.log('ok', n, name); };

/* ---------- FMS bridge files ---------- */
t('bridge files: missing = not read, error / stale / broken = error, good = rows', () => {
  const { readLocal } = require('../fms-apps'), { check } = require('../deploy/fms-bridge/fms-bridge');
  const d = path.join(dir, 'bridge'), now = Date.parse('2026-12-28T10:00:00Z'), put = x => fs.writeFileSync(path.join(d, 'SYSFMS.json'), typeof x === 'string' ? x : JSON.stringify(x));
  fs.mkdirSync(d); process.env.FMS_BRIDGE_DIR = d;
  try {
    assert.strictEqual(readLocal('SYSFMS', now), null);
    put({ at: '2026-12-28T09:58:00Z', rows: [1] }); assert.deepStrictEqual(readLocal('SYSFMS', now).rows, [1]);
    put({ at: '2026-12-28T08:00:00Z', rows: [1] }); assert.match(readLocal('SYSFMS', now).error, /has not run since/);
    put({ at: '2026-12-28T09:58:00Z', error: 'could not read' }); assert.strictEqual(readLocal('SYSFMS', now).error, 'could not read');
    put('{half'); assert.ok(readLocal('SYSFMS', now).error);
  } finally { delete process.env.FMS_BRIDGE_DIR; }
  const ok = { id: 'a', step: 'S', planned_at: '2026-12-28T10:00:00Z', actual_at: null };
  assert.strictEqual(check([ok]).length, 1);
  assert.throws(() => check([ok, ok]), /twice/); assert.throws(() => check([{ ...ok, planned_at: '' }]), /planned date/); assert.throws(() => check(null), /no list/);
});

t('Hiring sheet: after-joining steps stop on the day the Induction app takes over, hiring steps go on', () => {
  const src = rt.evalJs("FMS_SOURCES.filter(function (s) { return s.sys === 'hiring'; })[0]");
  const at = (d) => sheet([row('AE-9', { V: serial(2026, 12, d, 19), W: '', BN: serial(2026, 12, d, 19), BO: '' })]);   // step 1 and step 12 (Onboard New Employee)
  const read = d => { books[src.id] = at(d); const r = plain(ctx.fmsReadSource_(src, new Date(clock), new Set())).map(o => o.StepNo); delete books[src.id]; return r; };
  assert.deepStrictEqual(read(25), [1, 12]);
  assert.deepStrictEqual(read(26), [1]);
});

/* ---------- config ---------- */
t('config: 7 sources, step columns', () => {
  const S = plain(rt.evalJs('FMS_SOURCES'));
  assert.strictEqual(S.length, 7);
  const hir = src('hiring')[0], fir = src('firing')[0];
  assert.strictEqual(hir.steps.length, 19);
  assert.deepStrictEqual(hir.steps[0].slice(1), ['V', 'W']);
  assert.deepStrictEqual(hir.steps[18].slice(1), ['CP', 'CQ']);
  assert.strictEqual(fir.steps.length, 9);
  assert.deepStrictEqual(fir.steps[8].slice(1), ['AS', 'AT']);
  assert.deepStrictEqual(src('d2c').map(s => s.empId), ['ID-25', 'ID-26', 'ID-27']);
  assert.deepStrictEqual(src('d2c')[2].steps[0].slice(1), ['L', 'M']);
  // Rejection FMS (Avishkar): columns from each sheet's Steps Directory; Sales Rejection = only Avishkar's own steps
  assert.deepStrictEqual(src('srej').map(s => [s.empId, s.firstRow, s.steps.map(x => x[1] + x[2]).join(' ')]), [['ID-20', 10, 'YZ AIAJ BCBD']]);
  assert.deepStrictEqual(src('prej').map(s => [s.empId, s.firstRow, s.steps.map(x => x[1] + x[2]).join(' ')]), [['ID-20', 10, 'LM VW AEAF ANAO AVAW BDBE BLBM']]);
});

/* ---------- dates ---------- */
const D = v => rt.ctx.fmsDate_(v);
const iso = d => new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 16);   // IST wall clock
t('dates: text dd/MM/yyyy, serial, month/day, bad', () => {
  assert.strictEqual(iso(D('03/12/2026 19:00:00').d), '2026-12-03T19:00');
  assert.strictEqual(iso(D('3/12/2026 9:05').d), '2026-12-03T09:05');
  assert.strictEqual(iso(D('03/12/2026').d), '2026-12-03T00:00');
  assert.strictEqual(iso(D(serial(2026, 11, 23, 16, 40)).d), '2026-11-23T16:40');
  const s = D('12/31/2025 10:00:00');
  assert.ok(s.swapped); assert.strictEqual(iso(s.d), '2025-12-31T10:00');
  assert.ok(D('31/02/2026').bad);
  assert.ok(D('pending').bad);
  assert.strictEqual(iso(D('46354.59889').d), '2026-11-28T14:22');   // day number stored as text
  assert.ok(D('').blank); assert.ok(D(null).blank);
  assert.strictEqual(iso(D('2026-11-24 18:30').d), '2026-11-24T18:30');
  assert.strictEqual(iso(D('03/12/2026 7:15 PM').d), '2026-12-03T19:15');
});

/* ---------- reading ---------- */
const V = src('d2c')[0], H = src('hiring')[0];
books[V.id] = sheet([
  // Sun 22 Nov 19:00 → Mon 23 Nov 19:00 · Tue 10 Nov (holiday) → Wed 11 Nov
  row('VL-1', { Q: '22/11/2026 19:00:00', R: '23/11/2026 11:00:00', V: '10/11/2026 19:00:00', W: serial(2026, 11, 11, 12, 0) }),
  row('VL-2', { Q: '24/11/2026 19:00:00', R: '' }),                         // pending
  row('VL-3', { Q: 'soon', R: '', V: '', W: '25/11/2026 10:00:00' }),       // unreadable planned · done with no planned
  row('VL-4', { Q: '24/11/2026 19:00:00', R: '05/12/2026 10:00:00' }),      // done in the future
  row('VL-1', { Q: '25/11/2026 19:00:00', R: '25/11/2026 18:00:00' }),      // same reference twice
  row('', { Q: '25/11/2026 19:00:00' }),                                    // no reference → skipped
]);
books[H.id] = sheet([
  row('AE-1', { B: '02/12/2026 10:00:00', V: '02/12/2026 19:00:00', W: '02/12/2026 15:00:00' }),
  row('AE-2', { B: serial(2026, 12, 2, 10), V: '02/02/2026 19:00:00', W: '02/02/2026 12:00:00', CP: '29/11/2026 19:00:00', CQ: '' }),   // m/d slip: Feb before the row
]);
// Tabassum, Sarika, Firing: empty sheets
books[src('d2c')[1].id] = sheet([]);
books[src('d2c')[2].id] = sheet([]);
books[src('firing')[0].id] = sheet([]);
books[src('srej')[0].id] = sheet([]);
// Purchase Rejection: step 1 in L / M, step 2 in V / W (created B)
books[src('prej')[0].id] = sheet([row('PR-1', { B: '20/11/2026 10:00:00', L: '23/11/2026 19:00:00', M: '23/11/2026 12:00:00', V: '24/11/2026 19:00:00' })]);

const steps = () => rt.evalJs('readAll_(SHEET.FMS)').map(o => ({ key: o.Key, sp: o.SheetPlanned ? iso(o.SheetPlanned) : '', p: o.Planned ? iso(o.Planned) : '', a: o.Actual ? iso(o.Actual) : '', note: o.Note }));
const prop = k => rt.evalJs('PropertiesService.getScriptProperties().getProperty(' + JSON.stringify(k) + ')');

// the app's Holidays tab (D2C steps move off these days)
rt.evalJs("appendRows_(SHEET.HOL, [{ Date: parseYmd_('2026-11-10'), Name: 'Test holiday' }])");

t('refresh reads every source and writes FmsSteps', () => {
  const st = rt.call('fmsRefresh_', [{ force: true }]);
  Object.values(st.sources).forEach(s => assert.ok(s.ok, s.name + ': ' + s.error));
  assert.strictEqual(st.sources['d2c|ID-25'].steps, 7);
  assert.strictEqual(prop('EM_DIRTY'), '1');
  const s = steps(), by = k => s.find(x => x.key === k);
  assert.deepStrictEqual(by('d2c|ID-25|VL-1|1'), { key: 'd2c|ID-25|VL-1|1', sp: '2026-11-22T19:00', p: '2026-11-23T19:00', a: '2026-11-23T11:00', note: '' });
  assert.strictEqual(by('d2c|ID-25|VL-1|2').p, '2026-11-11T19:00');     // holiday → next day
  assert.strictEqual(by('d2c|ID-25|VL-1|2').a, '2026-11-11T12:00');     // serial actual
  assert.strictEqual(by('d2c|ID-25|VL-2|1').a, '');
  assert.match(by('d2c|ID-25|VL-3|1').note, /planned date not readable: "soon"/);
  assert.match(by('d2c|ID-25|VL-3|2').note, /done but no planned date/);
  assert.match(by('d2c|ID-25|VL-4|1').note, /in the future/);
  assert.match(by('d2c|ID-25|VL-1|1@14').note, /appears more than once/);
  assert.ok(!s.some(x => /\|\|/.test(x.key)), 'row without reference skipped');
  assert.strictEqual(by('hiring|ID-9|AE-1|1').note, '');
  assert.match(by('hiring|ID-9|AE-2|1').note, /planned before the row was created; done before the row was created/);
  assert.strictEqual(by('hiring|ID-9|AE-2|19').p, '2026-11-29T19:00');  // Sunday NOT moved for Hiring
  assert.deepStrictEqual([by('prej|ID-20|PR-1|1').p, by('prej|ID-20|PR-1|1').a, by('prej|ID-20|PR-1|2').p, by('prej|ID-20|PR-1|2').a], ['2026-11-23T19:00', '2026-11-23T12:00', '2026-11-24T19:00', '']);
  assert.strictEqual(s.length, 7 + 3 + 2);
});

t('no change → FmsSteps not rewritten, EM not marked dirty', () => {
  rt.evalJs("PropertiesService.getScriptProperties().setProperty('EM_DIRTY', '0')");
  rt.call('fmsRefresh_', [{ force: true }]);
  assert.strictEqual(prop('EM_DIRTY'), '0');
});

t('not forced → at most every 9 minutes', () => {
  books[V.id].push(row('VL-9', { Q: '26/11/2026 19:00:00' }));
  rt.call('fmsRefresh_', [{}]);
  assert.ok(!steps().some(x => x.key === 'd2c|ID-25|VL-9|1'));
  clock += 10 * 60000;
  rt.call('fmsRefresh_', [{}]);
  assert.ok(steps().some(x => x.key === 'd2c|ID-25|VL-9|1'));
  assert.strictEqual(prop('EM_DIRTY'), '1');
});

t('a sheet that cannot be read keeps its last rows and says why', () => {
  failing.add(V.id);
  books[H.id].push(row('AE-3', { B: '03/12/2026 09:00:00', V: '03/12/2026 19:00:00' }));
  const st = rt.call('fmsRefresh_', [{ force: true }]);
  const v = st.sources['d2c|ID-25'];
  assert.strictEqual(v.ok, false);
  assert.match(v.error, /No permission/);
  assert.ok(v.at, 'time of last good read kept');
  const s = steps();
  assert.strictEqual(s.filter(x => x.key.startsWith('d2c|ID-25|')).length, 8);   // kept
  assert.ok(s.some(x => x.key === 'hiring|ID-9|AE-3|1'));                        // others still refreshed
  failing.delete(V.id);
});

t('a holiday added in the app moves D2C steps at the next read (Hiring not)', () => {
  rt.evalJs("appendRows_(SHEET.HOL, [{ Date: parseYmd_('2026-11-23'), Name: 'Test holiday 2' }])");
  books[H.id].push(row('AE-4', { B: '20/11/2026 09:00:00', V: '23/11/2026 19:00:00' }));
  rt.call('fmsRefresh_', [{ force: true }]);
  const s = steps(), by = k => s.find(x => x.key === k);
  assert.strictEqual(by('d2c|ID-25|VL-1|1').p, '2026-11-24T19:00');   // Sun 22 → Mon 23 (holiday) → Tue 24
  assert.strictEqual(by('d2c|ID-25|VL-1|1').sp, '2026-11-22T19:00');
  assert.strictEqual(by('hiring|ID-9|AE-4|1').p, '2026-11-23T19:00');
});

t('problem list for the EM page', () => {
  const p = rt.call('fmsProblems_', []);
  assert.ok(p.length >= 5);
  assert.ok(p.every(x => x.note && x.sys && x.ref));
  assert.ok(p.some(x => x.sys === 'Hiring & Induction' && x.ref === 'AE-2'));
});

t('a sheet that stops (or starts) being readable marks the EM Score dirty, even with no new steps', () => {
  const setDirty = v => rt.evalJs("PropertiesService.getScriptProperties().setProperty('EM_DIRTY', '" + v + "')");
  rt.call('fmsRefresh_', [{ force: true }]);
  setDirty('0');
  failing.add(V.id);
  rt.call('fmsRefresh_', [{ force: true }]);
  assert.strictEqual(prop('EM_DIRTY'), '1');           // rows kept (same hash), but the status changed
  setDirty('0');
  rt.call('fmsRefresh_', [{ force: true }]);
  assert.strictEqual(prop('EM_DIRTY'), '0');           // still failing the same way: nothing to rewrite
  failing.delete(V.id);
  rt.call('fmsRefresh_', [{ force: true }]);
  assert.strictEqual(prop('EM_DIRTY'), '1');           // readable again
});

store.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log('\nFMS reader: all ' + n + ' tests passed');
