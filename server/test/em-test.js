'use strict';
/**
 * EM Score engine (src/Scoring.gs) — every rule of EM-SCORE-PLAN.md section 2, with hand-calculated cases.
 * Runs the real code on a throw-away database; the task rows are made up.   node test/em-test.js
 * "Today" = Thursday 3 Dec 2026 → Last Week = Mon 23 – Sat 28 Nov · This Week = Mon 30 Nov – Thu 3 Dec ·
 * This Month = 1 – 3 Dec · Last Month = 1 – 30 Nov.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { Store } = require('../store');
const { createRuntime } = require('../gas');
const google = require('../google');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zv-em-'));
const store = new Store(path.join(dir, 'db.sqlite'));
const rt = createRuntime({ store, srcDir: path.join(__dirname, '..', '..', 'src'), filesDir: path.join(dir, 'files'), baseUrl: 'http://x', log: () => {}, now: () => Date.parse('2026-12-03T12:00:00+05:30') });
const C = rt.ctx, TODAY = '2026-12-03';
const D = s => new (rt.evalJs('Date'))(Date.parse(s.replace(' ', 'T') + ':00+05:30'));   // IST wall clock → Date of the script's context
const plain = x => JSON.parse(JSON.stringify(x));

let n = 0;
const t = (name, fn) => { fn(); n++; console.log('ok', n, name); };

/* ---------- row builders (only the fields the score reads) ---------- */
let id = 0;
const cl = (empId, due, done) => ({ 'Task ID': 'C' + (++id), EmpID: empId, Task: 'checklist ' + id, Status: done ? 'Completed' : 'Pending', DueDay: due, Planned: D(due + ' 23:30'), Actual: done ? D(done) : '' });
const del = (empId, planned, done) => ({ TaskID: 'T' + (++id), EmpID: empId, Task: 'delegation ' + id, Status: done ? 'Completed' : 'Pending', CreatedBy: 'App', PlannedDate: D(planned + ' 00:00'), CompletedAt: done ? D(done) : '' });
const fms = (sys, empId, planned, done) => ({ Sys: sys, EmpID: empId, Ref: 'R-' + (++id), Step: sys + ' step', Planned: planned ? D(planned) : '', Actual: done ? D(done) : '' });
const run = (key, data, extra) => {
  const d = Object.assign({ cl: [], del: [], fms: [], adj: [], emps: [] }, data);
  const r = C.emCompute_(key, Object.assign({ today: TODAY, data: d, items: true }, extra || {}));
  return { period: plain(r.period), row: e => { const x = r.rows.find(y => y.empId === e); return x === undefined ? undefined : plain(x); } };
};
const cnt = s => [s.assigned, s.completed, s.onTime];

/* ---------- math ---------- */
t('WC / WOT / system score, rounding, N/A rules', () => {
  // a 4, c 3, t 2: WC = 3/4·100−100 = −25 · WOT = 2/3·100−100 = −33.33 · score = (−25 − 33.33)/2 = −29.165 → −29.17
  assert.deepStrictEqual(plain(C.emStats_({ a: 4, c: 3, t: 2 })), { assigned: 4, completed: 3, onTime: 2, wc: -25, wot: -33.33, score: -29.17 });
  // nothing done: WC −100, WOT N/A (counts 0) → −50
  assert.deepStrictEqual(plain(C.emStats_({ a: 5, c: 0, t: 0 })), { assigned: 5, completed: 0, onTime: 0, wc: -100, wot: 'N/A', score: -50 });
  // nothing assigned → all N/A
  assert.deepStrictEqual(plain(C.emStats_({ a: 0, c: 0, t: 0 })), { assigned: 0, completed: 0, onTime: 0, wc: 'N/A', wot: 'N/A', score: 'N/A' });
  // corrections can never push outside 0 ≤ t ≤ c ≤ a
  assert.deepStrictEqual(cnt(C.emStats_({ a: 2, c: 5, t: 9 })), [2, 2, 2]);
});

t('periods: Last Week Mon–Sat, This Week, This Month, Last Month (also over a year end)', () => {
  const p = k => plain(C.emPeriod_(k, TODAY));
  assert.deepStrictEqual([p('last').from, p('last').to, p('last').cut], ['2026-11-23', '2026-11-28', '2026-11-29']);
  assert.deepStrictEqual([p('week').from, p('week').to, p('week').cut], ['2026-11-30', '2026-12-03', '2026-12-04']);
  assert.deepStrictEqual([p('month').from, p('month').to, p('month').cut], ['2026-12-01', '2026-12-03', '2026-12-04']);
  assert.deepStrictEqual([p('lastMonth').from, p('lastMonth').to, p('lastMonth').cut, p('lastMonth').title], ['2026-11-01', '2026-11-30', '2026-12-01', 'Last Month']);
  const j = plain(C.emPeriod_('lastMonth', '2027-01-05'));
  assert.deepStrictEqual([j.from, j.to, j.cut], ['2026-12-01', '2026-12-31', '2027-01-01']);
  const m = plain(C.emPeriod_('last', '2026-11-30'));   // on a Monday, last week = the week before
  assert.deepStrictEqual([m.from, m.to], ['2026-11-23', '2026-11-28']);
});

/* ---------- counting ---------- */
t('Mon–Sat: a task planned on a Sunday is not counted (every system, every period)', () => {
  const r = run('lastMonth', {
    del: [del('ID-1', '2026-11-29', '2026-11-29 10:00'), del('ID-1', '2026-11-28', '2026-11-28 10:00')],   // Sun · Sat
    fms: [fms('hiring', 'ID-9', '2026-11-22 11:00', '2026-11-22 10:00'), fms('hiring', 'ID-9', '2026-11-21 11:00', '2026-11-21 10:00')],
  });
  assert.deepStrictEqual(cnt(r.row('ID-1').sys.del), [1, 1, 1]);
  assert.deepStrictEqual(cnt(r.row('ID-9').sys.hiring), [1, 1, 1]);
});

t('Last Week: done after Saturday = not completed; inside the week but late = completed, not on time', () => {
  const r = run('last', {
    cl: [cl('ID-2', '2026-11-27', '2026-11-27 18:00'),    // on time
      cl('ID-2', '2026-11-27', '2026-11-28 09:00'),       // done next day → late
      cl('ID-2', '2026-11-28', '2026-11-29 09:00'),       // done on Sunday → not completed in Last Week
      cl('ID-2', '2026-11-26', ''),                       // not done
      cl('ID-2', '2026-11-20', '2026-11-20 10:00')],      // other week
  });
  const x = r.row('ID-2');
  assert.deepStrictEqual(cnt(x.sys.cl), [4, 2, 1]);
  // WC = 2/4 → −50 · WOT = 1/2 → −50 · checklist score −50 = FMS = final (no delegation)
  assert.deepStrictEqual([x.sys.cl.wc, x.sys.cl.wot, x.fms, x.delAvg, x.final], [-50, -50, -50, 'N/A', -50]);
  assert.deepStrictEqual([x.assigned, x.completed, x.onTime, x.delayed, x.pending, x.icon], [4, 2, 1, 1, 2, '!']);
  assert.deepStrictEqual(x.items.map(i => i.status), ['Pending', 'On time', 'Delayed (1d)', 'Pending']);
});

t('on time = at or before the planned date AND time (checklist 23:30, FMS step as planned)', () => {
  const r = run('last', {
    cl: [cl('ID-2', '2026-11-24', '2026-11-24 23:30'), cl('ID-2', '2026-11-24', '2026-11-24 23:31')],
    fms: [fms('d2c', 'ID-25', '2026-11-24 19:00', '2026-11-24 18:59'), fms('d2c', 'ID-25', '2026-11-24 19:00', '2026-11-24 19:30')],
  });
  assert.deepStrictEqual(cnt(r.row('ID-2').sys.cl), [2, 2, 1]);
  const v = r.row('ID-25');
  assert.deepStrictEqual(cnt(v.sys.d2c), [2, 2, 1]);
  assert.strictEqual(v.items[1].status, 'Delayed (after 19:00)');
  assert.strictEqual(v.items[0].ref.slice(0, 2), 'R-');
  // D2C person: Work Completion / On Time columns follow D2C (wc '' → page shows other.d2c), FMS = D2C score
  assert.deepStrictEqual([v.wc, v.other.d2c.wc, v.other.d2c.wot, v.fms, v.final], ['', 0, -50, -25, -25]);
});

t('live periods: due today counts once done; due earlier and not done counts as not done; future not counted', () => {
  const r = run('week', {
    del: [del('ID-1', '2026-12-03', ''), del('ID-1', '2026-12-03', '2026-12-03 09:00'), del('ID-1', '2026-12-02', ''), del('ID-1', '2026-12-04', '2026-12-02 10:00')],
  });
  assert.deepStrictEqual(cnt(r.row('ID-1').sys.del), [2, 1, 1]);
});

t('Final = Checklist 40% + FMS 40% + Delegation 20% (decided 4 Dec 2026)', () => {
  const r = run('last', {
    cl: [cl('ID-9', '2026-11-23', '2026-11-23 10:00'), cl('ID-9', '2026-11-24', '2026-11-24 10:00')],                      // checklist 0
    fms: [fms('hiring', 'ID-9', '2026-11-25 19:00', '2026-11-25 12:00'), fms('hiring', 'ID-9', '2026-11-26 19:00', '')],    // hiring WC −50, WOT 0 → −25
    del: [del('ID-9', '2026-11-25', '2026-11-26 10:00')],                                                                  // delegation WC 0, WOT −100 → −50
  });
  const x = r.row('ID-9');
  // Checklist 0 × 40% + FMS (Hiring) −25 × 40% + Delegation −50 × 20% = −20
  assert.deepStrictEqual([x.clScore, x.fmsScore, x.fms, x.delAvg, x.final], [0, -25, -12.5, -50, -20]);
  assert.deepStrictEqual(x.fmsSys, ['cl', 'hiring']);                          // Firing had no step → left out of the average
  // tasks = Checklist 2 + Hiring 2 + Delegation 1; done 4 (on time 3, delayed 1); pending 1. Old vs New keeps the old counts (FMS only, on time).
  assert.deepStrictEqual([x.assigned, x.completed, x.onTime, x.delayed, x.pending, x.icon, x.oldAssigned, x.oldCompleted], [5, 4, 3, 1, 1, '!', 4, 3]);
  assert.deepStrictEqual(x.sys.firing.score, 'N/A');
});

