// PC CHECKLIST DATA from the 4 old checklist sheets (Office · Factory · Alco Office · Alco Factory) -> src/SeedData.gs +
// src/SeedHistory.gs + tools/Data-Check-Report.html.  Every Master row is used exactly as it is in the old sheet.
//   1. python tools/extract-checklist.py office.xlsx factory.xlsx alco-office.xlsx alco-factory.xlsx checklist.json
//   2. node tools/refresh-checklist.js checklist.json [YYYY-MM-DD = today, IST]
//   3. deploy, then run reloadChecklistFromOldSystem (editor) / node server/cli.js reload-checklist  — or setup on a new database
//
// What is kept EXACTLY:
//   • every past row (planned up to today + 7 days): old Task ID, person, task, frequency code, planned date AND time, actual (done) time
//     (Office IDs as they are; Factory "F-<id>", Alco Office "AO-<id>", Alco Factory "AF-<id>" so the 4 sheets never clash)
//   • every future planned date of the old Master ("fixed dates", no Sunday / holiday moving) until the last old date, with the old due time
//   • after the last old date the repeating rule that best matches the old dates continues (tested with the app's own engine)
// People: tools/seed-doers.json + the doers of the Factory / Alco sheets (same EmpID / location as the original EM Scoring master).
const fs = require('fs'), vm = require('vm'), path = require('path');
const IN = process.argv[2], SRC = path.join(__dirname, '..', 'src'), OUTDIR = __dirname;
const TODAY = process.argv[3] || new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
if (!IN || !fs.existsSync(IN)) { console.error('Usage: node tools/refresh-checklist.js <checklist.json> [YYYY-MM-DD]'); process.exit(1); }
const OFF = 330 * 60000, pad = n => String(n).padStart(2, '0');
const Utilities = {
  formatDate(d, tz, f) { const x = new Date(d.getTime() + OFF); const m = { yyyy: x.getUTCFullYear(), MM: pad(x.getUTCMonth() + 1), dd: pad(x.getUTCDate()), HH: pad(x.getUTCHours()), mm: pad(x.getUTCMinutes()), ss: pad(x.getUTCSeconds()) }; return f.replace(/yyyy|MM|dd|HH|mm|ss/g, k => m[k]); },
  parseDate(s) { const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(s); return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) - OFF); },
};
const ctx = { Utilities, console, Logger: { log() {} } };
vm.createContext(ctx);
['Code.gs', 'Checklist.gs'].forEach(f => vm.runInContext(fs.readFileSync(path.join(SRC, f), 'utf8'), ctx));
const occ = (r, a, b, h) => vm.runInContext('occurrences_', ctx)(r, a, b, h);
const describe = r => vm.runInContext('describeRule_', ctx)(r);

const dn = y => Math.round(Date.UTC(+y.slice(0, 4), +y.slice(5, 7) - 1, +y.slice(8, 10)) / 864e5);
const wd = y => { const w = new Date(dn(y) * 864e5).getUTCDay(); return w === 0 ? 7 : w; };
const addDays = (y, n) => new Date((dn(y) + n) * 864e5).toISOString().slice(0, 10);
const clean = s => String(s || '').replace(/\r\n?/g, '\n').replace(/\t/g, ' ').replace(/[ ]{2,}/g, ' ').replace(/\s+\n/g, '\n').replace(/\n+$/, '').trim();
/** a sheet date cell → 'YYYY-MM-DD HH:MM' (a date typed as a raw number = days since 30/12/1899, wall clock) */
const when = s => {
  s = String(s || '').trim();
  let m = /^(\d{4}-\d{2}-\d{2})(?: (\d{2}):(\d{2}))?/.exec(s);
  if (m) return m[1] + ' ' + (m[2] || '00') + ':' + (m[3] || '00');
  if (/^\d+(\.\d+)?$/.test(s) && +s > 40000 && +s < 60000) { const x = new Date(Math.round((+s - 25569) * 864e5)); return x.toISOString().slice(0, 10) + ' ' + x.toISOString().slice(11, 16); }
  return '';
};

const D = JSON.parse(fs.readFileSync(IN, 'utf8'));
const SOURCES = ['office', 'factory', 'alco-office', 'alco-factory'];
SOURCES.forEach(k => { if (!D[k]) { console.error('Missing source ' + k + ' in ' + IN); process.exit(1); } });

