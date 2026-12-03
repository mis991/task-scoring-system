/**
 * EM SCORE — Delegation + PC Checklist scoring (built into the system)
 * --------------------------------------------------------------------
 * Same columns and method as the original "EM Scoring Dashboard → Dashboard (weekly)" (checked: Last Week = the
 * original for all 49 people, all columns):
 *
 *   per person, per period, per system:
 *     Assigned   = planned inside the period (last week: Monday 00:00 … before SUNDAY 00:00, like the original;
 *                  this week / month: up to today — a task due today counts once it is done)
 *     Completed  = of those, done before the period cut (last week: before Sunday 00:00)
 *     On time    = done at / before the planned DATE AND TIME (checklist 23:30) / planned date (delegation)
 *     Work Completion     = ROUND(Completed / Assigned × 100 − 100, 2)        (N/A if nothing assigned)
 *     Work Done On Time   = ROUND(On time / Completed × 100 − 100, 2)         (N/A if nothing completed)
 *   Average (FMS) 80%        = (sum of WC + WOT of Checklist, D2C, Hiring, Firing) / 2
 *   Average (Delegation) 20% = (Delegation WC + WOT) / 2      (N/A on-time counts as 0)
 *   Final = ROUND(FMS × 80% + Delegation × 20%, 2); one missing → the other; location Delegation → Delegation only.
 *   "Number of Tasks Completed" = done ON TIME (as in the original); status ✓ / ! / ✗ / No Tasks.
 *   0 = best … −100 = worst.
 *
 * Office checklist + Delegation are calculated here. Factory / ALCO / D2C / Hiring / Firing run in other sheets:
 * their last-week numbers are READ from the original dashboard (never written; see EM_EXT_SRC).
 *
 * Delegation counts the tasks given in the Delegation app (Pending / Completed). Revised rows ("Week Shifted")
 * and deleted rows are not counted — the latest revision is. The one-time copies of checklist tasks made at
 * the first data load ("Initial data") are NOT counted, because the same work is already scored in PC Checklist
 * (setting SCORE_INITIAL_DEL = yes counts them). Tasks loaded from the OLD Delegation app ("Old system") count only when
 * planned on/after the import day (DEL_IMPORT_DAY) — the old app never recorded completion dates.
 *
 * People + IDs + Location come from the original "Master doer" list (copied once below, same order).
 * Anyone added later in the app is added at the end automatically.
 *
 * Manual corrections ("EmAdjust" tab): + / − task counts for one person, one system, on one date, always with a
 * reason and who / when. Every view whose period contains that date includes it; Undo marks it "Removed".
 *
 * Live copy: the same tabs are also written to the LIVE sheet in mis@zvsteels.com's Drive (EM_LIVE_SHEET_ID),
 * within 10 minutes of any change, every night, and at once after "Update sheet now" / an adjustment.
 */

/** The live EM Scoring sheet in mis@zvsteels.com's Drive (shared with pc.zvsteels@gmail.com as Editor). Settings can override. */
const EM_LIVE_DEFAULT_ID = '1DkdJAPeB4QEw6gQg5pF2L78otaD4KlO0-vizzTPTQks';   // "ZV EM Scoring — LIVE" (owner mis@zvsteels.com)

const EM_WEIGHT = { CL: 0.8, DEL: 0.2 };
const EM_TABS = { last: 'EM Score (Last Week)', week: 'EM Score (This Week)', month: 'EM Score (This Month)', detail: 'EM Score Detail', adjust: 'EM Corrections', about: 'How the score works' };

/** Original EM Scoring Dashboard → "Master doer" (EmpID, Name, Location, Checklist name, Delegation name). Copied once. */
const EM_MASTER = [
  ['ID-1', 'Zaid Nedariya', 'Office', 'Zaid', 'Zaid Nedariya'],
  ['ID-2', 'Hiten Doshi', 'Office', 'Hiten', 'Hiten Doshi'],
  ['ID-3', 'Sonali Kolte', 'Office', 'Sonali Kolte', ''],
  ['ID-4', 'Abdul R', 'Office', 'Abdul', 'Abdul R'],
  ['ID-5', 'Mangesh Margaj', 'Office', 'Mangesh', 'Mangesh Margaj'],
  ['ID-6', 'Pavitra Malgankar', 'Office', 'Pavitra', 'Pavitra Malgankar'],
  ['ID-7', 'Muffaddal Lakdawala', 'Office', 'Muffi', 'Muffaddal Lakdawala'],
  ['ID-8', 'Sachin Mishra', 'Office', 'Sachin', 'Sachin Mishra'],
  ['ID-9', 'Tasneem', 'Office', 'Tasneem', 'Tasneem Lakdawala'],
  ['ID-10', 'Riyaz Shaikh', 'Office', 'Shaikh', 'Riyaz Shaikh'],
  ['ID-11', 'Novena Nathan', 'Office', 'Novena', 'Novena Nathan'],
  ['ID-12', 'Mustan', 'Office', 'Mustan', ''],
  ['ID-13', 'Snehal', 'Office', 'Snehal', ''],
  ['ID-15', 'Sonali Salunke', 'Office', 'Sonali Salunke', ''],
  ['ID-16', 'Sanchit Dalvi', 'Office', 'Sanchit Dalvi', 'Sanchit Dalvi'],
  ['ID-17', 'Ritul', 'Office', 'Ritul', 'Ritul'],
  ['ID-18', 'Gauri', 'Office', 'Gauri', ''],
  ['ID-19', 'Raju', 'Office', 'Raju', 'Raju Magar'],
  ['ID-20', 'Avishkar', 'Office', 'Avishkar', 'Avishkar Saigaonkar'],
  ['ID-21', 'Dhiraj Gaud', 'Office', 'Dhiraj Gaud', 'Dhiraj Gaud'],
  ['ID-22', 'Jennifer', 'Office', 'Jennifer', ''],
  ['ID-23', 'Rashida', 'Office', 'Rashida', ''],
  ['ID-24', 'Samrin Shaikh', 'Office', 'Samrin Shaikh', ''],
  ['ID-25', 'Veena', 'D2C Fms', '', 'Veena'],
  ['ID-26', 'Tabassum', 'D2C Fms', '', 'Tabassum'],
  ['ID-27', 'Sarika', 'D2C Fms', '', 'Sarika'],
  ['ID-28', 'Sahadev Sharma', 'Factory', 'Sahadev Sharma', 'Sahadev Sharma'],
  ['ID-29', 'Maruti', 'Factory', 'Maruti', ''],
  ['ID-30', 'Sunil P', 'Factory', 'Sunil', ''],
  ['ID-31', 'Uttam Kumar', 'Factory', 'uttam', ''],
  ['ID-32', 'Naween Kumar', 'Factory', 'Naveen', ''],
  ['ID-33', 'Nitin Choudhary', 'Factory', 'Nitin Choudhary', 'Nitin Choudhary'],
  ['ID-34', 'Abdur Rehman', 'Factory', 'Abdur Rehman', 'Abdul Rehman'],
  ['ID-35', 'Vijay Patil', 'Alco - Factory', 'Vijay Patil', 'Vijay Patil'],
  ['ID-36', 'Pavitra', 'Alco - Office', 'Pavitra (Alco Office)', ''],
  ['ID-37', 'Tasneem Alco', 'Alco - Office', 'Tasneem (Alco Office)', ''],
  ['ID-38', 'Shaikh', 'Alco - Office', 'Riyaz Shaikh (Alco Office)', ''],
  ['ID-39', 'Snehal', 'Alco - Office', 'Snehal (Alco Office)', ''],
  ['ID-40', 'Rashida', 'Alco - Office', 'Rashida (Alco Office)', ''],
  ['ID-41', 'Saransh Gupta', 'AI Automation', '', 'Saransh Gupta'],
  ['ID-42', 'Mehtab Shah', 'AI Automation', '', 'Mehtab Shah'],
  ['ID-43', 'Sachin Vadak', 'Delegation', '', 'Sachin Vadak'],
  ['ID-44', 'Namdev Lokhande', 'Delegation', '', 'Namdev Lokhande'],
  ['ID-45', 'Zaid Nedariya (ZRL)', 'Delegation', '', 'Zaid Nedariya (ZRL)'],
  ['ID-46', 'ZRL', 'Delegation', '', 'ZRL'],
  ['ID-47', 'Vishal Ovhal', 'Delegation', '', 'Vishal Ovhal'],
  ['ID-48', 'Zaheer Lokhandwala', 'Delegation', '', 'Zaheer Lokhandwala'],
  ['ID-49', 'Saroj Choudhary', 'Delegation', '', 'Saroj Choudhary'],
  ['ID-50', 'Zameer Sir', 'Delegation', '', 'Zameer Sir'],
];
/** Names in the app that are written differently in Master doer (app checklist name → Master EmpID). */
const EM_ALIAS = { 'zrl sir': 'ID-46' };