t('FMS = average of D2C / Hiring / Firing, then 40% next to the Checklist 40% (not an average over all four)', () => {
  const r = run('last', {
    cl: [cl('ID-9', '2026-11-23', '2026-11-23 10:00')],                                                                 // checklist 0
    fms: [fms('hiring', 'ID-9', '2026-11-25 19:00', '')],                                                               // hiring −50
    del: [del('ID-9', '2026-11-25', '')],                                                                               // delegation −50
  });
  r.row('ID-9');
  const y = run('last', { cl: [cl('ID-9', '2026-11-23', '2026-11-23 10:00')], fms: [fms('hiring', 'ID-9', '2026-11-25 19:00', ''), fms('firing', 'ID-9', '2026-11-25 19:00', '2026-11-25 10:00')], del: [del('ID-9', '2026-11-25', '')] }).row('ID-9');
  // FMS = (−50 + 0) / 2 = −25 · Final = 0 × 0.4 + −25 × 0.4 + −50 × 0.2 = −20 (an average over all four would give −16.67 × 0.8 − 10 = −23.33)
  assert.deepStrictEqual([y.clScore, y.fmsScore, y.fms, y.final], [0, -25, -12.5, -20]);
  // Checklist + Delegation only → 80 / 20; FMS + Delegation only → 80 / 20; Checklist + FMS only → 50 / 50
  assert.strictEqual(run('last', { cl: [cl('ID-2', '2026-11-24', '')], del: [del('ID-2', '2026-11-24', '2026-11-24 10:00')] }).row('ID-2').final, -40);
  assert.strictEqual(run('last', { fms: [fms('d2c', 'ID-25', '2026-11-24 19:00', '')], del: [del('ID-25', '2026-11-24', '2026-11-24 10:00')] }).row('ID-25').final, -40);
  assert.strictEqual(run('last', { cl: [cl('ID-9', '2026-11-24', '')], fms: [fms('hiring', 'ID-9', '2026-11-24 19:00', '2026-11-24 10:00')] }).row('ID-9').final, -25);
});

t('rounding happens once: average of unrounded system scores', () => {
  // checklist a3 c3 t2: WC 0, WOT −33.33 → −16.665 · firing a3 c2 t2: WC −33.33, WOT 0 → −16.665 · average −16.665 → −16.67
  const r = run('last', {
    cl: [cl('ID-9', '2026-11-23', '2026-11-23 10:00'), cl('ID-9', '2026-11-23', '2026-11-23 11:00'), cl('ID-9', '2026-11-23', '2026-11-24 10:00')],
    fms: [fms('firing', 'ID-9', '2026-11-24 19:00', '2026-11-24 10:00'), fms('firing', 'ID-9', '2026-11-24 19:00', '2026-11-24 11:00'), fms('firing', 'ID-9', '2026-11-24 19:00', '')],
  });
  assert.strictEqual(r.row('ID-9').fms, -16.67);
  assert.strictEqual(r.row('ID-9').final, -16.67);
});

t('only one part → that part; Delegation location → Delegation only; nothing → N/A', () => {
  const r = run('last', {
    del: [del('ID-1', '2026-11-24', '2026-11-24 10:00'), del('ID-43', '2026-11-24', '')],
    cl: [cl('ID-43', '2026-11-24', '2026-11-24 10:00')],   // checklist of a "Delegation" person: ignored
  });
  const a = r.row('ID-1');                                 // Office, no checklist task: Delegation only → 0
  assert.deepStrictEqual([a.fms, a.delAvg, a.final, a.assigned, a.icon], ['N/A', 0, 0, 1, '✓']);
  const b = r.row('ID-43');                                // Delegation location: WC −100 → −50
  assert.deepStrictEqual([b.fms, b.delAvg, b.final, b.assigned, b.pending, b.wc], ['N/A', -50, -50, 1, 1, '']);   // its tasks = Delegation only
  const c = r.row('ID-5');
  assert.deepStrictEqual([c.fms, c.delAvg, c.final], ['N/A', 'N/A', 'N/A']);
});

t('FMS steps whose planned date could not be read are not scored', () => {
  const r = run('last', { fms: [fms('d2c', 'ID-26', '', '2026-11-24 10:00'), fms('d2c', 'ID-26', '2026-11-24 19:00', '2026-11-24 10:00')] });
  assert.deepStrictEqual(cnt(r.row('ID-26').sys.d2c), [1, 1, 1]);
});

t('Delegation rows: a week shift counts as not done in the week it was due; cancelled / initial-data copies are not counted', () => {
  const x = del('ID-1', '2026-11-24', '');
  const r = run('last', { del: [Object.assign({}, x, { Status: 'Cancelled' }), Object.assign({}, x, { Status: 'Week Shifted' }), Object.assign({}, x, { CreatedBy: 'Initial data' }), x] }, { items: true });
  assert.deepStrictEqual(cnt(r.row('ID-1').sys.del), [2, 0, 0]);
  assert.deepStrictEqual(r.row('ID-1').items.map(i => i.status).sort(), ['Pending', 'Week shifted']);
});

t('Delegation: shifted before its due date → counted once the due date has passed; the new row is scored on its own date', () => {
  // This Week (today Thu 3 Dec): shifted from Fri 4 Dec (not due yet) and from Tue 1 Dec (missed) → new row Wed 2 Dec done on time
  const r = run('week', { del: [Object.assign(del('ID-1', '2026-12-04', ''), { Status: 'Week Shifted' }), Object.assign(del('ID-1', '2026-12-01', ''), { Status: 'Week Shifted' }),
    del('ID-1', '2026-12-02', '2026-12-02 10:00')] });
  assert.deepStrictEqual(cnt(r.row('ID-1').sys.del), [2, 1, 1]);
  assert.strictEqual(r.row('ID-1').delAvg, -25);   // WC −50, WOT 0
});

t('Delegation: old-app tasks count — done = on time on the planned date; done later in this app = its real date', () => {
  const old = o => Object.assign(o, { CreatedBy: 'Old system' });
  const r = run('last', { del: [
    old(Object.assign(del('ID-1', '2026-11-24', ''), { Status: 'Completed' })),     // done in the old app, no day → on time
    old(Object.assign(del('ID-1', '2026-11-25', ''), { Status: 'Week Shifted' })),  // shifted → not done
    old(del('ID-1', '2026-11-26', '2026-11-27 10:00')),                            // marked done here, a day late
    old(del('ID-1', '2026-11-27', '')),                                            // still pending → not done
    old(Object.assign(del('ID-1', '2026-12-05', ''), { Status: 'Completed' })),     // planned after Last Week → not in it
  ] });
  assert.deepStrictEqual(cnt(r.row('ID-1').sys.del), [4, 2, 1]);
  // a Completed row of THIS app without a completion date stays out (it cannot be scored)
  const n = run('last', { del: [Object.assign(del('ID-1', '2026-11-24', ''), { Status: 'Completed' })] });
  assert.deepStrictEqual(cnt(n.row('ID-1').sys.del), [0, 0, 0]);
});

t('manual corrections: per system, only in periods that contain the date', () => {
  const adj = [{ empId: 'ID-25', sys: 'd2c', date: '2026-11-24', dA: 1, dC: 1, dT: 0 }, { empId: 'ID-25', sys: 'del', date: '2026-12-01', dA: 1, dC: 0, dT: 0 }];
  const data = { adj, fms: [fms('d2c', 'ID-25', '2026-11-24 19:00', '2026-11-24 10:00')] };
  const last = run('last', data).row('ID-25');
  assert.deepStrictEqual(cnt(last.sys.d2c), [2, 2, 1]);
  assert.deepStrictEqual(cnt(last.sys.del), [0, 0, 0]);
  const wk = run('week', data).row('ID-25');
  assert.deepStrictEqual(cnt(wk.sys.d2c), [0, 0, 0]);
  assert.deepStrictEqual(cnt(wk.sys.del), [1, 0, 0]);
  assert.strictEqual(wk.adj.length, 1);
});

t('Factory checklists come from the app’s own Checklist rows; removed people (ID-13, ID-35, ID-39) are left out', () => {
  const r = run('last', { cl: [cl('ID-28', '2026-11-24', '2026-11-24 22:00'), cl('ID-35', '2026-11-24', '')] });
  assert.deepStrictEqual([r.row('ID-28').location, r.row('ID-28').final], ['Factory', 0]);
  assert.strictEqual(r.row('ID-35'), undefined);
});

t('systems that apply to each person (blank columns for the others)', () => {
  const r = run('last', { del: [del('ID-2', '2026-11-24', '')] });
  assert.deepStrictEqual(r.row('ID-9').systems, ['cl', 'hiring', 'firing', 'del']);   // Tasneem: Office checklist + Hiring + Firing doer
  assert.deepStrictEqual(r.row('ID-25').systems, ['d2c', 'del']);                     // D2C staff: no checklist
  assert.deepStrictEqual(r.row('ID-2').systems, ['cl', 'del']);
  assert.deepStrictEqual(r.row('ID-43').systems, ['del']);                            // Delegation location
});

t('sheet row: 38 columns (1–19 as before, Sales / Purchase Rejection and SCOT appended at the end), scores, status, WC / WOT per system, Checklist / FMS score, on time / delayed / pending', () => {
  const data = { fms: [fms('d2c', 'ID-25', '2026-11-24 19:00', '2026-11-24 10:00'), fms('d2c', 'ID-25', '2026-11-25 19:00', '')], del: [del('ID-25', '2026-11-24', '2026-11-24 09:00')] };
  const x = C.emCompute_('last', { today: TODAY, data: Object.assign({ cl: [], adj: [], emps: [] }, data) }).rows.find(y => y.empId === 'ID-25');
  const v = plain(C.emRowValues_(x)), head = plain(rt.evalJs('EM_HEAD'));
  assert.strictEqual(head.length, 38);
  assert.strictEqual(v.length, 38);
  // D2C WC −50, WOT 0 → FMS −25 · Delegation 0 · Final −25 × 0.8 + 0 = −20 · tasks D2C 2 + Delegation 1 = 3, done 2 (both on time), 1 pending → "!"
  assert.deepStrictEqual(v.slice(3), [-20, -25, 0, 3, 2, '!', '', '', -50, 0, '', '', '', '', 0, 0, 'N/A', -25, 2, 0, 1, '', '', '', '', '', '', '', '', '', '', '', '', '', '']);
  assert.deepStrictEqual(head.slice(24), ['Sales Rejection WC', 'Sales Rejection WOT', 'Purchase Rejection WC', 'Purchase Rejection WOT', 'SCOT WC', 'SCOT WOT', 'CRMS WC', 'CRMS WOT', 'PMS WC', 'PMS WOT', 'Induction WC', 'Induction WOT', 'System Creation WC', 'System Creation WOT']);
});