// ---------- people ----------
// [Checklist name, Department, Email, Mobile, Active, Delegation (full) name]
const emps = JSON.parse(fs.readFileSync(path.join(__dirname, 'seed-doers.json'), 'utf8'));
const byShort = {}; emps.forEach(e => { byShort[clean(e[0]).toLowerCase()] = e; });
// the Alco Office sheet uses the same short names as Office, but they are separate people in the EM Scoring master (ID-36…40)
const ALCO_OFFICE = { pavitra: 'Pavitra (Alco Office)', tasneem: 'Tasneem (Alco Office)', shaikh: 'Riyaz Shaikh (Alco Office)', snehal: 'Snehal (Alco Office)', rashida: 'Rashida (Alco Office)' };
const FULL = { maruti: 'Maruti', sunil: 'Sunil P', uttam: 'Uttam Kumar', naveen: 'Naween Kumar', 'abdur rehman': 'Abdur Rehman' };
const personOf = (src, name) => src === 'alco-office' ? (ALCO_OFFICE[name.toLowerCase()] || name + ' (Alco Office)') : name;
const added = [], emailDiff = [];
SOURCES.forEach(src => {
  D[src].doers.forEach(r => {
    const name = clean(r[0]); if (!name) return;
    const short = personOf(src, name), k = short.toLowerCase();
    const email = clean(r[2]).toLowerCase().replace(/\s+/g, ''), mobile = clean(r[3]).replace(/[^\d+\/ ]/g, '').trim();
    const active = !/not\s*active/i.test(r[4] || '');
    if (byShort[k]) {
      const e = byShort[k];
      if (email && e[2] && email !== String(e[2]).toLowerCase() && src !== 'alco-office') emailDiff.push(short + ': kept ' + e[2] + ' (the ' + D[src].loc + ' sheet has ' + email + ')');
      return;
    }
    const base = src === 'alco-office' ? byShort[name.toLowerCase()] : null;   // same human as the Office person → same inbox / mobile
    const e = [short, clean(r[1]) || (base ? base[1] : ''), email || (base ? base[2] : ''), mobile || (base ? base[3] : ''), active,
      base ? clean(base[5]) + ' (Alco Office)' : (FULL[k] || short)];
    emps.push(e); byShort[k] = e; added.push(short + ' (' + D[src].loc + ')');
  });
});

// ---------- holidays: the Office sheet's gazetted holidays (GH) ----------
const HOL = {}, holList = [];
D.office.holidays.forEach(r => { [[0, 2, 3], [6, 8, 9]].forEach(([c, n, t]) => {
  const d = /^\d{4}-\d{2}-\d{2}/.test(r[c] || '') ? r[c].slice(0, 10) : '';
  if (d && /^GH$/i.test(String(r[t] || '').trim()) && !HOL[d]) { HOL[d] = 1; holList.push([d, clean(r[n])]); }
}); });
holList.sort((a, b) => a[0] < b[0] ? -1 : 1);

// ---------- rows → tasks ----------
const groups = {}, order = [], problems = [];
let rowsTotal = 0, maxOfficeId = 0;
SOURCES.forEach(src => {
  const ids = {};
  D[src].master.forEach(r => {
    const [sheetRow, name0, email, dept, id0, freq0, task0, planned0, actual0] = r;
    const name = clean(name0), task = clean(task0), freq = clean(freq0).toUpperCase(), id = String(id0).trim();
    const p = when(planned0), a = actual0 ? when(actual0) : '';
    if (!name || !task || !p || !/^\d+$/.test(id)) { problems.push(D[src].loc + ' row ' + sheetRow + ': ' + JSON.stringify(r).slice(0, 160) + ' — not a task row, skipped'); return; }
    if (ids[id]) { problems.push(D[src].loc + ' row ' + sheetRow + ': Task ID ' + id + ' twice — second skipped'); return; }
    if (actual0 && !a) problems.push(D[src].loc + ' row ' + sheetRow + ': Actual "' + actual0 + '" is not a date — kept as not done');
    ids[id] = 1; rowsTotal++;
    if (src === 'office') maxOfficeId = Math.max(maxOfficeId, +id);
    const person = personOf(src, name);
    if (!byShort[person.toLowerCase()]) { problems.push(D[src].loc + ' row ' + sheetRow + ': person "' + name + '" is not in any Doer List — added as inactive'); const e = [person, clean(dept), clean(email).toLowerCase(), '', false, person]; emps.push(e); byShort[person.toLowerCase()] = e; added.push(person + ' (inactive)'); }
    const k = src + '|' + person + '|' + task + '|' + freq;
    if (!groups[k]) { groups[k] = { src, person, dept: clean(dept), task, freq, rows: [] }; order.push(k); }
    groups[k].rows.push({ id: +id, due: p.slice(0, 10), hm: p.slice(11, 13) + p.slice(14, 16), actual: a ? a.slice(0, 10) + ' ' + a.slice(11, 13) + a.slice(14, 16) : '' });
  });
});