const emKey_ = function (s) { return String(s || '').toLowerCase().replace(/\s+/g, ' ').trim(); };

/**
 * First data load: give every person the EmpID + Location of the original Master doer list.
 * Match order: alias → checklist name → delegation name → full name (each Master row used once).
 * People not in Master doer get the next free ID (ID-51, ID-52 …).
 */
function emAssignIds_(employees) {
  const used = {}, notes = [];
  const find = function (e) {
    const tries = [
      function (m) { return EM_ALIAS[emKey_(e.ChecklistName)] === m[0]; },
      function (m) { return m[3] && emKey_(m[3]) === emKey_(e.ChecklistName); },
      function (m) { return m[4] && emKey_(m[4]) === emKey_(e.DelegationName); },
      function (m) { return emKey_(m[1]) === emKey_(e.Name); },
    ];
    for (let t = 0; t < tries.length; t++) {
      for (let i = 0; i < EM_MASTER.length; i++) { const m = EM_MASTER[i]; if (!used[m[0]] && tries[t](m)) return m; }
    }
    return null;
  };
  let next = EM_MASTER.reduce(function (mx, m) { return Math.max(mx, Number(m[0].replace(/\D/g, ''))); }, 0);
  employees.forEach(function (e) {
    const m = find(e);
    if (m) { used[m[0]] = 1; e.EmpID = m[0]; e.Location = m[2]; }
    else { next++; e.EmpID = 'ID-' + next; notes.push('Not in Master doer: ' + e.Name + ' → ' + e.EmpID); }
  });
  return notes;
}

/* ------------------------------ periods ------------------------------ */

/**
 * {key, from, to, cut, title} — last week = previous Mon–Sun; this week / month = up to today.
 * `cut` = first day NOT counted (planned and done dates must be before it). Last week: like the original MIS
 * ("planned > Monday 00:00 and < Sunday 00:00", "done < Sunday 00:00") → Sunday itself is not counted.
 */
function emPeriod_(key, today) {
  today = today || todayYmd_();
  const monday = addDays_(today, 1 - isoWeekday_(today));
  if (key === 'last') { const f = addDays_(monday, -7); return { key: key, from: f, to: addDays_(f, 6), cut: addDays_(f, 6), title: 'Last Week' }; }
  if (key === 'month') return { key: key, from: today.slice(0, 8) + '01', to: today, cut: addDays_(today, 1), title: 'This Month' };
  return { key: 'week', from: monday, to: today, cut: addDays_(today, 1), title: 'This Week' };
}

/* ------------------------------ math ------------------------------ */

function emRound_(x) { return (x < 0 ? -1 : 1) * Math.round(Math.abs(x) * 100 + 1e-9) / 100; }
const emNum_ = function (v) { return typeof v === 'number' && isFinite(v); };

/**
 * {a, c, t} → Work Completion / Work Done On Time / system score, exactly like the original MIS:
 *   WC  = ROUND(c / a × 100 − 100, 2)          (N/A when nothing was planned)
 *   WOT = ROUND(t / c × 100 − 100, 2)          (N/A when nothing was done, i.e. WC = −100)
 *   score = (WC + WOT) / 2 from the ROUNDED values (N/A on-time counts as 0), shown with 2 decimals.
 */
function emStats_(n) {
  // manual corrections can never push the numbers outside 0 ≤ on time ≤ completed ≤ assigned
  const A = Math.max(0, n.a), C = Math.min(Math.max(0, n.c), A), Tm = Math.min(Math.max(0, n.t), C);
  const wc = A ? emRound_(C / A * 100 - 100) : 'N/A';
  const wot = C ? emRound_(Tm / C * 100 - 100) : 'N/A';
  const score = A ? emRound_((wc + (wot === 'N/A' ? 0 : wot)) / 2) : 'N/A';
  return { assigned: A, completed: C, onTime: Tm, wc: wc, wot: wot, score: score };
}

/** Original "Average (FMS) (80%)": (sum of every FMS Work Completion + On Time value) ÷ 2; none → N/A. */
function emFms_(loc, parts) {
  if (loc === 'Delegation' || loc === 'AI Automation') return 'N/A';
  const nums = parts.filter(emNum_);
  return nums.length ? nums.reduce(function (s, v) { return s + v; }, 0) / 2 : 'N/A';
}