t('Induction FMS → Tasneem (ZV / ALCO record), only from the connection day; System Creation FMS → the named person (26 Dec 2026)', () => {
  const emps = [['ID-9', 'Tasneem Lakdawala (ZV Office)', 'Office'], ['ID-37', 'Tasneem Lakdawala (Alco Office)', 'Alco - Office'], ['ID-41', 'Saransh Gupta', 'AI Automation'], ['ID-42', 'Mehtab Shah', 'AI Automation']]
    .map(x => ({ EmpID: x[0], Name: x[1], Location: x[2], Active: true }));
  const save = C.getEmployees_, feed = C.fmsAppFeed_; C.getEmployees_ = () => emps;
  const step = (id, doer, p, a) => ({ id, ref: 'R', step: 'Documentation', doer, planned_at: p, actual_at: a, status: a ? 'done' : 'pending' });
  C.fmsAppFeed_ = app => ({ rows: app === 'INDUCTION'
    ? [step('zv:1:1', 'HR (ZV Office)', '2026-12-25T18:29:00Z', null), step('zv:2:1', 'HR (ZV Office)', '2026-12-28T10:00:00Z', '2026-12-28T09:00:00Z'), step('alco:3:1', 'HR (Alco Office)', '2026-12-29T10:00:00Z', null)]
    : [step('REQ-1:s1', 'Saransh Gupta', '2026-12-28T23:59:00+05:30', '2026-12-28T12:00:00+05:30'), step('REQ-1:s4', 'Mehtab', '2026-12-29T23:59:00+05:30', '2026-12-30T12:00:00+05:30'), step('REQ-2:s1', 'Automation Head', '2026-12-29T23:59:00+05:30', null)] });
  try {
    const read = sys => plain(C.fmsReadApp_(C.fmsAllSources_().find(x => x.sys === sys), new Date('2027-01-05T00:00:00Z')));
    assert.deepStrictEqual(read('ind').map(o => [o.Key, o.EmpID, o.Note]), [['ind|zv:2:1|1', 'ID-9', ''], ['ind|alco:3:1|1', 'ID-37', '']]);
    const sysc = read('sysc');
    assert.deepStrictEqual(sysc.map(o => o.EmpID), ['ID-41', 'ID-42', '']);
    assert.match(sysc[2].Note, /not in Employees/);
    const fmsRows = C.fmsReadApp_(C.fmsAllSources_().find(x => x.sys === 'ind'), new Date('2027-01-05T00:00:00Z')).concat(C.fmsReadApp_(C.fmsAllSources_().find(x => x.sys === 'sysc'), new Date('2027-01-05T00:00:00Z')));
    const r = C.emCompute_('last', { today: '2027-01-05', data: { cl: [], del: [], adj: [], emps, fms: fmsRows } }), row = id => r.rows.find(x => x.empId === id);
    assert.deepStrictEqual([row('ID-9').sys.ind.score, row('ID-37').sys.ind.score, row('ID-41').sys.sysc.score, row('ID-42').sys.sysc.score], [0, -50, 0, -50]);
  } finally { C.getEmployees_ = save; C.fmsAppFeed_ = feed; }
});

t('SCOT\'s own Follow-up score replaces ours for the person and period it is sent for; without it our rule stays (28 Dec 2026)', () => {
  const emps = [{ EmpID: 'ID-22', Name: 'Jennifer Fernandes', Location: 'Office', Active: true }, { EmpID: 'ID-77', Name: 'Kashmira ( ZV Office)', Location: 'Office', Active: true }];
  const save = C.getEmployees_, feed = C.fmsAppFeed_, props = C.PropertiesService.getScriptProperties(); C.getEmployees_ = () => emps;
  const src = C.fmsAllSources_().find(x => x.sys === 'scot'), call = (id, doer, p, a) => ({ id, ref: 'E', step: 'Follow-up (Call)', doer, planned_at: p, actual_at: a, status: a ? 'done' : 'pending' });
  let f = { rows: [call('1', 'Kashmira', '2026-12-22T10:00:00+05:30', null), call('2', 'Kashmira', '2026-12-22T10:00:00+05:30', '2026-12-22T09:00:00+05:30')] };
  C.fmsAppFeed_ = () => f;
  const own = () => plain(C.fmsReadOwnScores_(src)), score = (key, o) => {
    const r = C.emCompute_(key, { today: '2026-12-28', data: { cl: [{ 'Task ID': 'c', EmpID: 'ID-22', Task: 'x', Status: 'Pending', DueDay: '2026-12-22' }], del: [], adj: [], emps, fms: C.fmsReadApp_(src, new Date('2026-12-28T12:00:00Z')), own: o } });
    return ['ID-22', 'ID-77'].map(id => r.rows.find(x => x.empId === id));
  };
  try {
    assert.strictEqual(C.fmsReadOwnScores_(src), null);                                  // SCOT sends none: our rule
    assert.strictEqual(score('last')[1].final, -25);
    f = Object.assign({}, f, { scores: [{ doer: 'Kashmira', week_start: '2026-12-21', score: -8 }, { doer: 'Jennie', week_start: '2026-12-21', score: 0 }, { doer: 'Jennie', week_start: '2026-12-28', score: -8 }, { doer: 'Kashmira', week_start: '2026-12-28', score: null }, { doer: 'Whole team', week_start: '2026-12-21', score: -1 }], monthly: [{ doer: 'Kashmira', month: '2026-12', score: -2.5 }] });
    const o = own();
    assert.deepStrictEqual(o, { 'scot|ID-77|2026-12-21': -8, 'scot|ID-22|2026-12-21': 0, 'scot|ID-22|2026-12-28': -8, 'scot|ID-77|2026-12': -2.5 });
    const [j, k] = score('last', o);
    assert.deepStrictEqual([k.final, k.fmsScore, k.sys.scot.wc, k.sys.scot.wot, k.assigned, k.pending], [-8, -8, -8, -8, 2, 1]);
    assert.deepStrictEqual([j.fmsScore, j.clScore, j.final], [0, -50, -25]);             // the checklist still counts
    assert.strictEqual(score('week', o)[0].final, -8);                                    // a score without a call due
    assert.strictEqual(score('week', o)[1].final, 'N/A');
    assert.strictEqual(score('month', o)[1].final, -2.5);
    assert.strictEqual(score('lastMonth', o)[1].final, 'N/A');
    const bad = x => { f = { rows: [], scores: [Object.assign({ doer: 'Kashmira', week_start: '2026-12-21', score: -8 }, x)] }; return () => C.fmsReadOwnScores_(src); };
    assert.throws(bad({ score: 'abc' }), /not readable/); assert.throws(bad({ score: 5 }), /not readable/); assert.throws(bad({ week_start: '21/12/2026' }), /not readable/); assert.throws(bad({ week_start: '2026-12-22' }), /Monday/);
    props.setProperty('FMS_OWN_SCORES', JSON.stringify(o)); f = { rows: [] }; assert.throws(() => C.fmsReadOwnScores_(src), /stopped sending/);
  } finally { C.getEmployees_ = save; C.fmsAppFeed_ = feed; props.setProperty('FMS_OWN_SCORES', '{}'); }
});

t('PMS (Lovable): machine steps go to that machine\'s operators, the app\'s doer is ignored (12 Dec 2026)', () => {
  const ctx = C;
  const src = ctx.fmsAllSources_().find(x => x.sys === 'pms');
  const emps = ['Sanjay', 'Sonu', 'Sudhir', 'Prasanjeet', 'Karimul', 'Rahul'].map((n, i) => ({ EmpID: 'ID-20' + i, Name: n, Location: 'Factory', Active: true }));
  const save = ctx.getEmployees_; ctx.getEmployees_ = () => emps;
  const feed = ctx.fmsAppFeed_; ctx.fmsAppFeed_ = () => ({ rows: [
    { id: 'a:production', ref: 'SO1', step: 'DBL-1 Production', doer: 'Namdev Lokhande', planned_at: '2026-11-24T19:00:00+05:30', actual_at: '2026-11-24T18:00:00+05:30', status: 'done' },
    { id: 'b:packing', ref: 'SO2', step: 'WCTL-1 Packing', doer: '', planned_at: '2026-11-24T19:00:00+05:30', actual_at: null, status: 'pending' },
    { id: 'c:production', ref: 'SO3', step: 'XYZ-9 Production', doer: '', planned_at: '2026-11-24T19:00:00+05:30', actual_at: null, status: 'pending' }] });
  try {
    const out = plain(ctx.fmsReadApp_(src, new Date('2026-12-01T00:00:00Z')));
    assert.deepStrictEqual(out.map(o => [o.Step, o.EmpID]), [['DBL-1 Production', 'ID-200'], ['DBL-1 Production', 'ID-201'], ['DBL-1 Production', 'ID-202'], ['WCTL-1 Packing', 'ID-204'], ['WCTL-1 Packing', 'ID-205'], ['XYZ-9 Production', '']]);
    assert.match(out[5].Note, /no operators set/);
  } finally { ctx.getEmployees_ = save; ctx.fmsAppFeed_ = feed; }
});

t('sheet tabs: one per period (Last Month included) + detail, written into the database; live sheet off', () => {
  rt.evalJs("PropertiesService.getScriptProperties().setProperty('EM_LIVE_SHEET_ID', '')");
  const res = rt.call('writeEmSheets_', []);
  assert.ok(res.updatedAt);
  const names = rt.sheetNames();
  ['EM Score (Last Week)', 'EM Score (This Week)', 'EM Score (This Month)', 'EM Score (Last Month)', 'EM Score Detail', 'EM Corrections'].forEach(n => assert.ok(names.includes(n), n));
  const sh = rt.ctx.SpreadsheetApp.getActive().getSheetByName('EM Score (Last Month)');
  assert.deepStrictEqual(plain(sh.getRange(4, 1, 1, 38).getValues()[0]), plain(rt.evalJs('EM_HEAD')));
  assert.match(String(sh.getRange(1, 1).getValues()[0][0]), /Last Month \(01 Nov 2026 – 30 Nov 2026\)/);
  const det = rt.ctx.SpreadsheetApp.getActive().getSheetByName('EM Score Detail');
  assert.strictEqual(det.getRange(1, 1, 1, 40).getValues()[0][6], 'PC Checklist Assigned');
});

t('correction of a D2C count through the API (Last Month), refused for a Delegation-only person', () => {
  const r = plain(rt.call('api_emAdjust', ['', { key: 'lastMonth', empId: 'ID-25', sys: 'd2c', assigned: 3, completed: 2, onTime: 1, date: '2026-11-10', reason: 'test correction' }]));
  const x = r.rows.find(y => y.empId === 'ID-25');
  assert.strictEqual(r.period.key, 'lastMonth');
  assert.deepStrictEqual(cnt(x.sys.d2c), [3, 2, 1]);
  assert.strictEqual(x.adj[0].sys, 'd2c');
  assert.throws(() => rt.call('api_emAdjust', ['', { key: 'last', empId: 'ID-43', sys: 'cl', assigned: 1, completed: 1, onTime: 1, reason: 'test' }]), /only Delegation/);
});

/* ---------- Stage 4: Old vs New (the original EM Scoring Dashboard is faked; every reason has a case) ---------- */
const pr = (x, k) => x.systems.includes(k) ? [x.sys[k].wc, x.sys[k].wot] : ['N/A', 'N/A'];
/** the old dashboard's row for a person, made from the app's own row (= "same"), then changed by each test */
const oldOf = x => ({ name: x.name, location: x.location, fms: x.fms, del: x.delAvg, final: x.final, assigned: x.oldAssigned, completed: x.oldCompleted, icon: x.icon,
  cl: pr(x, 'cl'), d2c: pr(x, 'd2c'), hiring: pr(x, 'hiring'), firing: pr(x, 'firing') });
