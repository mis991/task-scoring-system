/**
 * FMS READER (EM Score, stage 1)
 *
 * Reads the raw task rows of every FMS Google Sheet that counts in the EM Score (D2C, Hiring & Induction, Firing),
 * turns each step of each row into one line {system, doer, reference, step, planned, actual} and keeps them in the
 * FmsSteps tab. The EM Score is calculated from that tab (stage 2) instead of the old scoring sheets.
 *
 * - The FMS sheets are only READ, never written.
 * - A new FMS later = one new entry in FMS_SOURCES (sheet, doer, step columns).
 * - Refreshed every 10 minutes (queueJob) and by "Update sheet now". A sheet that cannot be read keeps its last
 *   good rows, and the EM page says which sheet failed and why.
 * - Dates that cannot be read, or look wrong (done before the row was created, done in the future), are kept with
 *   a Note so they can be listed on the EM page instead of being skipped silently.
 */

/** First planned day scored from the Induction app; the Hiring sheet's after-joining steps count up to the day before (26 Dec 2026). */
const FMS_INDUCTION_FROM = '2026-12-26';

/** Veena's and Tabassum's sheets have the same layout. */
const FMS_D2C_STEPS = [
  ['Intimation to sales person', 'Q', 'R'],
  ['Due Reminder intimation', 'V', 'W'],
  ['First Follow-Up', 'AA', 'AB'],
  ['Second follow-up', 'AF', 'AG'],
  ['Third Follow-up', 'AK', 'AL'],
  ['Fourth Follow-up & Escalation to Credit Team', 'AP', 'AQ'],
];

/**
 * Every FMS that counts. sys = system key used by the score · empId/doer = who is scored for every step ·
 * id/tab/firstRow = where the raw rows are (column A = reference) · steps = [name, planned column, actual column] ·
 * shift = planned dates on a Sunday or a holiday of the app's Holidays tab move to the next working day, same time
 *   (D2C only, as the old D-3A tab did with its own Holiday List — decided 3 Dec 2026: one company list, the app's) ·
 * createdCol = column with the row's creation time (used only to flag impossible dates).
 */