/** Original "Final Score": FMS × 80% + Delegation × 20%; one missing → the other; location "Delegation" → Delegation only. */
function emFinal_(fms, del, loc) {
  if (loc === 'Delegation') return del;
  if (fms === 'N/A' && del === 'N/A') return 'N/A';
  if (fms === 'N/A') return del;
  if (del === 'N/A') return emRound_(fms);
  return emRound_(fms * EM_WEIGHT.CL + del * EM_WEIGHT.DEL);
}

/** Original status column: No Tasks · ✓ (all done on time) · ✗ (nothing on time) · ! (some). */
function emIcon_(I, J) {
  if (I === '' || I == null) return '';
  if (I === 0) return 'No Tasks';
  if (I === J) return '✓';
  if (J === 0) return '✗';
  return '!';
}

/* ------------------ other FMS (Factory / ALCO / D2C / Hiring / Firing) ------------------ */

/**
 * Those systems run in other sheets. Their LAST WEEK numbers are read (read-only, nothing is changed there) from
 * the original EM Scoring Dashboard → "Dashboard (weekly)". Each source is used only when its own week is the
 * same last week (a source that has not recalculated yet is left out and named on the EM page).
 */
const EM_SOURCE_DEFAULT_ID = '15uS88XWwfl-L68i_PJDVjkuYUP_nUIxYt1thaTfTgGM';   // original "EM Scoring Dashboard" (read only)
const EM_EXT_SRC = [
  { key: 'd2c', tab: 'D2C', cell: 'H1', name: 'D2C FMS' },
  { key: 'hiring', tab: 'HIRING & INDUCTION ', cell: 'H1', name: 'Hiring & Induction' },
  { key: 'firing', tab: ' Firing FMS', cell: 'H1', name: 'Firing FMS' },
  { key: 'factory', tab: 'Factory Checklist', cell: 'B1', name: 'Factory Checklist' },
  { key: 'alcoOffice', tab: 'ALCO-OFFICE', cell: 'E1', name: 'ALCO Office checklist' },
  { key: 'alcoFactory', tab: 'ALCO-FACTORY', cell: 'E1', name: 'ALCO Factory checklist' },
];
/** Location → where that person's checklist numbers come from (Office = this app). */
const EM_LOC_SRC = { 'D2C Fms': 'd2c', 'Factory': 'factory', 'Alco - Office': 'alcoOffice', 'Alco - Factory': 'alcoFactory' };

function emSourceId_() {
  const v = PropertiesService.getScriptProperties().getProperty('EM_SOURCE_ID');
  return v === null ? EM_SOURCE_DEFAULT_ID : String(v).trim();
}

/** Monday of the week a source sheet is showing ("2026-11-23" text, or a date inside that week). */
function emWeekOf_(v) {
  let y = '';
  if (v instanceof Date && !isNaN(v)) y = ymd_(v);
  else { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || '').trim()); const d = /^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})/.exec(String(v || '').trim()); y = m ? m[0] : d ? d[3] + '-' + pad2_(+d[2]) + '-' + pad2_(+d[1]) : ''; }
  return y ? addDays_(y, 1 - isoWeekday_(y)) : '';
}

function emExtFetch_(today) {
  const P = emPeriod_('last', today);
  const book = SpreadsheetApp.openById(emSourceId_());
  const ok = {}, stale = [];
  EM_EXT_SRC.forEach(function (s) {
    let w = '';
    try { const sh = book.getSheetByName(s.tab); w = sh ? emWeekOf_(sh.getRange(s.cell).getValue()) : ''; } catch (e) { w = ''; }
    ok[s.key] = w === P.from;
    if (!ok[s.key]) stale.push(s.name + (w ? ' still shows the week of ' + fmtShortY_(w) : ' could not be read'));
  });
  const sh = book.getSheetByName('Dashboard (weekly)');
  if (!sh) throw new Error('Tab "Dashboard (weekly)" not found in the original EM Scoring Dashboard.');
  const n = sh.getLastRow() - 5;
  const vals = n > 0 ? sh.getRange(6, 1, n, 19).getValues() : [];
  const v = function (x) { if (x === '' || x == null) return ''; if (typeof x === 'number') return emRound_(x); const s = String(x).trim(); return s !== '' && isFinite(Number(s)) ? emRound_(Number(s)) : s; };
  const rows = {};
  vals.forEach(function (r) {
    const id = String(r[0]).trim();
    if (!/^ID-\d+$/.test(id)) return;
    const loc = String(r[2]).trim(), src = EM_LOC_SRC[loc], row = { l: loc };
    if (src && ok[src]) { row.I = v(r[8]); row.J = v(r[9]); row.L = v(r[11]); row.M = v(r[12]); }
    if (ok.d2c) { row.N = v(r[13]); row.O = v(r[14]); }
    if (ok.hiring) { row.P = v(r[15]); row.Q = v(r[16]); }
    if (ok.firing) { row.R = v(r[17]); row.S = v(r[18]); }
    rows[id] = row;
  });
  return { from: P.from, rows: rows, stale: stale, at: stamp_(new Date()) };
}

function emSourceErrorText_(e) {
  const m = String((e && e.message) || e || '');
  if (/not found|does not exist|Requested entity/i.test(m)) return 'Original EM Scoring Dashboard not found (' + m.slice(0, 100) + ')';
  if (/permission|access|denied|authoriz/i.test(m)) return 'pc.zvsteels@gmail.com cannot read the original EM Scoring Dashboard — share it with pc.zvsteels@gmail.com as Viewer (Factory / ALCO / D2C / Hiring / Firing scores need it).';
  return m.slice(0, 250);
}

/**
 * Last week's numbers of the other systems: stored copy, refreshed at most every 10 minutes (every hour once all
 * sources are on the right week). force = read now. Never throws: if the dashboard can't be read, the last good copy
 * of the same week is used, else nothing (those columns show N/A and the EM page says why).
 */
function emExt_(opts) {
  opts = opts || {};
  const props = PropertiesService.getScriptProperties();
  const today = opts.today || todayYmd_(), P = emPeriod_('last', today);
  let snap = null;
  try { snap = JSON.parse(props.getProperty('EM_EXT') || 'null'); } catch (e) { snap = null; }
  const same = snap && snap.from === P.from;
  if (!emSourceId_()) return null;
  const age = same ? Date.now() - (snap.ts || 0) : Infinity;
  if (!opts.force && (opts.noFetch || age < (snap && snap.stale && snap.stale.length ? 10 : 60) * 60000)) return same ? snap : null;
  try {
    const s = emExtFetch_(today);
    s.ts = Date.now();
    props.setProperty('EM_EXT', JSON.stringify(s));
    props.setProperty('EM_EXT_ERR', '');
    return s;
  } catch (e) {
    props.setProperty('EM_EXT_ERR', emSourceErrorText_(e));
    return same ? snap : null;
  }
}