// ---------- best repeating rule (only used after the last old date, and for the description) ----------
function bestRule(f, dates) {
  const first = dates[0], C = [];
  if (f === 'D') C.push({ freq: 'D' });
  if (f === 'W' || f === 'D') {
    const w = {}; dates.forEach(d => { w[wd(d)] = (w[wd(d)] || 0) + 1; });
    const ks = Object.keys(w).map(Number).filter(k => k <= 6);
    ks.forEach(k => C.push({ freq: 'W', weekdays: [k] }));
    const multi = ks.filter(k => w[k] >= dates.length * 0.12).sort(); if (multi.length > 1) C.push({ freq: 'W', weekdays: multi });
  }
  if (f === 'F') [1, 2, 3, 4, 5, 6].forEach(k => { const s = dates.find(d => wd(d) === k); if (s) C.push({ freq: 'F', weekdays: [k], start: s }); });
  if (f === 'M' || f === 'H' || /^E/.test(f)) { for (let d = 1; d <= 31; d++) C.push({ freq: 'M', monthDay: d }); C.push({ freq: 'M', monthDay: 'L' }); for (let n = 1; n <= 5; n++) for (let k = 1; k <= 6; k++) C.push({ freq: 'N', weekdays: [k], monthDay: n }); }
  if (f === 'Q' || f === 'H') { for (let d = 1; d <= 31; d++) C.push({ freq: 'Q', monthDay: d }); C.push({ freq: 'Q', monthDay: 'L' }); }
  if (f === 'Y') { for (let d = 1; d <= 31; d++) C.push({ freq: 'Y', monthDay: d }); C.push({ freq: 'Y', monthDay: 'L' }); }
  if (!C.length) C.push({ freq: 'M', monthDay: +first.slice(8, 10) });
  const sample = dates.slice(-60), set = new Set(sample);   // the newest dates decide (fast and the most relevant)
  let best = null;
  C.forEach(c => {
    const r = { freq: c.freq, weekdays: c.weekdays || [], monthDay: c.monthDay === undefined ? '' : c.monthDay, start: c.start || first, end: '' };
    const gen = occ(r, sample[0], sample[sample.length - 1], HOL);
    let m = 0; gen.forEach(d => { if (set.has(d)) m++; });
    const val = m * 2 - (gen.length - m);
    if (!best || val > best.val) best = { r, val };
  });
  return best.r;
}

const HORIZON = addDays(TODAY, 7);
const tasks = [], history = [], report = [];
order.forEach(k => {
  const g = groups[k];
  g.rows.sort((a, b) => a.due < b.due ? -1 : a.due > b.due ? 1 : a.id - b.id);
  const dates = Array.from(new Set(g.rows.map(r => r.due))).sort();
  const last = dates[dates.length - 1];
  const tc = {}; g.rows.forEach(r => { tc[r.hm] = (tc[r.hm] || 0) + 1; });
  const dueTime = Object.keys(tc).sort((a, b) => tc[b] - tc[a])[0];
  const rule = bestRule(g.freq, dates);
  const future = dates.filter(d => d >= TODAY);
  const ended = !future.length;
  const idx = tasks.length;
  tasks.push({ g, rule, fixed: future, fixedUntil: ended ? '' : last, ended, dueTime });
  g.rows.filter(r => r.due <= HORIZON || r.actual).forEach(r => history.push([idx, r.id, r.due, r.hm, r.actual]));   // + rows done early (planned later)
  report.push({ src: D[g.src].loc, name: g.person, task: g.task, code: g.freq, rule: describe(Object.assign({ fixed: [], fixedUntil: '' }, rule)), time: dueTime.slice(0, 2) + ':' + dueTime.slice(2),
    rows: g.rows.length, done: g.rows.filter(r => r.actual).length, next: future.slice(0, 3), last: last, ended });
});