const cmp = (data, change, extra) => {
  extra = extra || {};
  const d = Object.assign({ cl: [], del: [], fms: [], adj: [], emps: [] }, data);
  const rows = {};
  plain(C.emCompute_('last', { today: TODAY, data: d }).rows).forEach(x => { rows[x.empId] = oldOf(x); });
  if (change) change(rows);
  const r = plain(C.emCompare_({ from: '2026-11-23', rows, stale: extra.stale || [], at: '03/12/2026 10:00' }, { today: TODAY, data: d, hol: extra.hol || {} }));
  return { r, row: e => r.rows.find(x => x.empId === e) };
};
/** an FMS step with the sheet's own planned date and step number (what the reasons look at) */
const step = (sys, empId, no, sheetPlanned, planned, done) => Object.assign(fms(sys, empId, planned, done), { StepNo: no, SheetPlanned: D(sheetPlanned) });
const why = x => [x.status, x.reasons, x.unexplained];

/* ---------- every combination of systems, every location (hand-worked numbers, Last Week 23–28 Nov) ----------
 * Building blocks:
 *   CL4  = 4 checklist tasks: 2 on time, 1 done a day late, 1 not done → WC −25 · WOT −33.33 · score −29.165
 *   DEL2 = 2 delegation tasks: 1 on time, 1 not done                    → WC −50 · WOT 0      · score −25
 *   D2C2 = 2 D2C steps: 1 on time, 1 late                               → WC 0   · WOT −50    · score −25
 *   HIR1 = 1 hiring step, not done                                      → WC −100 · WOT N/A   · score −50
 *   FIR1 = 1 firing step, on time                                       → 0
 */
const CL4 = e => [cl(e, '2026-11-23', '2026-11-23 10:00'), cl(e, '2026-11-24', '2026-11-24 11:00'), cl(e, '2026-11-25', '2026-11-26 09:00'), cl(e, '2026-11-26', '')];
const DEL2 = e => [del(e, '2026-11-24', '2026-11-24 15:00'), del(e, '2026-11-25', '')];
const D2C2 = e => [fms('d2c', e, '2026-11-24 19:00', '2026-11-24 12:00'), fms('d2c', e, '2026-11-25 19:00', '2026-11-26 10:00')];
const HIR1 = e => [fms('hiring', e, '2026-11-24 18:00', '')];
const FIR1 = e => [fms('firing', e, '2026-11-25 18:00', '2026-11-25 09:00')];
const pick = x => ({ final: x.final, cl: x.clScore, fms: x.fmsScore, part80: x.fms, del: x.delAvg, tasks: [x.assigned, x.onTime, x.delayed, x.pending] });

t('case: Checklist + Delegation (Office) → Checklist 80% + Delegation 20%', () => {
  const x = run('last', { cl: CL4('ID-1'), del: DEL2('ID-1') }).row('ID-1');
  // −29.165 × 0.8 + −25 × 0.2 = −23.332 − 5 = −28.332
  assert.deepStrictEqual(pick(x), { final: -28.33, cl: -29.17, fms: 'N/A', part80: -29.17, del: -25, tasks: [6, 3, 1, 2] });
});
t('case: Checklist + Delegation (Factory) → same rule', () => {
  const x = run('last', { cl: CL4('ID-28'), del: DEL2('ID-28') }).row('ID-28');
  assert.deepStrictEqual([x.location, x.final, x.assigned], ['Factory', -28.33, 6]);
});
t('case: Checklist + FMS + Delegation → Checklist 40% + FMS 40% + Delegation 20%', () => {
  const x = run('last', { cl: CL4('ID-9'), del: DEL2('ID-9'), fms: HIR1('ID-9') }).row('ID-9');
  // 80% part = (−29.165 + −50) ÷ 2 = −39.5825 → final −39.5825 × 0.8 − 5 = −36.666
  assert.deepStrictEqual(pick(x), { final: -36.67, cl: -29.17, fms: -50, part80: -39.58, del: -25, tasks: [7, 3, 1, 3] });
});
t('case: Checklist + two FMS + Delegation → FMS = average of the two FMS', () => {
  const x = run('last', { cl: CL4('ID-9'), del: DEL2('ID-9'), fms: HIR1('ID-9').concat(FIR1('ID-9')) }).row('ID-9');
  // FMS = (−50 + 0) ÷ 2 = −25 · 80% part = (−29.165 − 25) ÷ 2 = −27.0825 → −21.666 − 5 = −26.666
  assert.deepStrictEqual(pick(x), { final: -26.67, cl: -29.17, fms: -25, part80: -27.08, del: -25, tasks: [8, 4, 1, 3] });
});
t('case: FMS + Delegation (D2C, no checklist) → FMS 80% + Delegation 20%', () => {
  const x = run('last', { del: DEL2('ID-25'), fms: D2C2('ID-25') }).row('ID-25');
  // −25 × 0.8 − 25 × 0.2 = −25
  assert.deepStrictEqual(pick(x), { final: -25, cl: 'N/A', fms: -25, part80: -25, del: -25, tasks: [4, 2, 1, 1] });
});
t('case: two FMS + Delegation (Hiring + Firing doer, no checklist task)', () => {
  const x = run('last', { del: DEL2('ID-9'), fms: HIR1('ID-9').concat(FIR1('ID-9')) }).row('ID-9');
  assert.deepStrictEqual(pick(x), { final: -25, cl: 'N/A', fms: -25, part80: -25, del: -25, tasks: [4, 2, 0, 2] });
});
t('case: Checklist + FMS, no Delegation → 50 / 50', () => {
  const x = run('last', { cl: CL4('ID-9'), fms: D2C2('ID-9') }).row('ID-9');
  // (−29.165 − 25) ÷ 2 = −27.0825
  assert.deepStrictEqual(pick(x), { final: -27.08, cl: -29.17, fms: -25, part80: -27.08, del: 'N/A', tasks: [6, 3, 2, 1] });
});
t('case: one system only → that system is the score', () => {
  assert.strictEqual(run('last', { cl: CL4('ID-1') }).row('ID-1').final, -29.17);       // checklist only
  assert.strictEqual(run('last', { del: DEL2('ID-1') }).row('ID-1').final, -25);        // delegation only
  assert.strictEqual(run('last', { fms: D2C2('ID-25') }).row('ID-25').final, -25);      // FMS only
  assert.strictEqual(run('last', {}).row('ID-1').final, 'N/A');                         // nothing due
});
t('case: location Delegation → Delegation only (a checklist task is ignored) · AI Automation → scored like Office', () => {
  const emps = [{ EmpID: 'ID-90', Name: 'AI person', Location: 'AI Automation', Active: true }];
  const r = run('last', { cl: CL4('ID-46').concat(CL4('ID-90')), del: DEL2('ID-46').concat(DEL2('ID-90')), emps });
  const d = r.row('ID-46');
  assert.deepStrictEqual([d.location, d.final, d.clScore, d.assigned, d.pending], ['Delegation', -25, 'N/A', 2, 1]);
  assert.deepStrictEqual(pick(r.row('ID-90')), { final: -28.33, cl: -29.17, fms: 'N/A', part80: -29.17, del: -25, tasks: [6, 3, 1, 2] });
});
t('case: Saransh / Mehtab (ID-41, ID-42, AI Automation) are scored: checklist 80% + delegation 20%', () => {
  const r = run('last', { cl: CL4('ID-41').concat([cl('ID-42', '2026-11-24', '2026-11-24 10:00')]), del: DEL2('ID-41') });
  assert.deepStrictEqual(pick(r.row('ID-41')), { final: -28.33, cl: -29.17, fms: 'N/A', part80: -29.17, del: -25, tasks: [6, 3, 1, 2] });
  assert.deepStrictEqual([r.row('ID-42').final, r.row('ID-42').icon], [0, '✓']);
});
t('Vijay (ID-35): kept in Employees, Delegation and his ALCO checklist (schedule IDs "S…", task IDs "AF-…"), still no EM row', () => {
  const S = { EMP: 'Employees', DEL: 'Delegation', SCH: 'ChecklistSchedules', CL: 'Checklist' };
  assert.deepStrictEqual([S.EMP, S.DEL, S.SCH, S.CL].map(n => C.removedEmployee_('ID-35', n, { ScheduleID: 'S714', 'Task ID': 'AF-12' })), [false, false, false, false]);
  assert.strictEqual(C.removedEmployee_('ID-35'), true);                                           // EM Score: still left out
  assert.deepStrictEqual(['ID-13', 'ID-39'].map(id => C.removedEmployee_(id, S.CL, { ScheduleID: 'S1' })), [true, true]);
  const r = run('last', { cl: [cl('ID-35', '2026-11-24', '')], emps: [{ EmpID: 'ID-35', Name: 'Vijay Patil', Location: 'Alco - Factory' }] });
  assert.strictEqual(r.row('ID-35'), undefined);
});
t('case: person in BOTH companies (a record in each) → one row per company + the combined score on both (11 Dec 2026)', () => {
  // ZV (ID-10): 2 on time · ALCO (ID-38 = Riyaz Shaikh (Alco Office)): 1 late, 1 not done · together = CL4
  const alco = (empId, due, done) => Object.assign(cl(empId, due, done), { 'Task ID': 'AO-' + (++id) });
  const both = [cl('ID-10', '2026-11-23', '2026-11-23 10:00'), cl('ID-10', '2026-11-24', '2026-11-24 11:00'), alco('ID-38', '2026-11-25', '2026-11-26 09:00'), alco('ID-38', '2026-11-26', '')];
  const emps = [{ EmpID: 'ID-10', Name: 'Riyaz Shaikh', Location: 'Office', Active: true }, { EmpID: 'ID-38', Name: 'Riyaz Shaikh (Alco Office)', Location: 'Alco - Office', Active: true }];
  const r = run('last', { cl: both, del: DEL2('ID-10'), emps });
  const z = r.row('ID-10'), a = r.row('ID-38');
  assert.deepStrictEqual([cnt(z.sys.cl), cnt(a.sys.cl)], [[2, 2, 2], [2, 1, 0]]);
  assert.deepStrictEqual([z.clScore, a.clScore, a.delAvg], [0, -75, 'N/A']);
  assert.deepStrictEqual([z.overall.final, z.overall.clScore, a.overall.final], [-28.33, -29.17, -28.33]);   // combined = the old single row
  assert.deepStrictEqual([z.alsoIn[0].empId, a.alsoIn[0].empId], ['ID-38', 'ID-10']);
  // an ALCO task saved under the ZV record still goes to the ALCO row (by the task's company)
  const moved = run('last', { cl: [alco('ID-10', '2026-11-24', '')], emps });
  assert.deepStrictEqual([cnt(moved.row('ID-38').sys.cl), moved.row('ID-10').sys.cl.assigned], [[1, 0, 0], 0]);
  // without the second record in Employees: its tasks still get their own row
  [['ID-36', 'ID-6'], ['ID-37', 'ID-9'], ['ID-40', 'ID-23']].forEach(([second, main]) => {
    const y = run('last', { cl: [alco(second, '2026-11-24', '')] });
    assert.deepStrictEqual([cnt(y.row(second).sys.cl), y.row(main).sys.cl.assigned], [[1, 0, 0], 0]);
  });
});
t('case: true duplicate records (Veena ID-66 → ID-25, Sachin Vadak ID-79 → ID-43) → one row', () => {
  const r = run('last', { del: [del('ID-66', '2026-11-24', '2026-11-24 10:00')], fms: [fms('d2c', 'ID-25', '2026-11-24 19:00', '2026-11-24 18:00')] });
  assert.deepStrictEqual([cnt(r.row('ID-25').sys.del), r.row('ID-66')], [[1, 1, 1], undefined]);
  const s = run('last', { del: [del('ID-79', '2026-11-24', '')] });
  assert.deepStrictEqual([cnt(s.row('ID-43').sys.del), s.row('ID-79')], [[1, 0, 0], undefined]);
});
t('case: everything on time → 0 · nothing done → −50 per system · delayed and pending both lower the score', () => {
  const ok = run('last', { cl: [cl('ID-1', '2026-11-24', '2026-11-24 10:00')], del: [del('ID-1', '2026-11-24', '2026-11-24 12:00')] }).row('ID-1');
  assert.deepStrictEqual([ok.final, ok.icon], [0, '✓']);
  const none = run('last', { cl: [cl('ID-1', '2026-11-24', '')], del: [del('ID-1', '2026-11-24', '')] }).row('ID-1');
  assert.deepStrictEqual([none.final, none.icon, none.pending], [-50, '✗', 2]);
  const late = run('last', { cl: [cl('ID-1', '2026-11-24', '2026-11-24 10:00'), cl('ID-1', '2026-11-25', '2026-11-27 10:00')] }).row('ID-1');
  assert.deepStrictEqual([late.final, late.delayed], [-25, 1]);   // WC 0 · WOT −50
});
t('case: final is rounded once (Delegation not pre-rounded) — same as the Edit preview', () => {
  // 80% part −2.38875, Delegation −36.365 (shown −36.37):
  // −2.38875 × 0.8 − 36.365 × 0.2 = −9.184 → −9.18 (rounding Delegation first gave −9.19)
  const d = [];
  for (let i = 0; i < 11; i++) d.push(del('ID-1', '2026-11-2' + (3 + (i % 5)), i < 3 ? '2026-11-23 09:00' : ''));
  const x = run('last', { del: d }).row('ID-1');
  assert.deepStrictEqual([x.delAvg, x.final], [-36.37, -36.37]);
  assert.strictEqual(C.emFinal_(-2.38875, -36.365, 'Office'), -9.18);   // −1.911 − 7.273 = −9.184
});