function emExtInfo_(ext) {
  return { on: !!emSourceId_(), at: ext ? ext.at : '', stale: ext ? ext.stale || [] : [], error: getSetting_('EM_EXT_ERR', '') };
}

/* ------------------------------ the score ------------------------------ */

/** Everything the score needs, read ONCE (the sheet write computes 3 periods from the same read). */
function emData_(opts) {
  opts = opts || {};
  return { cl: readAll_(SHEET.CL), del: readAll_(SHEET.DEL), adj: emAdjustments_(), emps: getEmployees_(), ext: emExt_({ force: opts.forceExt, noFetch: opts.noFetchExt }) };
}

/**
 * Scores of every person for one period, in the layout of the original "Dashboard (weekly)".
 * Per system (PC Checklist in this app, Delegation in this app):
 *   Assigned  = planned inside the period (and not later than today) · a task due today counts once it is done
 *   Completed = of those, done before the period's cut day
 *   On time   = of those, done at or before the PLANNED DATE AND TIME (checklist; e.g. 23:30) / planned date (delegation)
 * Row columns like the original: Average (FMS) 80% · Average (Delegation) 20% · Final · Number of Tasks Assigned ·
 * Number of Tasks Completed (= done ON TIME, as in the original) · status · Checklist / D2C / Hiring / Firing / Delegation.
 */
function emCompute_(key, opts) {
  opts = opts || {};
  const today = opts.today || todayYmd_();
  const P = emPeriod_(key, today);
  const data = opts.data || emData_();
  const ext = key === 'last' && data.ext && data.ext.from === P.from ? data.ext : null;
  const countInitial = getSetting_('SCORE_INITIAL_DEL', 'no') === 'yes';
  const delFrom = opts.delFrom != null ? opts.delFrom : (PropertiesService.getScriptProperties().getProperty('DEL_IMPORT_DAY') || '');
  const tally = {};   // empId → {cl:{a,c,t}, del:{a,c,t}, items:[]}
  const T = function (id) { return tally[id] = tally[id] || { cl: { a: 0, c: 0, t: 0 }, del: { a: 0, c: 0, t: 0 }, items: [] }; };
  const take = function (sys, empId, due, plannedAt, doneAt, task, ref) {
    if (!due || due < P.from || due >= P.cut) return;
    const doneYmd = doneAt ? ymd_(doneAt) : '';
    const isDone = !!doneYmd && doneYmd < P.cut;
    if (due >= today && !isDone) return;           // due today / later and not done yet → not counted yet
    const x = T(String(empId));
    const n = x[sys]; n.a++;
    let st = 'Not done';
    if (isDone) {
      n.c++;
      const onTime = plannedAt ? doneAt.getTime() <= plannedAt.getTime() : doneYmd <= due;
      if (onTime) { n.t++; st = 'On time'; }
      else st = doneYmd === due ? 'Late (after ' + Utilities.formatDate(plannedAt, APP.TZ, 'HH:mm') + ')' : 'Late (' + (dayNum_(doneYmd) - dayNum_(due)) + 'd)';
    }
    if (opts.items) x.items.push({ sys: sys, ref: String(ref), task: task, due: due, done: doneYmd, status: st });
  };
  const asDate = function (v) { return v instanceof Date && !isNaN(v) ? v : null; };
  data.cl.forEach(function (c) {
    if (['Pending', 'Completed', 'Not Done'].indexOf(String(c.Status)) < 0) return;
    const due = String(c.DueDay || ymd_(c.Planned));
    const planned = asDate(c.Planned) || (due ? parseYmd_(due, APP.CHECKLIST_DUE_TIME) : null);
    take('cl', c.EmpID, due, planned, c.Status === 'Completed' ? asDate(c.Actual) : null, c.Task, c['Task ID']);
  });
  data.del.forEach(function (t) {
    if (t.Status !== 'Pending' && t.Status !== 'Completed') return;
    if (!countInitial && t.CreatedBy === 'Initial data') return;
    if (t.CreatedBy === 'Old system' && (!delFrom || ymd_(t.PlannedDate) < delFrom)) return;   // old Delegation app: no completion dates before the import
    if (t.Status === 'Completed' && !(t.CompletedAt instanceof Date)) return;
    take('del', t.EmpID, ymd_(t.PlannedDate), null, t.Status === 'Completed' ? asDate(t.CompletedAt) : null, t.Task, t.TaskID);
  });

  // manual corrections (EmAdjust) dated inside this period
  const adjBy = {};
  data.adj.forEach(function (a) {
    if (a.date < P.from || a.date > P.to) return;
    (adjBy[a.empId] = adjBy[a.empId] || []).push(a);
  });

  const emps = data.emps, byId = {};
  emps.forEach(function (e) { byId[String(e.EmpID)] = e; });
  const rows = [], seen = {};
  const make = function (id, name, loc, inMaster) {
    const x0 = tally[id] || T(id);
    const adj = adjBy[id] || [];
    const e = ext && ext.rows[id];
    const fromOrig = !!(e && EM_LOC_SRC[loc] && e.I !== undefined);       // checklist numbers of this person come from the original
    // Factory / Alco people: while the original dashboard has their week, its numbers ARE their checklist (the same tasks are also
    // in this app since the 4-sheet import) -> count them once, from the original
    const x = fromOrig ? { cl: { a: 0, c: 0, t: 0 }, del: x0.del, items: x0.items.filter(function (i) { return i.sys !== 'cl'; }) } : x0;
    const noFms = loc === 'Delegation' || loc === 'AI Automation';
    // raw counts (before corrections): this app's tasks + (other locations) the original's counts
    const raw = { cl: { a: x.cl.a, c: x.cl.c, t: x.cl.t }, del: { a: x.del.a, c: x.del.c, t: x.del.t } };
    if (fromOrig && emNum_(e.I)) {
      const oa = e.I, ot = emNum_(e.J) ? e.J : 0;
      const oc = emNum_(e.L) ? Math.round((e.L + 100) * oa / 100) : (oa ? 0 : 0);
      raw.cl.a += oa; raw.cl.c += Math.max(oc, ot); raw.cl.t += ot;
    }
    const n = { cl: { a: raw.cl.a, c: raw.cl.c, t: raw.cl.t }, del: { a: raw.del.a, c: raw.del.c, t: raw.del.t } };
    adj.forEach(function (a) { const s = n[a.sys]; s.a += a.dA; s.c += a.dC; s.t += a.dT; });
    const cl = emStats_(n.cl), del = emStats_(n.del);
    const clAdj = adj.some(function (a) { return a.sys === 'cl'; });
    // original columns I / J / Checklist WC / WOT
    let I, J, L, M;
    if (fromOrig && !clAdj && !x.cl.a) { I = e.I; J = e.J; L = e.L; M = e.M; cl.src = 'original'; }
    else if (noFms) { I = ''; J = ''; L = ''; M = ''; }   // like the original: no checklist columns for Delegation / AI Automation
    else if (EM_LOC_SRC[loc] && !fromOrig && !n.cl.a) { I = ''; J = ''; L = key === 'last' ? 'N/A' : ''; M = L; cl.src = 'original'; }
    else { I = cl.assigned; J = cl.onTime; L = cl.wc; M = cl.wc === 'N/A' ? 'N/A' : cl.wot; cl.src = fromOrig ? 'both' : 'app'; }
    const o = function (k) { return e && e[k] !== undefined ? e[k] : 'N/A'; };
    const other = { d2c: { wc: o('N'), wot: o('O') }, hiring: { wc: o('P'), wot: o('Q') }, firing: { wc: o('R'), wot: o('S') } };
    const fms = emFms_(loc, [L, M, other.d2c.wc, other.d2c.wot, other.hiring.wc, other.hiring.wot, other.firing.wc, other.firing.wot]);
    const delAvg = del.score;
    return {
      empId: id, name: name, location: loc || '', inMaster: inMaster, hasPerson: !!byId[id],
      fms: emNum_(fms) ? emRound_(fms) : fms, delAvg: delAvg, final: emFinal_(fms, delAvg, loc),
      assigned: I, completed: J, icon: emIcon_(I, J), wc: L, wot: M,
      cl: cl, del: del, other: other, raw: n, adj: adj,   // raw = counts incl. corrections, before clamping (api_emAdjust adds its delta to this)
      items: opts.items ? x.items.sort(function (a, b) { return a.due < b.due ? -1 : a.due > b.due ? 1 : 0; }) : undefined,
    };
  };
  EM_MASTER.forEach(function (m) { seen[m[0]] = 1; rows.push(make(m[0], m[1], (byId[m[0]] && byId[m[0]].Location) || m[2], true)); });
  emps.forEach(function (e) {
    const id = String(e.EmpID);
    if (seen[id] || !isActive_(e)) return;
    seen[id] = 1;
    rows.push(make(id, e.Name, e.Location || 'Office', false));
  });
  // summary row like the original: Master doer people only
  const ms = rows.filter(function (r) { return r.inMaster; });
  const tot = function (f) { return ms.reduce(function (s, r) { return s + (emNum_(r[f]) ? r[f] : 0); }, 0); };
  const summary = {
    office: ms.filter(function (r) { return r.location === 'Office'; }).length, factory: ms.filter(function (r) { return r.location === 'Factory'; }).length,
    assigned: tot('assigned'), completed: tot('completed'),
  };
  return { period: P, today: today, weights: EM_WEIGHT, rows: rows, summary: summary, ext: key === 'last' ? emExtInfo_(ext) : null, generatedAt: stamp_(new Date()) };
}