// ---------- self-check: what the app will build = the old Master, row by row ----------
const PREFIX = { office: '', factory: 'F-', 'alco-office': 'AO-', 'alco-factory': 'AF-' };
const prefixOf = src => (D[src].prefix != null ? D[src].prefix : PREFIX[src]);
let checked = 0; const mism = [];
tasks.forEach((t, i) => {
  const gen = t.ended ? [] : occ({ freq: t.rule.freq, weekdays: t.rule.weekdays, monthDay: t.rule.monthDay, start: t.rule.start, end: '', fixed: t.fixed, fixedUntil: t.fixedUntil, fixedExact: true, holBase: HOL }, TODAY, t.fixedUntil || TODAY, HOL);
  const want = t.fixed;
  checked += want.length;
  if (gen.length !== want.length || gen.some((d, j) => d !== want[j])) mism.push(report[i].src + ' · ' + t.g.person + ' · ' + t.g.task + ': future dates differ (' + gen.length + ' vs ' + want.length + ')');
});

// ---------- write SeedData.gs ----------
const js = v => JSON.stringify(v);
const bySrc = s => tasks.filter(t => t.g.src === s);
fs.writeFileSync(path.join(SRC, 'SeedData.gs'), `/**
 * SEED DATA — PC Checklist, entered ONCE into the new system (no sheet connection afterwards).
 * Generated on ${TODAY} by tools/refresh-checklist.js from the 4 OLD checklist sheets, tab "Master" (every row):
${SOURCES.map(s => ' *   ' + (D[s].loc + ':').padEnd(16) + String(D[s].master.length).padStart(6) + ' rows · ' + bySrc(s).length + ' tasks' + (prefixOf(s) ? ' · Task IDs "' + prefixOf(s) + '<old id>"' : ' · Task IDs as they are')).join('\n')}
 * Future dates = the old Master's own planned dates, exactly (fixed dates), until the last old date; the rule continues after it.
 *
 * SEED_EMPLOYEES: [Checklist name, Department, Email, Mobile, Active, Delegation (full) name]
 * SEED_TASKS:     [Name, Department, Task, OldFreqCode, Freq, Weekdays, MonthDay, StartDate, FixedDates(csv), FixedUntil, Ended(1/0), DueTime(HH:mm), TaskIdPrefix]
 */

const SEED_EMPLOYEES = [
${emps.map(e => '  ' + js(e)).join(',\n')},
];

const SEED_TASKS = [
${tasks.map(t => '  ' + js([t.g.person, t.g.dept, t.g.task, t.g.freq, t.rule.freq, (t.rule.weekdays || []).join(','), t.rule.monthDay === '' ? '' : String(t.rule.monthDay), t.rule.start, t.fixed.join(','), t.fixedUntil, t.ended ? 1 : 0, t.dueTime.slice(0, 2) + ':' + t.dueTime.slice(2), prefixOf(t.g.src)])).join(',\n')},
];

// gazetted holidays (GH) of the Office checklist "Holiday List"
const SEED_HOLIDAYS = [
${holList.map(h => '  ' + js([h[0].slice(8, 10) + '/' + h[0].slice(5, 7) + '/' + h[0].slice(0, 4), h[1]])).join(',\n')},
];

const SEED_CL_SEQ = ${maxOfficeId};   // highest Office Task ID in the old Master — new checklist rows continue after it
`);