t('Old vs New: identical numbers → same for everyone', () => {
  const c = cmp({ cl: [cl('ID-2', '2026-11-24', '2026-11-24 10:00')], del: [del('ID-1', '2026-11-24', '')] });
  assert.deepStrictEqual(c.r.summary.unexplained + c.r.summary.explained, 0);
  assert.deepStrictEqual(why(c.row('ID-2')), ['same', [], []]);
  assert.ok(c.row('ID-2').fields.every(f => f.same));
  assert.deepStrictEqual([c.r.period.from, c.r.period.to], ['2026-11-23', '2026-11-28']);
});

t('Old vs New: in two FMS systems → average (old: sum ÷ 2)', () => {
  const c = cmp({
    cl: [cl('ID-9', '2026-11-23', '2026-11-23 10:00'), cl('ID-9', '2026-11-24', '2026-11-24 10:00')],
    fms: [fms('hiring', 'ID-9', '2026-11-25 19:00', '2026-11-25 12:00'), fms('hiring', 'ID-9', '2026-11-26 19:00', '')],
  }, o => { o['ID-9'].fms = -25; o['ID-9'].final = -25; });
  assert.deepStrictEqual(why(c.row('ID-9')), ['explained', ['avg'], []]);
  assert.deepStrictEqual([c.row('ID-9').oldFinal, c.row('ID-9').newFinal], [-25, -12.5]);
});

t('Old vs New: Hiring step planned on a Sunday', () => {
  const c = cmp({ fms: [step('hiring', 'ID-9', 1, '2026-11-25 19:00', '2026-11-25 19:00', '2026-11-25 10:00'), step('hiring', 'ID-9', 2, '2026-11-29 19:00', '2026-11-29 19:00', '')] },
    o => Object.assign(o['ID-9'], { hiring: [-50, 0], fms: -25, final: -25, assigned: 2, completed: 1 }));
  assert.deepStrictEqual(why(c.row('ID-9')), ['explained', ['sunday'], []]);
});

t('Old vs New: first D2C step on a Monday (score and count-only differences)', () => {
  const steps = done1 => [step('d2c', 'ID-26', 1, '2026-11-22 19:00', '2026-11-23 19:00', done1), step('d2c', 'ID-26', 2, '2026-11-24 19:00', '2026-11-24 19:00', '2026-11-24 10:00')];
  const a = cmp({ fms: steps('') }, o => Object.assign(o['ID-26'], { d2c: [0, 0], fms: 0, final: 0, assigned: 1, completed: 1 }));
  assert.deepStrictEqual(why(a.row('ID-26')), ['explained', ['d2cFirst'], []]);
  const b = cmp({ fms: steps('2026-11-23 10:00') }, o => Object.assign(o['ID-26'], { assigned: 1, completed: 1 }));   // same scores, one step fewer in the old
  assert.deepStrictEqual(why(b.row('ID-26')), ['explained', ['d2cFirst'], []]);
});

t('Old vs New: D2C step moved off an app holiday the old list did not have', () => {
  const c = cmp({ fms: [step('d2c', 'ID-27', 2, '2026-11-25 19:00', '2026-11-26 19:00', '2026-11-26 10:00')] },
    o => Object.assign(o['ID-27'], { d2c: [0, -100], fms: -50, final: -50 }), { hol: { '2026-11-25': 'Test holiday' } });
  assert.deepStrictEqual(why(c.row('ID-27')), ['explained', ['holiday'], []]);
});

t('Old vs New: Delegation now part of the score', () => {
  const c = cmp({ cl: [cl('ID-2', '2026-11-24', '2026-11-24 10:00')], del: [del('ID-2', '2026-11-24', '')] },
    o => Object.assign(o['ID-2'], { del: 'N/A', final: 0 }));
  assert.deepStrictEqual(why(c.row('ID-2')), ['explained', ['delegation'], []]);
  assert.strictEqual(c.row('ID-2').newFinal, -10);
});

t('Old vs New: Factory checklist from the app · the old tab not updated this week', () => {
  const data = { cl: [cl('ID-28', '2026-11-24', '2026-11-24 10:00'), cl('ID-28', '2026-11-25', '')] };
  const ch = o => Object.assign(o['ID-28'], { cl: [0, 0], fms: 0, final: 0 });
  assert.deepStrictEqual(why(cmp(data, ch).row('ID-28')), ['explained', ['checklist'], []]);
  const s = cmp(data, ch, { stale: [{ key: 'factory', name: 'Factory Checklist', week: '2026-11-16' }] });
  assert.deepStrictEqual(why(s.row('ID-28')), ['explained', ['stale'], []]);
  assert.strictEqual(s.r.stale[0].name, 'Factory Checklist');
});

t('Old vs New: "Tasks Completed" = done on time (old D2C counted every step done)', () => {
  const c = cmp({ fms: [fms('d2c', 'ID-26', '2026-11-24 19:00', '2026-11-25 10:00')] }, o => { o['ID-26'].completed = 1; });
  assert.deepStrictEqual(why(c.row('ID-26')), ['explained', ['doneOnTime'], []]);
});

t('Old vs New: an Office checklist difference has no expected reason → unexplained', () => {
  const c = cmp({ cl: [cl('ID-2', '2026-11-24', '2026-11-24 10:00')] }, o => Object.assign(o['ID-2'], { cl: [-50, 0], fms: -25, final: -25 }));
  assert.deepStrictEqual(why(c.row('ID-2')), ['unexplained', [], ['PC Checklist']]);
  assert.strictEqual(c.r.summary.unexplained, 1);
  const f = c.row('ID-2').fields.find(x => x.label === 'PC Checklist WC');
  assert.deepStrictEqual([f.old, f.new, f.same], [-50, 0, false]);
});

t('Old vs New: a person in only one of the two', () => {
  const c = cmp({ cl: [cl('ID-2', '2026-11-24', '2026-11-24 10:00')] }, o => {
    delete o['ID-2']; delete o['ID-5'];
    o['ID-99'] = { name: 'Left the company', location: 'Office', fms: -10, del: 'N/A', final: -10, assigned: 2, completed: 1, cl: [-50, 0], d2c: ['N/A', 'N/A'], hiring: ['N/A', 'N/A'], firing: ['N/A', 'N/A'] };
  });
  assert.deepStrictEqual(why(c.row('ID-2')), ['explained', ['newOnly'], []]);
  assert.deepStrictEqual(why(c.row('ID-99')), ['explained', ['oldOnly'], []]);
  assert.deepStrictEqual(why(c.row('ID-5')), ['same', [], []]);   // no score on either side
});