/* ------------------------------ app API ------------------------------ */

/** Active manual corrections. */
function emAdjustments_() {
  let rows = [];
  try { rows = readAll_(SHEET.ADJ); } catch (e) { return []; }
  return rows.filter(function (a) { return String(a.Status) !== 'Removed'; }).map(function (a) {
    return {
      id: String(a.AdjID), empId: String(a.EmpID), name: a.Name, sys: a.Sys === 'del' ? 'del' : 'cl',
      date: a.Date instanceof Date ? ymd_(a.Date) : String(a.Date).slice(0, 10),
      dA: Number(a.dAssigned) || 0, dC: Number(a.dCompleted) || 0, dT: Number(a.dOnTime) || 0,
      reason: String(a.Reason || ''), at: stamp_(a.CreatedAt), by: String(a.CreatedBy || ''),
    };
  });
}

/**
 * Edit one EM row: set the NEW totals of one system (Assigned / Completed / On time) for this person in this period.
 * The difference is saved as a correction (with reason) dated f.date (default: first day of the period).
 * f = { key, empId, sys:'cl'|'del', assigned, completed, onTime, date?, reason }
 */
function api_emAdjust(token, f) {
  requireAdmin_(token);
  const key = ['last', 'week', 'month'].indexOf(f.key) >= 0 ? f.key : 'last';
  const sys = f.sys === 'del' ? 'del' : f.sys === 'cl' ? 'cl' : null;
  if (!sys) throw new Error('Choose PC Checklist or Delegation.');
  const reason = String(f.reason || '').trim();
  if (reason.length < 3) throw new Error('Please write a reason for the change.');
  const num = function (v, label) {
    const n = Number(v);
    if (v === '' || v === null || v === undefined || !isFinite(n) || n < 0 || n !== Math.floor(n) || n > 5000) throw new Error(label + ' must be a whole number from 0 to 5000.');
    return n;
  };
  const A = num(f.assigned, 'Assigned'), C = num(f.completed, 'Completed'), Tm = num(f.onTime, 'On time');
  if (C > A) throw new Error('Completed cannot be more than Assigned.');
  if (Tm > C) throw new Error('On time cannot be more than Completed.');
  withLock_(function () {
    const r = emCompute_(key, {});
    const P = r.period;
    const date = String(f.date || P.from);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < P.from || date > P.to) throw new Error('The date must be inside ' + P.title + ' (' + fmtShortY_(P.from) + ' – ' + fmtShortY_(P.to) + ').');
    const row = r.rows.filter(function (x) { return x.empId === String(f.empId); })[0];
    if (!row) throw new Error('Employee not found in the EM Score.');
    if (sys === 'cl' && (row.location === 'D2C Fms' || row.location === 'Delegation' || row.location === 'AI Automation')) throw new Error(row.location === 'D2C Fms' ? 'The D2C numbers come from the D2C FMS sheet — correct them there (or correct Delegation here).' : 'This person has no checklist score (location ' + row.location + ') — only Delegation can be corrected.');
    const cur = row[sys], raw = row.raw[sys];   // delta from the RAW counts, so the saved totals are exactly what was typed
    const d = { a: A - raw.a, c: C - raw.c, t: Tm - raw.t };
    if (A === cur.assigned && C === cur.completed && Tm === cur.onTime) throw new Error('Nothing changed.');
    appendRows_(SHEET.ADJ, [{
      AdjID: 'A' + randomId_(6), EmpID: row.empId, Name: row.name, Sys: sys, Date: date, dAssigned: d.a, dCompleted: d.c, dOnTime: d.t,
      Reason: reason.slice(0, 300), CreatedAt: new Date(), CreatedBy: 'App', Status: 'Active',
    }]);
    log_('App', 'EM_ADJUST', row.empId, row.name + ' · ' + (sys === 'cl' ? 'PC Checklist' : 'Delegation') + ' · ' + P.title + ' · ' +
      cur.assigned + '/' + cur.completed + '/' + cur.onTime + ' → ' + A + '/' + C + '/' + Tm + ' · ' + reason);
  });
  return emAfterChange_(key);
}