const FMS_SOURCES = [
  { sys: 'd2c', name: 'D2C FMS', empId: 'ID-25', doer: 'Veena', id: '1iPeJ-2f8VIYcg75HKTozw9XbT4JD6s6I-u1WgZO3LRc', tab: 'FMS', firstRow: 10, shift: true, steps: FMS_D2C_STEPS },
  { sys: 'd2c', name: 'D2C FMS', empId: 'ID-26', doer: 'Tabassum', id: '1Z3wvimGlqbugcYkspRFSgL-o9QGaoLBVnr4914ienE8', tab: 'FMS', firstRow: 10, shift: true, steps: FMS_D2C_STEPS },
  { sys: 'd2c', name: 'D2C FMS', empId: 'ID-27', doer: 'Sarika', id: '1MFbpR-LOHTHO2jrzdWJE8kl01-j_mjXkg3L1UYyXaKE', tab: 'FMS', firstRow: 10, shift: true,
    steps: [
      ['Sharing Invoice Copy', 'L', 'M'],
      ['Sharing Bill Details with Buyer (Excel)', 'Q', 'R'],
      ['Follow-up 1', 'V', 'W'],
      ['Follow-up 2', 'AA', 'AB'],
      ['Follow-up 3', 'AF', 'AG'],
      ['Escalation to Director', 'AK', 'AL'],
    ] },
  { sys: 'hiring', name: 'Hiring & Induction', empId: 'ID-9', doer: 'Tasneem', id: '1TW8xxWnY-ncDC3LfF0IxOsqXq7zzm7J9R_THU6iL348', tab: 'FMS', firstRow: 10, createdCol: 'B',
    steps: fmsEvery_('V', 4, ['Identify Hiring Need', 'Draft JD', 'Post Job Advertisement', 'Shortlist', 'Initial HR Interview', 'Technical Interview',
      'Evaluate Feedback', 'Final Interview', 'Hiring Decision', 'Extend Job Offer', 'Candidate Accepts', 'Onboard New Employee', 'Whatsapp',
      'Give Joining Letter', 'Orientation', 'Collect Documents', 'Training from Senior', 'Create Tally', 'Employee training']),
    // from this day the steps after joining are scored from the Induction app (FMS_APP_SOURCES 'ind'), not from this sheet: a joinee must not count twice
    until: { date: FMS_INDUCTION_FROM, steps: ['Onboard New Employee', 'Whatsapp', 'Give Joining Letter', 'Orientation', 'Collect Documents', 'Training from Senior', 'Create Tally', 'Employee training'] } },
  { sys: 'firing', name: 'Firing FMS', empId: 'ID-9', doer: 'Tasneem', id: '1BsJj36WYkbAahZFjGFtQBwE9E-R8vFkqWu8JtD2X99c', tab: 'FMS', firstRow: 10, createdCol: 'B',
    steps: fmsEvery_('M', 4, ['Resignation & Acknowledgement', 'Exit Interview', 'Clearance & Handover', 'Final Settlement', 'Documentation & Records Update',
      'Exit Formalities Completion', 'Feedback to directors', 'Send Email to customers', 'Whatsapp']) },   // last = "Submit Resignation letter to MD", called Whatsapp in the scoring sheet
  // Rejection FMS (connected 7 Dec 2026). Columns = each sheet's own "Steps Directory". Row 8 is the sheet's sample row (AE-1000), data from row 10.
  // Sales Rejection: only the steps whose doer is Avishkar are scored. The salesperson steps (visit customer, lift back, material used) and
  // "Check documents and issue DN/CN" (doer written as Sonali Salunke and as Sachin) wait until HR confirms whose they are.
  { sys: 'srej', name: 'Sales Rejection FMS', empId: 'ID-20', doer: 'Avishkar', id: '1afs7-lvcl_0JU0JLUJXTGp-7L1E9YhyAmp5OaOiG7bg', tab: 'FMS', firstRow: 10, createdCol: 'B',
    steps: [
      ['QC person responds via email', 'Y', 'Z'],
      ['If unresolved QC visits and resolves the issue (TAT 3 days)', 'AI', 'AJ'],
      ['QC to be done at the warehouse', 'BC', 'BD'],
    ] },
  { sys: 'prej', name: 'Purchase Rejection FMS', empId: 'ID-20', doer: 'Avishkar', id: '1docD2mY_3PVB3CkuAJ6fB51tkpb9uJW_1ddlyj48Sc8', tab: 'FMS', firstRow: 10, createdCol: 'B',
    steps: [
      ['Inspection Details', 'L', 'M'],
      ['Supplier Intimation', 'V', 'W'],
      ['Supplier Response', 'AE', 'AF'],
      ['Internal Review', 'AN', 'AO'],
      ['Material Decision', 'AV', 'AW'],
      ['Commercial Action', 'BD', 'BE'],
      ['Closure', 'BL', 'BM'],
    ] },
];

const FMS_SYS_NAME = { d2c: 'D2C FMS', hiring: 'Hiring & Induction', firing: 'Firing FMS', srej: 'Sales Rejection FMS', prej: 'Purchase Rejection FMS', scot: 'SCOT', crms: 'CRMS', pms: 'PMS (Lovable)', ind: 'Induction FMS', sysc: 'System Creation FMS' };

/**
 * FMS web apps (Lovable / Emergent) with a read-only export link (server/fms-apps.js reads them every 10 minutes and hands the
 * rows over through fmsAppFeed_). One row = one step; the doer can be any employee, matched by name / email.
 * alias = names the app uses that are not an employee's name (lower case). Cancelled rows are not scored.
 * Connected 11 Dec 2026: SCOT ("Jennie" = Jennifer; "Sachin" = Sachin Vadak, confirmed by MIS).
 */