t('Old vs New: reading the original (week cells, values), keeping the copy, failed re-read', () => {
  assert.strictEqual(C.emWeekOf_('26/11/2026'), '2026-11-23');
  assert.strictEqual(C.emWeekOf_('2026-11-23'), '2026-11-23');
  assert.strictEqual(C.emWeekOf_(D('2026-11-28 10:00')), '2026-11-23');
  assert.deepStrictEqual([C.emOldVal_('-9.38'), C.emOldVal_(-35.7166), C.emOldVal_('N/A'), C.emOldVal_('-'), C.emOldVal_('')], [-9.38, -35.72, 'N/A', 'N/A', '']);
  const prop = k => rt.evalJs('PropertiesService.getScriptProperties().getProperty(' + JSON.stringify(k) + ')');
  const real = google.openById;
  let fail = '';
  const week = { 'D2C': '2026-11-23', 'HIRING & INDUCTION ': '2026-11-23', ' Firing FMS': '2026-11-23', 'Factory Checklist': '19/11/2026', 'ALCO-OFFICE': '26/11/2026', 'ALCO-FACTORY': '26/11/2026' };
  const dash = [['ID-2', 'Hiten', 'Office', 'Hiten', 'Hiten', '0.00', 'N/A', '0.00', '1.00', '1.00', '✓', '0.00', '0.00', 'N/A', 'N/A', 'N/A', 'N/A', 'N/A', 'N/A'],
    [], ['Total', '', ''], ['ID-99', 'Gone', 'Office', '', '', '-10', 'N/A', '-10', '2', '1', '!', '-50', '0', 'N/A', 'N/A', 'N/A', 'N/A', 'N/A', 'N/A']];
  google.openById = () => {
    if (fail) throw new Error(fail);
    return { getSheetByName: n => n === 'Dashboard (weekly)'
      ? { getLastRow: () => 5 + dash.length, getRange: (r, c, nr, nc) => ({ getValues: () => dash.map(x => Array.from({ length: nc }, (_, j) => x[j] == null ? '' : x[j])) }) }
      : n in week ? { getRange: () => ({ getValue: () => week[n] }) } : null };
  };
  try {
    const r = plain(rt.call('api_emCompare', ['', false]));
    assert.strictEqual(r.error, '');
    assert.deepStrictEqual(r.stale, [{ key: 'factory', name: 'Factory Checklist', week: '2026-11-16' }]);
    assert.ok(r.rows.find(x => x.empId === 'ID-99').reasons.includes('oldOnly'));
    assert.strictEqual(r.rows.find(x => x.empId === 'ID-2').fields.find(f => f.label === 'Final Score').old, 0);
    assert.strictEqual(JSON.parse(prop('EM_OLD')).from, '2026-11-23');
    fail = 'The caller does not have permission';
    const again = plain(rt.call('api_emCompare', ['', false]));          // the copy is used: no read
    assert.strictEqual(again.error, '');
    const re = plain(rt.call('api_emCompare', ['', true]));              // re-read fails: copy shown with the reason
    assert.match(re.error, /No permission/);
    assert.ok(re.rows.length > 0);
    rt.evalJs("PropertiesService.getScriptProperties().deleteProperty('EM_OLD')");
    const none = plain(rt.call('api_emCompare', ['', false]));
    assert.ok(!none.rows && /No permission/.test(none.error));
    rt.evalJs("PropertiesService.getScriptProperties().setProperty('EM_SOURCE_ID', '')");
    assert.deepStrictEqual(plain(rt.call('api_emCompare', ['', false])), { off: true });
    // the copy cannot be kept (Apps Script: value too large) → the comparison is still shown, without a false "read failed"
    rt.evalJs("PropertiesService.getScriptProperties().deleteProperty('EM_SOURCE_ID')");
    fail = '';
    const P = rt.evalJs('PropertiesService.getScriptProperties()'), set = P.setProperty;
    P.setProperty = function (k, v) { if (k === 'EM_OLD') throw new Error('Argument too large: value'); return set.call(this, k, v); };
    try {
      const big = plain(rt.call('api_emCompare', ['', true]));
      assert.strictEqual(big.error, '');
      assert.ok(big.rows.length > 0);
    } finally { P.setProperty = set; }
  } finally { google.openById = real; }
});

t('Old vs New: the kept copy is packed small (Apps Script: 9 KB per value) and reads back the same', () => {
  const rows = {};
  for (let i = 1; i <= 60; i++) rows['ID-' + i] = { name: 'A rather long employee name ' + i, location: 'Alco - Factory', fms: -45.28, del: 'N/A', final: -45.28, assigned: 31, completed: 9, icon: '!',
    cl: [-54.84, -35.71], d2c: ['N/A', 'N/A'], hiring: ['', ''], firing: ['N/A', 'N/A'] };
  const o = { from: '2026-11-23', at: '03/12/2026 10:00', stale: [{ key: 'factory', name: 'Factory Checklist', week: '2026-11-16' }], rows };
  const txt = C.emOldPack_(o);
  assert.ok(txt.length < 9000, 'packed ' + txt.length + ' bytes');
  assert.deepStrictEqual(plain(C.emOldUnpack_(txt)), o);
  assert.strictEqual(C.emOldUnpack_('{"from":"2026-11-23","rows":{}}'), null);   // a copy in the earlier format is read again
});

t('Old vs New: a D2C step moved over several holidays, or by a holiday only the old list has', () => {
  // app holiday Mon 23 Nov (not in the old list): Sun 22 → app Tue 24, old sheet Mon 23; done Tue 12:00 = on time only in the app
  const c = cmp({ fms: [step('d2c', 'ID-27', 2, '2026-11-22 19:00', '2026-11-24 19:00', '2026-11-24 12:00')] },
    o => Object.assign(o['ID-27'], { d2c: [0, -100], fms: -50, final: -50 }), { hol: { '2026-11-23': 'Test holiday' } });
  assert.deepStrictEqual(why(c.row('ID-27')), ['explained', ['holiday'], []]);
  // 10 Nov is in the old list only: the old sheet moved it to 11 Nov, the app kept 10 Nov
  const f = plain(C.emCompareFacts_([Object.assign(step('d2c', 'ID-25', 2, '2026-11-10 19:00', '2026-11-10 19:00', ''), {})], '2026-11-09', {}));
  assert.strictEqual(f['ID-25'].holidayMoved, 1);
});

t('corrections: one dated on the Sunday of Last Week still counts there', () => {
  const r = run('last', { adj: [{ empId: 'ID-2', sys: 'cl', date: '2026-11-29', dA: 1, dC: 1, dT: 1 }] });
  assert.deepStrictEqual(cnt(r.row('ID-2').sys.cl), [1, 1, 1]);
});

t('corrections: Factory / ALCO checklist corrections made with the old method are listed, not applied', () => {
  const data = { cl: [cl('ID-28', '2026-11-24', '2026-11-24 10:00'), cl('ID-2', '2026-11-24', '2026-11-24 10:00')],
    adj: [{ empId: 'ID-28', sys: 'cl', date: '2026-11-24', dA: 5, dC: 0, dT: 0, oldBase: true }, { empId: 'ID-2', sys: 'cl', date: '2026-11-24', dA: 1, dC: 0, dT: 0, oldBase: true },
      { empId: 'ID-28', sys: 'del', date: '2026-11-24', dA: 1, dC: 1, dT: 1, oldBase: false }, { empId: 'ID-2', sys: 'del', date: '2026-11-24', dA: 3, dC: 0, dT: 0, oldBase: true }] };
  const r = run('last', data), f = r.row('ID-28'), o = r.row('ID-2');
  assert.deepStrictEqual(cnt(f.sys.cl), [1, 1, 1]);                                  // Factory: not applied
  assert.deepStrictEqual([!!f.adj[0].notApplied, cnt(f.sys.del)], [true, [1, 1, 1]]);  // still listed; other corrections apply
  assert.deepStrictEqual(cnt(o.sys.cl), [2, 1, 1]);                                  // Office checklist was always the app's: applied
  assert.deepStrictEqual(cnt(o.sys.del), [0, 0, 0]);                                 // Delegation corrections made before: not applied (shifts / old tasks now counted)
  assert.match(o.adj.find(a => a.sys === 'del').notApplied, /week shifts/);
  // which corrections are "old method": created before the app first scored with the new method
  const since = rt.call('emMethodSince_', []);
  rt.evalJs("appendRows_(SHEET.ADJ, [{ AdjID: 'Aold', EmpID: 'ID-28', Name: 'x', Sys: 'cl', Date: '2026-11-24', dAssigned: 1, dCompleted: 0, dOnTime: 0, Reason: 'old', CreatedAt: new Date(" + (since - 86400000) + "), CreatedBy: 'App', Status: 'Active' }," +
    " { AdjID: 'Anew', EmpID: 'ID-28', Name: 'x', Sys: 'cl', Date: '2026-11-24', dAssigned: 1, dCompleted: 0, dOnTime: 0, Reason: 'new', CreatedAt: new Date(" + (since + 1000) + "), CreatedBy: 'App', Status: 'Active' }])");
  const list = plain(rt.call('emAdjustments_', []));
  assert.deepStrictEqual(['Aold', 'Anew'].map(id => list.find(a => a.id === id).oldBase), [true, false]);
});

t('checklist: tasks marked red in the old Task List are stopped (rule Ended, every item Cancelled), matched with sheet + frequency', () => {
  rt.evalJs('ensureSchema_()');
  const sch = (sid, name, task, code, active) => ({ ScheduleID: sid, EmpID: 'ID-x', Name: name, Task: task, Freq: code, Active: active, Notes: 'Loaded once from the old checklist (code ' + code + ')' });
  rt.evalJs('appendRows_(SHEET.SCH, ' + JSON.stringify([
    sch('SR1', 'Gauri', 'daily update on the No RM Sheet', 'D', true),                                  // red, still running
    sch('SR2', 'Mustan', '2009 income tax followup', 'W', true),                                         // red only as "M": the "W" one runs on
    sch('SR3', 'Sahadev Sharma', 'Monthly expense of company vechile sheet (factory task)', 'M', true),  // red only on the ALCO Factory sheet
    sch('SR4', 'Vijay Patil', 'Monthly expense of company vechile sheet (factory task)', 'M', 'Ended'),   // red on the ALCO Factory sheet
  ]) + ')');
  const item = (tid, sid, status) => ({ 'Task ID': tid, ScheduleID: sid, EmpID: 'ID-x', Task: 'x', Status: status, DueDay: '2026-11-24' });
  rt.evalJs('appendRows_(SHEET.CL, ' + JSON.stringify([item('9001', 'SR1', 'Completed'), item('9002', 'SR1', 'Pending'), item('9003', 'SR2', 'Completed'),
    item('F-9004', 'SR3', 'Completed'), item('AF-9005', 'SR4', 'Not Done'), item('AF-9006', 'SR4', 'Cancelled')]) + ')');
  const r = plain(rt.call('stopRedChecklist_', []));
  assert.deepStrictEqual([r.rulesFound, r.rulesEnded, r.itemsCancelled], [2, 1, 3]);
  const st = plain(rt.evalJs("JSON.stringify(readAll_(SHEET.CL).filter(function (c) { return /^(AF-)?900/.test(String(c['Task ID'])) || /^F-900/.test(String(c['Task ID'])); }).map(function (c) { return [String(c['Task ID']), c.Status, c.PrevStatus || '', c.DeletedReason ? 1 : 0]; }))"));
  assert.deepStrictEqual(JSON.parse(st), [['9001', 'Cancelled', 'Completed', 1], ['9002', 'Cancelled', 'Pending', 1], ['9003', 'Completed', '', 0],
    ['F-9004', 'Completed', '', 0], ['AF-9005', 'Cancelled', 'Not Done', 1], ['AF-9006', 'Cancelled', '', 0]]);
  assert.strictEqual(rt.evalJs("String(readAll_(SHEET.SCH).filter(function (s) { return s.ScheduleID === 'SR1'; })[0].Active)"), 'Ended');
  assert.deepStrictEqual(plain(rt.call('stopRedChecklist_', [])).itemsCancelled, 0);   // running it again changes nothing
  // the seed marks a red task as ended from the start
  assert.deepStrictEqual([C.clIsStopped_('', 'Gauri', 'daily update on the No RM Sheet', 'D'), C.clIsStopped_('', 'Mustan', '2009 income tax followup', 'W')], [true, false]);
});