function api_emRemoveAdjust(token, adjId, key) {
  requireAdmin_(token);
  withLock_(function () {
    const row = findRow_(SHEET.ADJ, adjId);
    if (!row) throw new Error('Correction not found.');
    const a = getObj_(SHEET.ADJ, row);
    if (String(a.Status) === 'Removed') throw new Error('Already undone.');
    updateObj_(SHEET.ADJ, row, { Status: 'Removed' });
    log_('App', 'EM_ADJUST_UNDO', adjId, a.Name + ' · ' + a.Reason);
  });
  return emAfterChange_(key);
}

/** After a correction: rewrite the tabs + live sheet now (a failure there never loses the correction), return fresh numbers. */
function emAfterChange_(key) {
  let sync = null;
  try { sync = writeEmSheets_(); } catch (e) { sync = { error: e.message }; }
  const r = emCompute_(key || 'last', { items: true });
  r.sheetUrl = SpreadsheetApp.getActive().getUrl();
  r.updatedAt = getSetting_('EM_UPDATED_AT', '');
  r.live = emLiveInfo_();
  r.sync = sync;
  return r;
}

/** Live sheet ID: the default until someone saves the setting; saving it empty switches the live sync off. */
function emLiveId_() {
  const v = PropertiesService.getScriptProperties().getProperty('EM_LIVE_SHEET_ID');
  return v === null ? EM_LIVE_DEFAULT_ID : String(v).trim();
}
function emLiveInfo_() {
  const id = emLiveId_();
  return { id: id, url: id ? 'https://docs.google.com/spreadsheets/d/' + id + '/edit' : '', error: getSetting_('EM_LIVE_ERROR', ''), at: getSetting_('EM_LIVE_AT', '') };
}

function api_emScore(token, key) {
  requireAdmin_(token);
  const r = emCompute_(key || 'last', { items: true });
  r.sheetUrl = SpreadsheetApp.getActive().getUrl();
  r.updatedAt = getSetting_('EM_UPDATED_AT', '');
  r.live = emLiveInfo_();
  return r;
}

/** "Update sheet now": also reads Factory / ALCO / D2C / Hiring / Firing from the original dashboard right now. */
function api_emWriteSheets(token) {
  requireAdmin_(token);
  return writeEmSheets_({ forceExt: true });
}

/* ------------------------------ sheet tabs ------------------------------ */

/** The 10 columns of the EM sheet (design as before; numbers follow the original dashboard's method). */
const EM_HEAD = ['EmpID', 'Name', 'Location', 'Final Score', 'Number of Tasks Assigned', 'Number of Tasks Completed', 'Work Completion', 'Work Done On Time', 'Delegation', 'PC Checklist'];

/** Never write into the original EM Scoring Dashboard (it is read only). */
function emIsOriginal_(id) { return !!id && (id === EM_SOURCE_DEFAULT_ID || id === emSourceId_()); }

/**
 * Writes the 3 EM Score tabs + detail + corrections into this database AND into the live sheet in mis@ Drive.
 * Runs every night, within 10 minutes of any change (EM_DIRTY), and from the app. opts.forceExt = read the
 * other systems from the original dashboard now ("Update sheet now").
 */
function writeEmSheets_(opts) {
  const ss = SpreadsheetApp.getActive();
  const props = PropertiesService.getScriptProperties();
  // one writer at a time (nightly job, 10-min job and the app's "Update sheet now" can meet): its own lock, so
  // normal work (mark done, add task …) is never blocked by a sheet write. Busy → the next 10-min run does it.
  const lock = (LockService.getDocumentLock && LockService.getDocumentLock()) || LockService.getScriptLock();
  if (!lock.tryLock(20000)) { props.setProperty('EM_DIRTY', '1'); return { busy: true, updatedAt: getSetting_('EM_UPDATED_AT', ''), sheetUrl: ss.getUrl(), live: emLiveInfo_() }; }
  try { return emWriteAllLocked_(ss, props, opts || {}); } finally { lock.releaseLock(); }
}

function emWriteAllLocked_(ss, props, opts) {
  props.setProperty('EM_DIRTY', '0');   // reset FIRST: a change made while writing marks it dirty again → next run picks it up
  const today = todayYmd_();
  const data = emData_({ forceExt: opts.forceExt });
  const results = {};
  ['last', 'week', 'month'].forEach(function (k) { results[k] = emCompute_(k, { today: today, data: data }); });
  props.setProperty('EM_EXT_USED', emExtHash_(data.ext));
  const adj = data.adj;
  const writeAll = function (book, live) {
    ['last', 'week', 'month'].forEach(function (k) { emWriteMain_(book, EM_TABS[k], results[k], live); });
    emWriteDetail_(book, results);
    emWriteAdjust_(book, adj);
    if (live) emWriteAbout_(book);
  };
  writeAll(ss, false);
  const at = stamp_(new Date());
  props.setProperty('EM_UPDATED_AT', at);
  const liveId = emLiveId_();
  let liveErr = '';
  if (liveId && liveId === ss.getId()) liveErr = 'The live sheet ID is this database itself — put the ID of the separate EM sheet in Settings.';
  else if (emIsOriginal_(liveId)) liveErr = 'The live sheet ID is the ORIGINAL EM Scoring Dashboard — it is only read, never written. Put the ID of the separate live sheet in Settings.';
  else if (liveId) {
    try {
      const book = SpreadsheetApp.openById(liveId);
      writeAll(book, true);
      const s1 = book.getSheetByName('Sheet1');
      if (s1 && s1.getLastRow() === 0 && book.getSheets().length > 1) book.deleteSheet(s1);
      props.setProperty('EM_LIVE_AT', at);
    } catch (e) { liveErr = emLiveErrorText_(e); }
  }
  if (liveId) props.setProperty('EM_LIVE_ERROR', liveErr);
  log_('System', 'EM_SCORE', '', 'EM Score tabs updated' + (liveId ? (liveErr ? ' · LIVE sheet failed: ' + liveErr : ' · live sheet updated') : ''));
  return { updatedAt: at, people: results.last.rows.length, sheetUrl: ss.getUrl(), live: emLiveInfo_(), ext: results.last.ext };
}