const FMS_APP_SOURCES = [
  // Two apps on this same server, read by the FMS bridge (server/deploy/fms-bridge, 26 Dec 2026).
  // Induction: the app names no person ("HR Department") → Tasneem, ZV joinees on her ZV record, Alco joinees on her ALCO record; RocketCorp is not read.
  // from = steps planned before this day are not taken: the Hiring sheet scored them (its `until`).
  { sys: 'ind', app: 'INDUCTION', name: 'Induction FMS', doer: 'Tasneem', empId: 'app', from: FMS_INDUCTION_FROM,
    alias: { 'hr (zv office)': 'ID-9', 'hr (alco office)': 'ID-37' } },
  // System Creation: every step belongs to the person the app shows (the assignee; Testing & UAT = the requester)
  { sys: 'sysc', app: 'SYSFMS', name: 'System Creation FMS', doer: 'by name in the app', empId: 'app',
    alias: { 'saransh gupta': 'ID-41', 'mehtab': 'ID-42' } },
  // Only "Follow-up (Call)" is scored (audit 11 Dec 2026): "Enquiry Received" is ticked automatically a few ms after its planned time, and the six
  // pipeline stages all get planned = the enquiry's creation time (no real deadline). Re-enable them once the app gives each stage its own deadline.
  // ownScore (28 Dec 2026): SCOT's own Follow-up score replaces our WC / WOT score for every person and period it sends one for (fmsOwnScores_).
  { sys: 'scot', app: 'SCOT', name: 'SCOT', doer: 'by name in the app', empId: 'app', ownScore: true,
    alias: { jennie: 'ID-22', kashmira: 'ID-77', 'sachin vadak': 'ID-43' },
    skipSteps: ['enquiry received', 'contact customer', 'quotation shared', 'price negotiation', 'follow-up done', 'order received', 'order confirmation'] },
  // CRMS (connected 11 Dec 2026): order steps (Sales Order → Delivered). Names as the app spells them → the person's ZVSPL record
  // (Sunil Prajapati has only an ALCO record). "UNASSIGNED" steps have no doer: not scored, not listed.
  // skipSteps: the export marks these document steps "done" WITHOUT a done time (11 Dec 2026), so they cannot be scored yet —
  // remove them from this list once the CRMS export sends actual_at for them.
  // PMS (Lovable): the export's doer is the sales order owner (or blank), so each machine's Production + Packing steps go to the
  // machine's operators as the PMS Scoring Report shows them (12 Dec 2026). Matched by exact Employees name.
  { sys: 'pms', app: 'PMS', name: 'PMS (Lovable)', doer: 'machine operators', empId: 'app',
    machineDoers: { 'dbl-1': ['Sanjay', 'Sonu', 'Sudhir'], 'slit-1': ['Sanjay', 'Sonu', 'Sudhir'], 'nctl-1': ['Prasanjeet'], 'wctl-1': ['Karimul', 'Rahul'] } },
  { sys: 'crms', app: 'CRMS', name: 'CRMS', doer: 'by name in the app', empId: 'app', skip: ['unassigned'],
    skipSteps: ['vehicle no shared', 'tc sent', 'qc photo sent', 'invoice sent', 'mtc sent', 'e-way bill sent', 'packing list sent'],
    alias: { 'niraj tiwari': 'ID-96', 'taher kalawala': 'ID-84', 'swanil sinde': 'ID-85', 'tarique khan': 'ID-88', 'subhendu dey': 'ID-57',
      'samarpan more': 'ID-80', 'chinmay patil': 'ID-82', 'avishkar': 'ID-20', 'sahadev sharma': 'ID-28', 'akash': 'ID-98', 'shubham gawade': 'ID-87',
      'nitin ranaware': 'ID-95', 'vishal kadam': 'ID-93', 'sunil prajapati': 'ID-30', 'omkar': 'ID-86', 'nitin maurya': 'ID-90', 'abdur rehman': 'ID-34',
      'sanket gaikwad': 'ID-89', 'santosh ghadge': 'ID-58' } },
];