t('name corrected in the app: every row of the person follows, other people and the old-app cells stay; EM shows the new name', () => {
  rt.evalJs('ensureSchema_()');
  rt.evalJs("appendRows_(SHEET.EMP, [{ EmpID: 'ID-4', Name: 'Abdul R', DelegationName: 'Abdul R', ChecklistName: 'Abdul', Email: 'abdul@example.com', Department: 'Accounts', Location: 'Office', Active: true }," +
    " { EmpID: 'ID-5', Name: 'Mangesh Margaj', DelegationName: 'Mangesh Margaj', ChecklistName: 'Mangesh', Email: 'mangesh@example.com', Location: 'Office', Active: true }])");
  rt.evalJs("appendRows_(SHEET.DEL, [{ TaskID: 'NT1', EmpID: 'ID-4', Name: 'Abdul R', DelegationName: 'Abdul R', Email: 'abdul@example.com', Task: 'old', Status: 'Completed', OldName: 'Abdul' }," +
    " { TaskID: 'NT2', EmpID: 'ID-4', Name: 'Abdul R', DelegationName: 'Abdul R', Email: 'abdul@example.com', Task: 'new', Status: 'Pending' }," +
    " { TaskID: 'NT3', EmpID: 'ID-5', Name: 'Mangesh Margaj', DelegationName: 'Mangesh Margaj', Task: 'other', Status: 'Pending' }])");
  rt.evalJs("appendRows_(SHEET.CL, [{ 'Task ID': 'NC1', EmpID: 'ID-4', Name: 'Abdul', Task: 'x', Status: 'Completed', DueDay: '2026-11-24' }])");
  const names = () => JSON.parse(rt.evalJs("JSON.stringify(readAll_(SHEET.DEL).filter(function (t) { return /^NT/.test(t.TaskID); }).map(function (t) { return [t.TaskID, t.Name, t.DelegationName, t.OldName || ''] }))"));
  // a save that changes only the email leaves the names of old rows alone
  rt.call('api_saveEmployee', ['', { _existing: true, EmpID: 'ID-4', Name: 'Abdul R', DelegationName: 'Abdul R', ChecklistName: 'Abdul', Email: 'abdul2@example.com', Location: 'Office', Active: true }]);
  assert.strictEqual(rt.evalJs("String(emNameEdited_()['ID-4'] || '')"), '');
  rt.call('api_saveEmployee', ['', { _existing: true, EmpID: 'ID-4', Name: 'Abdul Rehman', DelegationName: 'Abdul Rehman', ChecklistName: 'Abdul', Email: 'abdul2@example.com', Location: 'Office', Active: true }]);
  assert.deepStrictEqual(names(), [['NT1', 'Abdul Rehman', 'Abdul Rehman', 'Abdul'], ['NT2', 'Abdul Rehman', 'Abdul Rehman', ''], ['NT3', 'Mangesh Margaj', 'Mangesh Margaj', '']]);
  assert.strictEqual(rt.evalJs("readAll_(SHEET.CL).filter(function (c) { return c['Task ID'] === 'NC1'; })[0].Name"), 'Abdul');   // checklist name not changed
  const emps = [{ EmpID: 'ID-4', Name: 'Abdul Rehman', Location: 'Office' }, { EmpID: 'ID-5', Name: 'Mangesh M', Location: 'Office' }];
  const r = run('last', { emps });
  assert.deepStrictEqual([r.row('ID-4').name, r.row('ID-5').name], ['Abdul Rehman', 'Mangesh Margaj']);   // only a corrected name replaces the Master doer name
});

t('commitments: next week by default, −100 … 0, one per person and week, removable', () => {
  const W = plain(C.emCommitWeeks_('2026-12-03'));
  assert.deepStrictEqual(W, { last: '2026-11-23', week: '2026-11-30', next: '2026-12-07' });
  const r1 = plain(rt.call('api_emCommit', ['', { empId: 'ID-4', target: -12.345, note: 'checklist by 6 pm' }]));
  assert.deepStrictEqual([r1.week, r1.target, r1.name], ['2026-12-07', -12.35, 'Abdul Rehman']);
  rt.call('api_emCommit', ['', { empId: 'ID-4', week: '2026-12-07', target: -5 }]);
  const list = () => plain(rt.call('api_emCommits', [''])).list.filter(c => c.empId === 'ID-4');
  assert.deepStrictEqual(list().map(c => [c.week, c.target]), [['2026-12-07', -5]]);
  assert.throws(() => rt.call('api_emCommit', ['', { empId: 'ID-4', target: 5 }]), /between −100 and 0/);
  assert.throws(() => rt.call('api_emCommit', ['', { empId: 'ID-4', week: '2026-12-08', target: -5 }]), /Monday/);
  assert.throws(() => rt.call('api_emCommit', ['', { empId: 'ID-4', week: '2026-11-23', target: -5 }]), /this week or a later/);
  assert.throws(() => rt.call('api_emCommit', ['', { empId: 'ID-404', target: -5 }]), /not found/);
  rt.call('api_emCommit', ['', { empId: 'ID-4', week: '2026-12-07', target: '' }]);
  assert.deepStrictEqual(list(), []);
});

t('Rejection FMS: Sales + Purchase Rejection steps count in the FMS part, like D2C / Hiring / Firing', () => {
  // Avishkar (ID-20, Office): checklist 1 on time (0) · Sales Rejection 1 step done on time (0) · Purchase Rejection 2 steps, 1 pending (WC −50, WOT 0 → −25)
  // FMS = average(0, −25) = −12.5 · Checklist + FMS = (0 − 12.5) / 2 = −6.25 · no delegation → Final −6.25
  const r = run('last', { cl: [cl('ID-20', '2026-11-24', '2026-11-24 10:00')], fms: [fms('srej', 'ID-20', '2026-11-24 19:00', '2026-11-24 12:00'),
    fms('prej', 'ID-20', '2026-11-25 19:00', '2026-11-25 11:00'), fms('prej', 'ID-20', '2026-11-26 19:00', '')], emps: [{ EmpID: 'ID-20', Name: 'Avishkar Saigaonkar', Location: 'Office' }] });
  const x = r.row('ID-20');
  assert.deepStrictEqual([x.sys.srej.score, x.sys.prej.score, x.fmsScore, x.final], [0, -25, -12.5, -6.25]);
  assert.ok(x.systems.includes('srej') && x.systems.includes('prej'));
  assert.deepStrictEqual([x.assigned, x.completed, x.pending], [4, 3, 1]);
});

t('SCOT app: steps of any employee count in their FMS part; a step without a known doer is not scored', () => {
  // Jennifer (ID-22, Office): 2 app steps, 1 on time, 1 pending → WC −50, WOT 0 → −25 = Final (no checklist, no delegation) · a step whose doer is not in Employees (EmpID '') is ignored
  const r = run('last', { fms: [fms('scot', 'ID-22', '2026-11-24 15:00', '2026-11-24 12:00'), fms('scot', 'ID-22', '2026-11-25 15:00', ''), fms('scot', '', '2026-11-25 15:00', '')],
    emps: [{ EmpID: 'ID-22', Name: 'Jennifer', Location: 'Office' }] });
  const x = r.row('ID-22');
  assert.deepStrictEqual([x.sys.scot.score, x.fmsScore, x.final], [-25, -25, -25]);
  assert.ok(x.systems.includes('scot'));
  assert.strictEqual(r.row(''), undefined);
});

t('checklist: a recurring task deleted on all dates — upcoming removed, past only when asked (with a reason), restore brings them back', () => {
  rt.evalJs('ensureSchema_()');
  rt.evalJs("appendRows_(SHEET.SCH, [{ ScheduleID: 'SD1', EmpID: 'ID-x', Name: 'x', Task: 'weekly stock check', Freq: 'W', Active: 'TRUE' }])");
  const item = (tid, due, status) => ({ 'Task ID': tid, ScheduleID: 'SD1', EmpID: 'ID-x', Task: 'weekly stock check', Status: status, DueDay: due });
  rt.evalJs('appendRows_(SHEET.CL, ' + JSON.stringify([item('SD-a', '2026-11-20', 'Completed'), item('SD-b', '2026-11-27', 'Not Done'), item('SD-c', '2026-12-01', 'Pending'),
    item('SD-d', '2026-12-10', 'Pending'), item('SD-e', '2026-12-17', 'Pending'), item('SD-f', '2026-11-13', 'Cancelled')]) + ')');
  const st = () => JSON.parse(rt.evalJs("JSON.stringify(readAll_(SHEET.CL).filter(function (c) { return c.ScheduleID === 'SD1'; }).map(function (c) { return String(c['Task ID']) + ':' + c.Status; }))"));
  const pv = plain(rt.call('api_deleteSchedule', ['', 'SD1', { preview: true }]));
  assert.deepStrictEqual([pv.upcoming, pv.history], [2, 3]);
  assert.deepStrictEqual(st().length, 6);   // preview changes nothing
  assert.throws(() => rt.call('api_deleteSchedule', ['', 'SD1', { past: true }]), /reason/);
  const r = plain(rt.call('api_deleteSchedule', ['', 'SD1', { past: true, reason: 'given by mistake' }]));
  assert.deepStrictEqual([r.upcoming, r.past], [2, 3]);
  assert.deepStrictEqual(st(), ['SD-a:Cancelled', 'SD-b:Cancelled', 'SD-c:Cancelled', 'SD-f:Cancelled']);   // upcoming rows gone
  rt.call('api_setScheduleActive', ['', 'SD1', true]);
  assert.deepStrictEqual(st().filter(x => /SD-[a-f]/.test(x)), ['SD-a:Completed', 'SD-b:Not Done', 'SD-c:Pending', 'SD-f:Cancelled']);   // an item deleted on its own stays deleted
  // without "past": history is kept
  rt.call('api_deleteSchedule', ['', 'SD1']);
  assert.deepStrictEqual(st().filter(x => /SD-[a-f]/.test(x)), ['SD-a:Completed', 'SD-b:Not Done', 'SD-c:Pending', 'SD-f:Cancelled']);
  assert.strictEqual(rt.evalJs("String(readAll_(SHEET.SCH).filter(function (s) { return s.ScheduleID === 'SD1'; })[0].Active)"), 'Deleted');
});