/** Plain-language reason when the live sheet cannot be written (shown in the app). */
function emLiveErrorText_(e) {
  const m = String((e && e.message) || e || '');
  if (/not found|does not exist|Requested entity was not found/i.test(m)) return 'Live sheet not found — it was deleted or the ID in Settings is wrong. (' + m.slice(0, 120) + ')';
  if (/permission|access|denied|authoriz/i.test(m)) return 'No permission to edit the live sheet — share it with pc.zvsteels@gmail.com as Editor. (' + m.slice(0, 120) + ')';
  if (/protected/i.test(m)) return 'A tab of the live sheet is protected — remove the protection (Data → Protect sheets) so the app can update it. (' + m.slice(0, 100) + ')';
  return m.slice(0, 300);
}

/**
 * Every 10 minutes: rewrite only if something changed since the last write — a task change in the app (EM_DIRTY)
 * or new numbers of the other systems in the original dashboard (read at most every 10–60 minutes).
 */
function emSyncIfDirty_() {
  const props = PropertiesService.getScriptProperties();
  let ext = null;
  try { ext = emExt_({}); } catch (e) { ext = null; }
  const extChanged = emExtHash_(ext) !== String(props.getProperty('EM_EXT_USED') || '');
  if (getSetting_('EM_DIRTY', '1') !== '1' && !extChanged) return false;
  writeEmSheets_();
  return true;
}

/** Short fingerprint of the other systems' numbers (week + values + which sources are not updated yet). */
function emExtHash_(ext) {
  if (!ext) return '';
  const str = JSON.stringify([ext.from, ext.rows, ext.stale]);
  let h = 5381;
  for (let k = 0; k < str.length; k++) h = ((h * 33) ^ str.charCodeAt(k)) >>> 0;
  return ext.from + ':' + h.toString(36) + ':' + str.length;
}

function emSheet_(ss, name) {
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  sh.clear();
  return sh;
}

/** fmt calls never break the data write (formatting is cosmetic). */
function emFmt_(fn) { try { fn(); } catch (e) { /* ignore formatting problems */ } }

function emCell_(v) { return v === 'N/A' || v === '' || v == null ? (v == null ? '' : v) : isFinite(Number(v)) ? Number(v) : String(v); }

/** One row of the main tab, in EM_HEAD order. D2C people: Work Completion / On Time = their D2C FMS numbers. */
function emRowValues_(x) {
  const noCl = x.wc === '' || x.wc == null;
  return [x.empId, x.name, x.location, emCell_(x.final), emCell_(x.assigned), emCell_(x.completed),
    emCell_(noCl ? x.other.d2c.wc : x.wc), emCell_(noCl ? x.other.d2c.wot : x.wot), emCell_(x.delAvg), emCell_(x.fms)];
}

function emWriteMain_(ss, name, r, live) {
  const sh = emSheet_(ss, name);
  const P = r.period, W = EM_HEAD.length;
  const title = 'EM Score — ' + P.title + ' (' + fmtShortY_(P.from) + ' – ' + fmtShortY_(P.to) + ')' + (live ? '  ·  LIVE from ZV Task Hub' : '');
  const src = r.ext ? (r.ext.error && !r.ext.at ? '  ·  Factory / ALCO / D2C / Hiring / Firing NOT available: ' + r.ext.error : (r.ext.stale && r.ext.stale.length ? '  ·  not yet updated in the original: ' + r.ext.stale.join(', ') : ''))
    : '  ·  Factory / ALCO / D2C / Hiring / Firing: only in Last Week';
  const note = 'Final Score = PC Checklist × 80% + Delegation × 20%  ·  0 = best, −100 = worst  ·  Tasks Completed = done on time  ·  late work (after the planned date / time) is not "on time"  ·  purple EmpID = manually corrected (see "EM Corrections")  ·  updated ' + r.generatedAt + src +
    (live ? '  ·  do not type here — this sheet is rewritten automatically; make changes in the app' : '');
  sh.getRange(1, 1, 2, 1).setValues([[title], [note]]);
  sh.getRange(4, 1, 1, W).setValues([EM_HEAD]);
  const values = [], kinds = [];
  let lastLoc = null;
  r.rows.forEach(function (x) {
    if (lastLoc !== null && x.location !== lastLoc) { values.push(EM_HEAD.map(function () { return ''; })); kinds.push('gap'); }
    lastLoc = x.location;
    values.push(emRowValues_(x));
    kinds.push(x.adj && x.adj.length ? 'adj' : 'row');
  });
  if (values.length) sh.getRange(5, 1, values.length, W).setValues(values);

  emFmt_(function () {
    sh.getRange(1, 1).setFontWeight('bold').setFontSize(14);
    sh.getRange(2, 1).setFontColor('#616161');
    sh.getRange(4, 1, 1, W).setFontWeight('bold').setBackground('#1E293B').setFontColor('#FFFFFF').setWrap(true).setHorizontalAlignment('center');
    sh.setFrozenRows(4);
    if (!values.length) return;
    const body = sh.getRange(5, 1, values.length, W);
    body.setHorizontalAlignment('center');
    sh.getRange(5, 2, values.length, 1).setHorizontalAlignment('left');
    sh.getRange(5, 4, values.length, 7).setNumberFormat('0.00');
    sh.getRange(5, 5, values.length, 2).setNumberFormat('0');
    const bg = [], fc = [];
    values.forEach(function (v, i) {
      if (kinds[i] === 'gap') { bg.push(EM_HEAD.map(function () { return '#DDE7F0'; })); fc.push(EM_HEAD.map(function () { return '#000000'; })); return; }
      const f = v[3];
      const band = typeof f !== 'number' ? '#F5F5F5' : f >= 0 ? '#E8F5E9' : f > -20 ? '#FFF8E1' : '#FFEBEE';
      bg.push(v.map(function (_, j) { return j === 3 ? band : j === 0 && kinds[i] === 'adj' ? '#E1BEE7' : '#FFFFFF'; }));
      fc.push(v.map(function (c, j) { return j >= 3 && typeof c === 'number' && c < 0 && j !== 4 && j !== 5 ? '#C62828' : j === 3 && c === 0 ? '#2E7D32' : '#212121'; }));
    });
    body.setBackgrounds(bg);
    body.setFontColors(fc);
    sh.getRange(5, 4, values.length, 1).setFontWeight('bold');
    [90, 190, 120, 95, 105, 105, 105, 105, 95, 105].forEach(function (w, i) { sh.setColumnWidth(i + 1, w); });
  });
}