/** Steps laid out every `gap` columns: planned in the first column, actual in the next. */
function fmsEvery_(firstCol, gap, names) {
  const c0 = fmsColNum_(firstCol);
  return names.map(function (n, k) { return [n, fmsColName_(c0 + k * gap), fmsColName_(c0 + k * gap + 1)]; });
}

function fmsColNum_(a) { return String(a).toUpperCase().split('').reduce(function (n, ch) { return n * 26 + ch.charCodeAt(0) - 64; }, 0); }
function fmsColName_(n) { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }

/** One source = one doer in one sheet. */
function fmsSrcKey_(src) { return src.sys + '|' + src.empId; }
/** does a saved FmsSteps row come from this source? (app sources own every row of their system) */
function fmsSrcOwns_(src, o) { return src.app ? String(o.Sys) === src.sys : String(o.Sys) + '|' + String(o.EmpID) === fmsSrcKey_(src); }
function fmsAllSources_() { return FMS_SOURCES.concat(FMS_APP_SOURCES); }

/** employee finder for app doers: alias, then email, then full / delegation / checklist name, then a first name only one active person has */
function fmsDoerFinder_(src) {
  const emps = getEmployees_(), lc = function (s) { return String(s || '').trim().toLowerCase(); };
  const by = {}, first = {}, mail = {};
  emps.forEach(function (e) {
    [e.Name, e.DelegationName, e.ChecklistName].forEach(function (n) {
      const k = lc(n); if (!k) return;
      if (by[k] && by[k] !== e && isActive_(by[k]) && isActive_(e)) by[k] = 'two';   // two active people with this name: not guessed (add an alias)
      else if (!by[k] || (by[k] !== 'two' && isActive_(e))) by[k] = e;
    });
    if (isActive_(e)) {
      const f = lc(e.Name).split(/\s+/)[0]; if (f) (first[f] = first[f] || []).push(e);
      if (isEmail_(e.Email)) (mail[lc(e.Email)] = mail[lc(e.Email)] || []).push(e);
    }
  });
  return function (name, email) {
    const n = lc(name);
    if (src.alias && src.alias[n]) return src.alias[n];
    if (email && mail[lc(email)] && mail[lc(email)].length === 1) return String(mail[lc(email)][0].EmpID);
    if (by[n] && by[n] !== 'two') return String(by[n].EmpID);
    if (first[n] && first[n].length === 1) return String(first[n][0].EmpID);
    return '';
  };
}

/** Scores an app works out itself: { 'scot|ID-77|2026-12-21' (week, its Monday) or 'scot|ID-77|2026-12' (month): −3 } */
function fmsOwnScores_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('FMS_OWN_SCORES') || '{}') || {}; } catch (e) { return {}; }
}

/** The app's own scores of this read (null = the app does not send them). Throws on an unusable list: nothing half-read is ever scored. */
function fmsReadOwnScores_(src) {
  const feed = src.ownScore && typeof fmsAppFeed_ === 'function' ? fmsAppFeed_(src.app) : null;
  if (!feed || feed.error) return null;
  if (!feed.scores) {
    if (Object.keys(fmsOwnScores_()).some(function (k) { return k.indexOf(src.sys + '|') === 0; })) throw new Error('the app stopped sending its own scores');
    return null;
  }
  const find = fmsDoerFinder_(src), out = {};
  const put = function (r, when, re) {
    const id = r && r.doer ? find(r.doer, r.doer_email) : '';
    if (!id) return;
    if (r.score === null || r.score === undefined || r.score === '') return;   // not scored in that period → our own rule
    const v = Number(r.score);
    if (!re.test(when) || !isFinite(v) || v > 0) throw new Error('score of ' + r.doer + ' not readable: "' + when + '" / "' + r.score + '"');
    if (when.length === 10 && isoWeekday_(when) !== 1) throw new Error('week ' + when + ' does not start on a Monday');
    out[src.sys + '|' + id + '|' + when] = Math.max(-100, v);
  };
  feed.scores.forEach(function (r) { put(r, String((r && r.week_start) || '').slice(0, 10), /^\d{4}-\d{2}-\d{2}$/); });
  (feed.monthly || []).forEach(function (r) { put(r, String((r && r.month) || '').slice(0, 7), /^\d{4}-\d{2}$/); });
  return out;
}