// ---------- write SeedHistory.gs ----------
const D0 = dn('2026-01-01');
const mins = a => { const v = (dn(a.slice(0, 10)) - D0) * 1440 + (+a.slice(11, 13)) * 60 + (+a.slice(13, 15)); if (v < 0) throw new Error('Actual before 2026: ' + a); return v.toString(36); };
const lines = history.map(h => { if (dn(h[2]) < D0) throw new Error('Planned before 2026: ' + h[2]); return [h[0].toString(36), h[1].toString(36), (dn(h[2]) - D0).toString(36), h[3] === '2330' ? '' : h[3], h[4] ? mins(h[4]) : ''].join(','); });
const chunk = 1200, parts = [];
for (let i = 0; i < lines.length; i += chunk) parts.push(lines.slice(i, i + chunk).join(';'));
fs.writeFileSync(path.join(SRC, 'SeedHistory.gs'), `/**
 * SEED HISTORY — every old checklist row planned up to ${HORIZON} (today ${TODAY} + 7 days), from the 4 old sheets' Master tabs, loaded ONCE.
 * ${history.length} rows: ${history.filter(h => h[4]).length} done (with the real Actual time), ${history.filter(h => !h[4]).length} not done (stay pending, like the old report).
 * Format (base36): taskIndex,oldTaskId,plannedDay(days since 2026-01-01),plannedHHmm(empty = 23:30),actual(minutes since 2026-01-01 00:00 IST; empty = not done)
 */
const SEED_AS_OF = '${TODAY}';   // the history is complete up to this day (setup warns if it is older)
const SEED_HISTORY = [
${parts.map(p => '  ' + js(p)).join(',\n')},
];
`);

// ---------- report ----------
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
fs.writeFileSync(path.join(OUTDIR, 'Data-Check-Report.html'), `<!doctype html><html><head><meta charset="utf-8"><title>Data check — PC Checklist import</title>
<style>body{font:13px/1.45 Roboto,Segoe UI,Arial,sans-serif;margin:24px;color:#222}h1{font-size:20px;font-weight:500}table{border-collapse:collapse;width:100%}th{background:#FF8C00;text-align:left;padding:6px 8px;position:sticky;top:0}td{border-bottom:1px solid #eee;padding:5px 8px;vertical-align:top}.muted{color:#777}input{padding:6px 10px;width:320px;margin:8px 0}</style></head><body>
<h1>Data check — PC Checklist from the 4 old sheets (${TODAY})</h1>
<p>${SOURCES.map(s => '<b>' + D[s].loc + '</b> ' + D[s].master.length + ' rows').join(' · ')} → <b>${rowsTotal}</b> rows used · ${tasks.length} recurring tasks · ${history.length} rows loaded now (up to ${HORIZON}) · future dates checked: <b>${checked}</b>, differences: <b>${mism.length}</b></p>
${added.length ? '<p>People added from the Factory / Alco sheets: ' + esc(added.join(', ')) + '</p>' : ''}
${emailDiff.length ? '<p>Email kept from the Office data (the other sheet differs): ' + esc(emailDiff.join(' · ')) + '</p>' : ''}
${problems.length ? '<p>Rows not used / notes:<br>' + problems.map(esc).join('<br>') + '</p>' : ''}
<input placeholder="Filter…" oninput="for(const r of document.querySelectorAll('tbody tr'))r.style.display=r.innerText.toLowerCase().includes(this.value.toLowerCase())?'':'none'">
<table><thead><tr><th>#</th><th>Sheet</th><th>Name</th><th>Task</th><th>Old freq</th><th>Due time</th><th>Rows</th><th>Done</th><th>Next old dates (kept exactly)</th><th>Last old date</th><th>Rule after that</th></tr></thead><tbody>
${report.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(r.src)}</td><td>${esc(r.name)}</td><td>${esc(r.task)}</td><td>${esc(r.code)}</td><td>${r.time}</td><td>${r.rows}</td><td>${r.done}</td><td>${r.ended ? '<span class="muted">ended</span>' : r.next.join('<br>')}</td><td>${r.last}</td><td class="muted">${esc(r.rule)}</td></tr>`).join('\n')}
</tbody></table></body></html>`);

console.log(JSON.stringify({ today: TODAY, rows: rowsTotal, tasks: tasks.length, ended: tasks.filter(t => t.ended).length, historyRows: history.length, historyDone: history.filter(h => h[4]).length,
  futureDatesChecked: checked, futureMismatch: mism.length, people: emps.length, added, emailDiff, holidays: holList.length, maxOfficeId, problems: problems.length }, null, 1));
SOURCES.forEach(s => console.log('  ' + D[s].loc.padEnd(15) + ' rows ' + String(D[s].master.length).padStart(6) + ' · tasks ' + bySrc(s).length + ' · done ' + bySrc(s).reduce((n, t) => n + t.g.rows.filter(r => r.actual).length, 0)));
problems.forEach(p => console.log('  NOTE ' + p));
mism.slice(0, 20).forEach(m => console.log('  MISMATCH ' + m));