function emWriteDetail_(ss, results) {
  const sh = emSheet_(ss, EM_TABS.detail);
  const head = ['Period', 'From', 'To', 'EmpID', 'Name', 'Location', 'Checklist from',
    'Checklist Assigned', 'Checklist Completed', 'Checklist On Time', 'Checklist Work Completion', 'Checklist Done On Time',
    'D2C Work Completion', 'D2C Done On Time', 'Hiring Work Completion', 'Hiring Done On Time', 'Firing Work Completion', 'Firing Done On Time', 'Average (FMS) 80%',
    'Delegation Assigned', 'Delegation Completed', 'Delegation On Time', 'Delegation Work Completion', 'Delegation Done On Time', 'Average (Delegation) 20%',
    'Final Score', 'Manual corrections'];
  sh.getRange(1, 1, 1, head.length).setValues([head]);
  const values = [];
  ['last', 'week', 'month'].forEach(function (k) {
    const r = results[k];
    r.rows.forEach(function (x) {
      values.push([r.period.title, r.period.from, r.period.to, x.empId, x.name, x.location, x.cl.src === 'original' ? 'Original dashboard' : x.cl.src === 'both' ? 'App + original' : 'App',
        x.cl.assigned, x.cl.completed, x.cl.onTime, emCell_(x.wc), emCell_(x.wot),
        emCell_(x.other.d2c.wc), emCell_(x.other.d2c.wot), emCell_(x.other.hiring.wc), emCell_(x.other.hiring.wot), emCell_(x.other.firing.wc), emCell_(x.other.firing.wot), emCell_(x.fms),
        x.del.assigned, x.del.completed, x.del.onTime, emCell_(x.del.wc), emCell_(x.del.wot), emCell_(x.delAvg),
        emCell_(x.final), (x.adj || []).length || '']);
    });
  });
  if (values.length) sh.getRange(2, 1, values.length, head.length).setValues(values);
  emFmt_(function () {
    sh.getRange(1, 1, 1, head.length).setFontWeight('bold').setBackground('#1E293B').setFontColor('#FFFFFF').setWrap(true);
    sh.setFrozenRows(1);
  });
}

function emWriteAdjust_(ss, adj) {
  const sh = emSheet_(ss, EM_TABS.adjust);
  const head = ['Date', 'EmpID', 'Name', 'System', 'Assigned +/−', 'Completed +/−', 'On time +/−', 'Reason', 'Changed at', 'By', 'ID'];
  sh.getRange(1, 1, 1, head.length).setValues([head]);
  const vals = adj.slice().sort(function (a, b) { return a.date < b.date ? 1 : -1; }).map(function (a) {
    return [a.date, a.empId, a.name, a.sys === 'cl' ? 'PC Checklist' : 'Delegation', a.dA, a.dC, a.dT, a.reason, a.at, a.by, a.id];
  });
  if (vals.length) sh.getRange(2, 1, vals.length, head.length).setValues(vals);
  else sh.getRange(2, 1).setValue('No manual corrections.');
  emFmt_(function () { sh.getRange(1, 1, 1, head.length).setFontWeight('bold').setBackground('#4A148C').setFontColor('#FFFFFF'); sh.setFrozenRows(1); });
}

function emWriteAbout_(ss) {
  const sh = emSheet_(ss, EM_TABS.about);
  const lines = [
    ['ZV Steels — EM Score (live)'],
    ['Written automatically by ZV Task Hub. Changes made here are overwritten — correct data in the app.'],
    [''],
    ['SAME METHOD AS THE ORIGINAL "EM Scoring Dashboard → Dashboard (weekly)"'],
    ['Work Completion = ROUND(tasks completed ÷ tasks planned × 100 − 100, 2)'],
    ['Work Done On Time = ROUND(tasks done at / before the planned date AND time ÷ tasks completed × 100 − 100, 2)  (N/A when nothing was done)'],
    ['Average (FMS) (80%) = (sum of Work Completion + Work Done On Time of every FMS system) ÷ 2   (systems: Checklist, D2C FMS, Hiring & Induction, Firing FMS)'],
    ['Average (Delegation) (20%) = (Delegation Work Completion + Work Done On Time) ÷ 2   (same method as the checklist)'],
    ['Final Score = Average (FMS) × 80% + Average (Delegation) × 20%  ·  only one of them → that one  ·  location "Delegation" → Delegation only'],
    ['Sheet columns: "PC Checklist" = Average (FMS) 80%, "Delegation" = Average (Delegation) 20%; Work Completion / On Time = checklist (D2C people: D2C FMS). Every system separately: "EM Score Detail".'],
    ['Number of Tasks Assigned = tasks planned · Number of Tasks Completed = tasks done ON TIME (exactly like the original)'],
    ['Status: No Tasks · ✓ everything on time · ! some late / not done · ✗ nothing on time'],
    ['0 = best, −100 = worst. N/A = no task in that period.'],
    [''],
    ['WHICH WEEK'],
    ['Last Week = Monday – Sunday of the previous week (planned Monday 00:00 … before Sunday 00:00, done before Sunday 00:00 — like the original). This is the official weekly score; it does not change any more after the week.'],
    ['This Week = Monday – today, live (same columns). A task due today counts once it is done. On Monday it becomes "Last Week".'],
    ['This Month = 1st – today, live.'],
    [''],
    ['WHERE THE NUMBERS COME FROM'],
    ['Office PC Checklist + Delegation: this app (every task, every minute).'],
    ['Factory / ALCO Office / ALCO Factory checklists, D2C FMS, Hiring & Induction, Firing FMS: read (never changed) from the original EM Scoring Dashboard — Last Week only, because those sheets calculate last week only.'],
    ['Manual corrections are listed in "EM Corrections" with the reason; the EmpID cell of a corrected person is purple.'],
    [''],
    ['Tabs: EM Score (Last Week) · EM Score (This Week) · EM Score (This Month) · EM Score Detail · EM Corrections'],
  ];
  sh.getRange(1, 1, lines.length, 1).setValues(lines);
  emFmt_(function () { sh.getRange(1, 1).setFontWeight('bold').setFontSize(14); [4, 15, 20].forEach(function (r) { sh.getRange(r, 1).setFontWeight('bold'); }); sh.setColumnWidth(1, 1100); });
}