/** All steps of one web-app source, as FmsSteps objects. Throws if the app could not be read. */
function fmsReadApp_(src, now) {
  const feed = typeof fmsAppFeed_ === 'function' ? fmsAppFeed_(src.app) : null;
  if (!feed) throw new Error('app not linked yet (Settings → Emails → Connected FMS apps)');
  if (feed.error) throw new Error(feed.error);
  const find = fmsDoerFinder_(src), soon = now.getTime() + 3600000, out = [];
  const asD = function (v) { if (!v) return null; const d = new Date(v); return isNaN(d.getTime()) ? 'bad' : d; };
  (feed.rows || []).forEach(function (r, i) {
    if (!r || String(r.status || '').toLowerCase() === 'cancelled') return;
    if ((src.skipSteps || []).indexOf(String(r.step || '').trim().toLowerCase()) >= 0) return;
    const p = asD(r.planned_at), a = asD(r.actual_at);
    if (src.from && p instanceof Date && ymd_(p) < src.from) return;
    const machine = String(r.step || '').trim().split(/\s+/)[0].toLowerCase();
    const doers = src.machineDoers ? (src.machineDoers[machine] || []).slice()
      : String(r.doer || '').split(/\s*[,&\/]\s*/).filter(String).filter(function (n) { return (src.skip || []).indexOf(n.toLowerCase()) < 0; });
    if (r.doer && !doers.length && !src.machineDoers) return;   // e.g. CRMS "UNASSIGNED"
    (doers.length ? doers : ['']).forEach(function (name, k) {
      const empId = name ? find(name, doers.length === 1 && !src.machineDoers ? r.doer_email : '') : '';
      const notes = [];
      if (!name) notes.push(src.machineDoers ? 'machine "' + machine + '" has no operators set' : 'no doer in the app');
      else if (!empId) notes.push('doer "' + name + '" is not in Employees');
      if (p === 'bad' || !p) notes.push('planned date not readable: "' + String(r.planned_at || '').slice(0, 40) + '"');
      if (a === 'bad') notes.push('done date not readable: "' + String(r.actual_at).slice(0, 40) + '"');
      if (a instanceof Date && a.getTime() > soon) notes.push('done date is in the future');
      out.push({
        Key: src.sys + '|' + (r.id || ('row' + i)) + '|' + (k + 1), Sys: src.sys, EmpID: empId, Doer: name || '(none)', Ref: String(r.ref || r.id || ''),
        StepNo: k + 1, Step: String(r.step || '').slice(0, 200), SheetPlanned: p instanceof Date ? p : '', Planned: p instanceof Date ? p : '',
        Actual: a instanceof Date ? a : '', Note: notes.join('; '),
      });
    });
  });
  return out;
}

/* ------------------------------ dates ------------------------------ */

const FMS_IST_MS = 330 * 60000;

/** IST wall-clock → Date (no Utilities needed, same result in Apps Script and on the server). */
function fmsIst_(y, mo, d, h, mi, s) {
  const t = Date.UTC(y, mo - 1, d, h || 0, mi || 0, s || 0);
  const x = new Date(t);
  if (x.getUTCFullYear() !== y || x.getUTCMonth() !== mo - 1 || x.getUTCDate() !== d) return null;   // 31/02 etc.
  return new Date(t - FMS_IST_MS);
}