t('checklist: all tasks of one person deleted at once (By Employee page)', () => {
  rt.evalJs("appendRows_(SHEET.SCH, [{ ScheduleID: 'SM1', EmpID: 'ID-y', Name: 'y', Task: 'a', Freq: 'W', Active: 'TRUE' }, { ScheduleID: 'SM2', EmpID: 'ID-y', Name: 'y', Task: 'b', Freq: 'W', Active: 'TRUE' }])");
  const item = (tid, sid, due, status) => ({ 'Task ID': tid, ScheduleID: sid, EmpID: 'ID-y', Task: 'x', Status: status, DueDay: due });
  rt.evalJs('appendRows_(SHEET.CL, ' + JSON.stringify([item('SM-a', 'SM1', '2026-11-20', 'Completed'), item('SM-b', 'SM1', '2026-12-10', 'Pending'), item('SM-c', 'SM2', '2026-11-27', 'Not Done'), item('SM-d', 'SM2', '2026-12-11', 'Pending')]) + ')');
  const pv = plain(rt.call('api_deleteSchedule', ['', ['SM1', 'SM2'], { preview: true }]));
  assert.deepStrictEqual([pv.count, pv.upcoming, pv.history], [2, 2, 2]);
  assert.throws(() => rt.call('api_deleteSchedule', ['', ['SM1', 'SM404']]), /not found/);
  assert.strictEqual(rt.evalJs("String(readAll_(SHEET.SCH).filter(function (s) { return s.ScheduleID === 'SM1'; })[0].Active)"), 'TRUE');   // nothing changed by the failed call
  const r = plain(rt.call('api_deleteSchedule', ['', ['SM1', 'SM2'], { past: true, reason: 'left the company' }]));
  assert.deepStrictEqual([r.count, r.upcoming, r.past], [2, 2, 2]);
  const st = JSON.parse(rt.evalJs("JSON.stringify(readAll_(SHEET.CL).filter(function (c) { return /^SM-/.test(c['Task ID']); }).map(function (c) { return c['Task ID'] + ':' + c.Status; }))"));
  assert.deepStrictEqual(st, ['SM-a:Cancelled', 'SM-c:Cancelled']);
});

t('weekly off: Office Sunday, Factory (ZV / ALCO) Friday — task dates and the score', () => {
  const occ = (rule, emp) => plain(rt.evalJs('occurrences_(Object.assign(' + JSON.stringify(rule) + ', { off: weekOffOf_(' + JSON.stringify(emp) + ') }), "2026-12-07", "2026-12-13", {})'));
  const office = { Location: 'Office' }, factory = { Location: 'Factory' }, alcoF = { Location: 'Alco - Factory' }, alcoO = { Location: 'Alco - Office' };
  assert.deepStrictEqual([office, factory, alcoF, alcoO].map(e => rt.evalJs('weekOffOf_(' + JSON.stringify(e) + ')')), [7, 5, 5, 7]);
  const daily = { freq: 'D', weekdays: [], monthDay: 1, start: '2026-01-01', end: '' };
  assert.deepStrictEqual(occ(daily, office), ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12']);              // Mon–Sat
  assert.deepStrictEqual(occ(daily, factory), ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-12', '2026-12-13']);             // no Friday, Sunday works
  const wk = d => ({ freq: 'W', weekdays: [d], monthDay: 1, start: '2026-01-01', end: '' });
  assert.deepStrictEqual([occ(wk(5), office), occ(wk(5), factory), occ(wk(7), office), occ(wk(7), alcoF)], [['2026-12-11'], ['2026-12-10'], ['2026-12-12'], ['2026-12-13']]);
  // the score: a Factory Sunday task counts in Last Week (Mon 23 – Sun 29 Nov), an Office one does not; Factory Saturday work done on Sunday is done
  const emps = [{ EmpID: 'ID-F', Name: 'F', Location: 'Factory' }, { EmpID: 'ID-O', Name: 'O', Location: 'Office' }];
  const r = run('last', { emps, cl: [cl('ID-F', '2026-11-29', '2026-11-29 10:00'), cl('ID-F', '2026-11-28', '2026-11-29 10:00'), cl('ID-O', '2026-11-29', '2026-11-29 10:00'), cl('ID-O', '2026-11-28', '')] });
  assert.deepStrictEqual(cnt(r.row('ID-F').sys.cl), [2, 2, 1]);
  assert.deepStrictEqual(cnt(r.row('ID-O').sys.cl), [1, 0, 0]);
});

t('Factory Friday off counts for every system, not only the checklist (29 Dec 2026)', () => {
  const emps = [{ EmpID: 'ID-F', Name: 'F', Location: 'Factory' }, { EmpID: 'ID-O', Name: 'O', Location: 'Office' }];   // Fri 27 Nov, Sat 28 Nov
  const both = f => ['ID-F', 'ID-O'].flatMap(id => ['2026-11-27', '2026-11-28'].map(d => f(id, d)));
  const r = run('last', { emps, fms: both((id, d) => fms('pms', id, d + ' 12:00', '')), del: both((id, d) => del(id, d, '')) });
  const n = id => { const x = r.row(id); return [x.sys.pms.assigned, x.sys.del.assigned]; };
  assert.deepStrictEqual([n('ID-F'), n('ID-O')], [[1, 1], [2, 2]]);
});

t('people marked as left are not in the EM Score; active again = back; two companies = per record (29 Dec 2026)', () => {
  const ids = (emps, merged) => plain(C.emCompute_('last', { today: '2026-12-02', merged, data: { cl: [], del: [], adj: [], fms: [], emps: emps.map(x => ({ EmpID: x[0], Name: x[0], Location: 'Office', Active: x[1] })) } }).rows.map(r => r.empId));
  assert.ok(!ids([['ID-900', false]]).includes('ID-900'));
  assert.ok(ids([['ID-900', true]]).includes('ID-900'));
  let a = ids([['ID-49', true], ['ID-75', false]]); assert.deepStrictEqual([a.includes('ID-49'), a.includes('ID-75')], [true, false]);
  a = ids([['ID-49', false], ['ID-75', true]]); assert.deepStrictEqual([a.includes('ID-49'), a.includes('ID-75')], [false, true]);
  assert.ok(ids([['ID-49', false], ['ID-75', true]], true).includes('ID-49'));   // combined score: still here through the other record
  assert.ok(!ids([['ID-49', false], ['ID-75', false]], true).includes('ID-49'));
  assert.ok(ids([['ID-66', false]]).includes('ID-25'));                          // D2C row without its own record: untouched
});

t('the page behind the email link shows both records of a person, like the email (29 Dec 2026)', () => {
  const save = [C.verifyEmp_, C.readAll_]; const seen = {};
  C.verifyEmp_ = id => ({ EmpID: id, Name: 'S', Active: true });
  C.readAll_ = sh => ['ID-49', 'ID-75', 'ID-1'].map(id => sh === 'Delegation' ? del(id, '2026-12-02', '') : cl(id, '2026-12-02', '')).filter(() => sh === 'Delegation' || sh === 'Checklist');
  try { ['ID-49', 'ID-75', 'ID-1'].forEach(id => { const d = C.api_emp_get(id, 'k'); seen[id] = [d.delegation.length, d.checklist.length]; }); }
  finally { [C.verifyEmp_, C.readAll_] = save; }
  assert.deepStrictEqual(seen, { 'ID-49': [2, 2], 'ID-75': [2, 2], 'ID-1': [1, 1] });
});

t('On Hold (14 Dec 2026): a held Delegation task is not in the EM Score, even overdue; resumed = counted again', () => {
  const held = Object.assign(del('ID-1', '2026-11-24', ''), { Status: 'On Hold' });
  const r = run('last', { del: [del('ID-1', '2026-11-24', '2026-11-24 10:00'), held] });
  assert.deepStrictEqual(cnt(r.row('ID-1').sys.del), [1, 1, 1]);
  const back = run('last', { del: [del('ID-1', '2026-11-24', '2026-11-24 10:00'), Object.assign({}, held, { Status: 'Pending' })] });
  assert.deepStrictEqual(cnt(back.row('ID-1').sys.del), [2, 1, 1]);
});
t('emails are signed by the owner: Delegation → Novena, checklist → Shifa, both → both', () => {
  const o = k => plain(C.mailOwner_(k));
  assert.ok(/Novena \(Delegation\)$/.test(o(['del']).from) && !/Shifa/.test(o(['del']).from));
  assert.ok(/Shifa \(Checklist\)$/.test(o(['cl']).from) && !/Novena/.test(o(['cl', 'cl']).text));
  assert.strictEqual(o(['cl', 'del']).text, 'Novena · Delegation\nShifa · Checklist');
});

t('score email: fixed template has the period, final, each system and every late / not-done task', () => {
  const r = run('last', { cl: CL4('ID-41'), del: DEL2('ID-41') });
  const x = r.row('ID-41');
  C.PropertiesService.getScriptProperties().setProperty('SECRET', 'test-secret');
  const m = plain(C.emScoreEmail_(r.period, x, { EmpID: 'ID-41', Name: 'Saransh', Email: 'a@b.co' }));
  assert.ok(/^Your EM Score — Last Week \(23 Nov 2026 – 28 Nov 2026\): -28\.33$/.test(m.subject), m.subject);
  assert.ok(m.html.includes('Late or not done — ' + x.items.filter(i => i.status !== 'On time').length));
  assert.ok(/Checklist: -29\.17/.test(m.text) && /Delegation: -25\.00/.test(m.text) && /PC Team/.test(m.text));
});

t('Mail to Director: ticked employees only, lowest first, average; address checked; default zam@zvsteels.com', () => {
  const r = run('last', { cl: CL4('ID-41').concat([cl('ID-2', '2026-11-24', '2026-11-24 10:00')]), del: DEL2('ID-41') });
  const rows = [r.row('ID-2'), r.row('ID-41')];
  const m = plain(C.emDirectorEmail_(r.period, rows));
  assert.ok(/^EM Score — Last Week \(23 Nov 2026 – 28 Nov 2026\): 2 employees, average -14\.16$/.test(m.subject), m.subject);
  assert.ok(m.text.indexOf(rows[1].name) < m.text.indexOf(rows[0].name), 'lowest score first');
  const p = plain(C.emDirectorMail_(r.period, rows, { send: false }));
  assert.strictEqual(p.to, 'zam@zvsteels.com');
  assert.throws(() => C.emDirectorMail_(r.period, rows, { send: false, to: 'not-an-email' }), /valid director email/);
  assert.throws(() => C.emDirectorMail_(r.period, [], { send: false }), /at least one/);
  // every name links to that person's detailed score in the app
  rt.evalJs("PropertiesService.getScriptProperties().setProperty('WEBAPP_URL', 'https://tasks.example.test/exec')");
  const l = C.emDirectorEmail_(r.period, rows);
  assert.ok(l.html.indexOf('href="https://tasks.example.test/exec?em=last&amp;emp=ID-41&amp;from=2026-11-23"') > 0, 'linked name');
  assert.ok(/Details: https:\/\/tasks\.example\.test\/exec\?em=last&emp=ID-2&from=2026-11-23/.test(l.text), 'link in plain text');
});

store.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log('\nEM Score engine: all ' + n + ' tests passed');