/**
 * Reads one cell as a date-time. Returns {d: Date} · {blank: true} · {bad: 'text'} and, when the day and month
 * had to be swapped to make sense, {swapped: true}.
 *  - real dates (Apps Script) as they are
 *  - numbers = sheet day numbers (the server reads date cells this way, so a sheet's locale never matters), also when stored as text
 *  - text dd/MM/yyyy [HH:mm[:ss]] (the format of the FMS step columns); a text that only makes sense as MM/dd is read that way and flagged
 */
function fmsDate_(v) {
  if (v === '' || v === null || v === undefined) return { blank: true };
  if (v instanceof Date) return isNaN(v.getTime()) ? { bad: String(v) } : { d: v };
  if (typeof v === 'number') {
    if (!(v > 20000 && v < 80000)) return { bad: String(v) };   // 1954 … 2119
    return { d: new Date(Math.round((v - 25569) * 86400000) - FMS_IST_MS) };
  }
  const s = String(v).trim();
  if (!s) return { blank: true };
  if (/^\d{5}(\.\d+)?$/.test(s)) return fmsDate_(Number(s));   // a day number pasted as text (the old sheets count it as a date)
  let m = /^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})(?:[ ,T]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?)?$/.exec(s);
  if (m) {
    let day = +m[1], mon = +m[2], swapped = false;
    if (mon > 12 && day <= 12) { const t = day; day = mon; mon = t; swapped = true; }
    let h = m[4] ? +m[4] : 0;
    if (m[7]) { const pm = /p/i.test(m[7]); if (h === 12) h = pm ? 12 : 0; else if (pm) h += 12; }
    const d = h < 24 && (!m[5] || +m[5] < 60) ? fmsIst_(+m[3], mon, day, h, m[5] ? +m[5] : 0, m[6] ? +m[6] : 0) : null;
    return d ? (swapped ? { d: d, swapped: true } : { d: d }) : { bad: s };
  }
  m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
  if (m) { const d = fmsIst_(+m[1], +m[2], +m[3], m[4] ? +m[4] : 0, m[5] ? +m[5] : 0, m[6] ? +m[6] : 0); return d ? { d: d } : { bad: s }; }
  return { bad: s };
}

/** Planned date of a step after the D-3A rule: Sunday / holiday → next working day, same time. */
function fmsShift_(d, hol) {
  const y = ymd_(d), n = nextWorkingDay_(y, hol);
  return n === y ? d : new Date(d.getTime() + (dayNum_(n) - dayNum_(y)) * 86400000);
}

/* ------------------------------ reading ------------------------------ */

/** All steps of one source, as FmsSteps objects. Throws if the sheet cannot be read. */
function fmsReadSource_(src, now, hol) {
  const book = SpreadsheetApp.openById(src.id);
  if (typeof book.withSerialDates === 'function') book.withSerialDates();   // server: read date cells as day numbers
  const sh = book.getSheetByName(src.tab);
  if (!sh) throw new Error('Tab "' + src.tab + '" not found.');
  const lr = sh.getLastRow();
  if (lr < src.firstRow) return [];
  const steps = src.steps.map(function (s) { return { name: s[0], p: fmsColNum_(s[1]) - 1, a: fmsColNum_(s[2]) - 1 }; });
  const created = src.createdCol ? fmsColNum_(src.createdCol) - 1 : -1;
  const width = Math.max.apply(null, steps.map(function (s) { return s.a + 1; }).concat([created + 1, 1]));
  const vals = sh.getRange(src.firstRow, 1, lr - src.firstRow + 1, width).getValues();
  const soon = now.getTime() + 3600000, seen = {}, out = [];
  vals.forEach(function (r, i) {
    const ref = String(r[0] == null ? '' : r[0]).trim();
    if (!ref) return;
    const rowNo = src.firstRow + i;
    const c = created >= 0 ? fmsDate_(r[created]) : {};
    const early = c.d ? c.d.getTime() - 86400000 : null;   // a day of slack for typing / time-zone slips
    steps.forEach(function (st, k) {
      const p = fmsDate_(r[st.p]), a = fmsDate_(r[st.a]);
      if (p.blank && a.blank) return;   // step not reached yet
      if (src.until && p.d && ymd_(p.d) >= src.until.date && src.until.steps.indexOf(st.name) >= 0) return;   // scored from the app that replaced it
      const notes = [];
      if (p.bad) notes.push('planned date not readable: "' + p.bad.slice(0, 40) + '"');
      if (a.bad) notes.push('done date not readable: "' + a.bad.slice(0, 40) + '"');
      if (p.swapped) notes.push('planned date read as month/day');
      if (a.swapped) notes.push('done date read as month/day');
      if (p.blank && a.d) notes.push('done but no planned date');
      if (a.d && a.d.getTime() > soon) notes.push('done date is in the future');
      if (early !== null && p.d && p.d.getTime() < early) notes.push('planned before the row was created');
      if (early !== null && a.d && a.d.getTime() < early) notes.push('done before the row was created');
      let key = src.sys + '|' + src.empId + '|' + ref + '|' + (k + 1);
      if (seen[key]) { notes.push('reference ' + ref + ' appears more than once (row ' + rowNo + ')'); key += '@' + rowNo; }
      seen[key] = true;
      out.push({
        Key: key, Sys: src.sys, EmpID: src.empId, Doer: src.doer, Ref: ref, StepNo: k + 1, Step: st.name,
        SheetPlanned: p.d || '', Planned: p.d ? (src.shift ? fmsShift_(p.d, hol) : p.d) : '', Actual: a.d || '', Note: notes.join('; '),
      });
    });
  });
  return out;
}

function fmsErrorText_(e) {
  const m = String((e && e.message) || e || '');
  if (/not connected|GOOGLE_SERVICE_ACCOUNT_FILE/i.test(m)) return 'Google Sheets is not connected on this server (no service account yet).';
  if (/not found|does not exist|Requested entity/i.test(m)) return 'Sheet not found (' + m.slice(0, 100) + ')';
  if (/permission|access|denied|authoriz|403/i.test(m)) return 'No permission to read this sheet — share it as Viewer with the app\'s Google account.';
  return m.slice(0, 250);
}

/** Short fingerprint of the rows, to rewrite FmsSteps (and mark the EM Score dirty) only when something changed. */
function fmsHash_(rows) {
  let h = 5381, n = 0;
  rows.forEach(function (o) {
    const str = [o.Key, o.Step, o.SheetPlanned instanceof Date ? o.SheetPlanned.getTime() : '', o.Planned instanceof Date ? o.Planned.getTime() : '',
      o.Actual instanceof Date ? o.Actual.getTime() : '', o.Note].join('|');
    for (let k = 0; k < str.length; k++) h = ((h * 33) ^ str.charCodeAt(k)) >>> 0;
    n += str.length;
  });
  return rows.length + ':' + h.toString(36) + ':' + n;
}

/**
 * Reads every FMS sheet and refreshes FmsSteps. Not more than every 9 minutes unless opts.force.
 * Returns the status of every source (also kept in the FMS_STATUS property for the EM page).
 */
function fmsRefresh_(opts) {
  opts = opts || {};
  const props = PropertiesService.getScriptProperties();
  if (!opts.force && Date.now() - Number(props.getProperty('FMS_READ_TS') || 0) < 9 * 60000) return fmsStatus_();
  props.setProperty('FMS_READ_TS', String(Date.now()));
  const now = new Date(), status = fmsStatus_().sources, fresh = {}, hol = holidaySet_();   // a holiday added in the app moves D2C steps at the next read
  const health = function () { return fmsAllSources_().map(function (src) { const x = status[fmsSrcKey_(src)] || {}; return (x.ok ? 1 : 0) + (x.error || ''); }).join('|'); };
  const before = health();
  fmsAllSources_().forEach(function (src) {
    if (src.app && !(typeof fmsAppFeed_ === 'function' && fmsAppFeed_(src.app))) return;   // app not read yet (server just started / not connected): keep its last rows
    const k = fmsSrcKey_(src), st = status[k] || {};
    st.name = src.name; st.doer = src.doer; st.empId = src.empId;
    try {
      const steps = src.app ? fmsReadApp_(src, now) : fmsReadSource_(src, now, hol);
      const own = src.ownScore ? fmsReadOwnScores_(src) : null;
      if (own) {
        const cur = fmsOwnScores_(), next = {};
        Object.keys(cur).forEach(function (x) { if (x.indexOf(src.sys + '|') !== 0) next[x] = cur[x]; });
        Object.keys(own).sort().forEach(function (x) { next[x] = own[x]; });
        if (JSON.stringify(next) !== JSON.stringify(cur)) { props.setProperty('FMS_OWN_SCORES', JSON.stringify(next)); props.setProperty('EM_DIRTY', '1'); }
        st.ownScores = Object.keys(own).length;
      }
      fresh[k] = steps;
      st.ok = true; st.error = ''; st.at = stamp_(now);
      st.steps = fresh[k].length;
      st.flagged = fresh[k].filter(function (o) { return o.Note; }).length;
    } catch (e) {
      st.ok = false; st.error = fmsErrorText_(e); st.triedAt = stamp_(now);   // st.at stays = time of the last good read
    }
    status[k] = st;
  });
  props.setProperty('FMS_STATUS', JSON.stringify(status));
  if (health() !== before) props.setProperty('EM_DIRTY', '1');   // a sheet stopped (or started) being readable: the EM tabs' note must change
  if (!Object.keys(fresh).length) return fmsStatus_();
  withLock_(function () {
    const old = readAll_(SHEET.FMS);
    const rows = [];
    fmsAllSources_().forEach(function (src) {
      const k = fmsSrcKey_(src);
      if (fresh[k]) Array.prototype.push.apply(rows, fresh[k]);
      else old.forEach(function (o) { if (fmsSrcOwns_(src, o)) { delete o._row; rows.push(o); } });   // keep the last good copy
    });
    const hash = fmsHash_(rows);
    if (hash === props.getProperty('FMS_HASH')) return;
    fmsWriteTab_(rows);
    props.setProperty('FMS_HASH', hash);
    props.setProperty('EM_DIRTY', '1');
  });
  return fmsStatus_();
}

/** Replaces the whole FmsSteps tab. */
function fmsWriteTab_(rows) {
  const s = sh_(SHEET.FMS), n = COLS.FmsSteps.length, lr = s.getLastRow();
  if (lr >= 2) s.getRange(2, 1, lr - 1, n).clearContent();
  if (!rows.length) return;
  const need = rows.length + 1 - s.getMaxRows();
  if (need > 0 && typeof s.insertRowsAfter === 'function') s.insertRowsAfter(s.getMaxRows(), need);
  s.getRange(2, 1, rows.length, n).setValues(rows.map(function (o) { return rowFromObj_(SHEET.FMS, o); }));
}

/** What the EM page shows about the FMS sheets: every source's last read, and the steps whose dates need a look. */
function fmsStatus_() {
  let sources = {};
  try { sources = JSON.parse(PropertiesService.getScriptProperties().getProperty('FMS_STATUS') || '{}') || {}; } catch (e) { sources = {}; }
  return { sources: sources };
}

function fmsProblems_() {
  return readAll_(SHEET.FMS).filter(function (o) { return o.Note; }).map(function (o) {
    return { sys: FMS_SYS_NAME[o.Sys] || o.Sys, doer: o.Doer, ref: o.Ref, step: o.Step, planned: stamp_(o.SheetPlanned), actual: stamp_(o.Actual), note: o.Note };
  });
}

/** Admin: FMS sheets status + problem list (EM page). refresh = read the sheets now. */
function api_fmsStatus(token, refresh) {
  requireAdmin_(token);
  const st = refresh ? fmsRefresh_({ force: true }) : fmsStatus_();
  st.problems = fmsProblems_();
  return st;
}
