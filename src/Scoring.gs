/**
 * EM SCORE — every system calculated here, from raw rows (plan: EM-SCORE-PLAN.md, agreed 3 Dec 2026)
 * --------------------------------------------------------------------
 *   per person, per period, per system (PC Checklist · D2C FMS · Hiring & Induction · Firing FMS · Sales / Purchase Rejection FMS · Delegation):
 *     Assigned   = planned inside the period on a working day: Office Monday–Saturday (nothing planned on a Sunday counts),
 *                  Factory (ZV / ALCO, off on Friday) Monday–Sunday — Last Week runs to Sunday for Factory;
 *                  nothing planned on its Friday counts, in every system (Checklist, FMS, Delegation — 29 Dec 2026)
 *                  Last Week: Monday 00:00 … before Sunday 00:00 · Last Month: 1st … last day
 *                  This Week / This Month: up to today — a task due today counts once it is done
 *     Completed  = of those, done before the period cut (Last Week: before Sunday 00:00)
 *     On time    = done at / before the planned DATE AND TIME (checklist 23:30 / 22:59, FMS steps as planned) / planned date (delegation)
 *     Work Completion     = ROUND(Completed / Assigned × 100 − 100, 2)        (N/A if nothing assigned)
 *     Work Done On Time   = ROUND(On time / Completed × 100 − 100, 2)         (N/A if nothing completed)
 *     System score        = (WC + WOT) / 2                                    (N/A on-time counts as 0)
 *   Checklist score  = the PC Checklist system score
 *   FMS score        = AVERAGE of the person’s D2C / Hiring / Firing scores (systems with steps in the period)
 *   Delegation (20%) = the Delegation system score
 *   Final (decided 4 Dec 2026) = Checklist 40% + FMS 40% + Delegation 20%; Checklist + Delegation or FMS + Delegation → 80 / 20;
 *     Checklist + FMS → 50 / 50; one part → that part; location Delegation → Delegation only.
 *   Tasks Assigned = Checklist + FMS + Delegation together; Completed = done (on time + delayed); On time · Delayed · Pending;
 *     status ✓ (all on time) / ! / ✗ (none on time) / No Tasks.
 *   0 = best … −100 = worst.
 *
 * Where the rows come from: PC Checklist (Office, Factory, ALCO) and Delegation = this app's own tabs; D2C / Hiring /
 * Firing = the FmsSteps tab, read from the FMS Google Sheets by Fms.gs.
 *
 * Delegation counts every row of the Delegation app (decided 4 Dec 2026):
 *   - Pending / Completed rows as usual.
 *   - A revised row ("Week Shifted": REVISE closes it and adds a new row with the later date) counts as ASSIGNED and NOT
 *     DONE in the week it was due — a shift is a missed deadline. The new row is then scored on its own date.
 *   - Tasks loaded from the OLD Delegation app ("Old system") count too. The old app recorded no completion day: a
 *     Completed old row (never shifted again) counts as done ON TIME on its planned date. Done later in this app → its real date.
 *   - Deleted rows are not counted. The one-time copies of checklist tasks made at the first data load ("Initial data")
 *     are NOT counted, because the same work is already scored in PC Checklist (setting SCORE_INITIAL_DEL = yes counts them).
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
const EM_TABS = { last: 'EM Score (Last Week)', week: 'EM Score (This Week)', month: 'EM Score (This Month)', lastMonth: 'EM Score (Last Month)', detail: 'EM Score Detail', adjust: 'EM Corrections', about: 'How the score works' };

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

/**
 * One person in both checklists (ZV and ALCO): the ALCO Office checklist rows carry a second ID ("… (Alco Office)").
 * EM Score counts them under the person's main ID, so both checklists make ONE checklist score (decided 5 Dec 2026).
 * The second ID gets no EM row of its own.
 */
const EM_SAME_PERSON = { 'ID-36': 'ID-6', 'ID-37': 'ID-9', 'ID-38': 'ID-10', 'ID-39': 'ID-13', 'ID-40': 'ID-23', 'ID-70': 'ID-69',   // ID-70 = Nausheen in ZV, ID-69 = Nausheen in ALCO (9 Dec 2026)
  'ID-66': 'ID-25', 'ID-67': 'ID-26',   // Veena / Tabassum: Employees records of 8 Dec; their D2C FMS work + Old vs New history are under ID-25 / ID-26 (11 Dec 2026)
  'ID-79': 'ID-43',                     // Sachin Vadak: duplicate record of 10 Dec
  // HR's second record for people working in both companies (10 Dec 2026) — one person, one score
  'ID-71': 'ID-68', 'ID-72': 'ID-31', 'ID-73': 'ID-20', 'ID-74': 'ID-33', 'ID-75': 'ID-49', 'ID-76': 'ID-28', 'ID-81': 'ID-80', 'ID-83': 'ID-82' };
function emPersonId_(id) { id = String(id); return EM_SAME_PERSON[id] || id; }   // one human (task transfers, commitments, emails)
// People with one Employees record per company (ZV + ALCO): each record gets its own EM row, under its own company and department,
// plus the person's combined score (x.overall) — decided 11 Dec 2026. The other EM_SAME_PERSON entries are true duplicates: one row.
const EM_SPLIT_CO = ['ID-36', 'ID-37', 'ID-38', 'ID-39', 'ID-40', 'ID-70', 'ID-71', 'ID-72', 'ID-73', 'ID-74', 'ID-75', 'ID-76', 'ID-81', 'ID-83'];
function emRowId_(id, merged) { id = String(id); return !merged && EM_SPLIT_CO.indexOf(id) >= 0 ? id : emPersonId_(id); }
/**
 * People marked as left (Employees → inactive) have no EM row and are not in the average (29 Dec 2026); activated again = back, with all their history.
 * One row per company: that record decides. Otherwise the person is gone only when every record they have is inactive.
 * A row without an Employees record of its own (D2C: ID-25 / ID-26) is not judged here.
 */
function emLeft_(id, byId, merged) {
  const off = function (e) { return e.Active !== undefined && e.Active !== '' && !isActive_(e); };
  const own = byId[id];
  if (!own || !off(own)) return false;
  if (!merged && EM_SPLIT_CO.indexOf(String(id)) >= 0) return true;
  return !personIds_(id).some(function (x) { return byId[x] && !off(byId[x]) && (merged || EM_SPLIT_CO.indexOf(x) < 0); });
}
function emSkipRow_(id, merged) { id = String(id); return !!EM_SAME_PERSON[id] && (merged || EM_SPLIT_CO.indexOf(id) < 0); }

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

/** The 4 periods (period keys of the API, the page and the sheet tabs). */
const EM_PERIODS = ['last', 'week', 'month', 'lastMonth'];

/**
 * {key, from, to, cut, title} — `cut` = first day NOT counted (planned and done dates must be before it).
 *   last      = previous week Monday … Saturday (planned and done before Sunday 00:00, like the original MIS) — official
 *   week      = this Monday … today, live
 *   month     = the 1st … today, live
 *   lastMonth = previous month, 1st … last day
 * Sundays inside a period are skipped by the score (Mon–Sat rule), not here.
 */
function emPeriod_(key, today) {
  today = today || todayYmd_();
  const monday = addDays_(today, 1 - isoWeekday_(today));
  const first = today.slice(0, 8) + '01';
  if (key === 'last') { const f = addDays_(monday, -7); return { key: key, from: f, to: addDays_(f, 5), cut: addDays_(f, 6), cutFactory: addDays_(f, 7), title: 'Last Week' }; }   // Factory works Sunday → its week runs to Sunday
  if (key === 'month') return { key: key, from: first, to: today, cut: addDays_(today, 1), title: 'This Month' };
  if (key === 'lastMonth') { const end = addDays_(first, -1); return { key: key, from: end.slice(0, 8) + '01', to: end, cut: first, title: 'Last Month' }; }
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

/** FMS systems (80%) and every system's name. */
const EM_FMS_ONLY = ['d2c', 'hiring', 'firing', 'srej', 'prej', 'scot', 'crms', 'pms', 'ind', 'sysc'];   // + Induction app, System Creation FMS 26 Dec 2026   // + PMS (Lovable) 12 Dec 2026   // + SCOT app 11 Dec 2026;   // the FMS sheets (Fms.gs); Sales / Purchase Rejection added 7 Dec 2026
const EM_FMS_SYS = ['cl'].concat(EM_FMS_ONLY);
const EM_SYS = EM_FMS_SYS.concat(['del']);
const EM_SYS_NAME = { cl: 'PC Checklist', d2c: 'D2C FMS', hiring: 'Hiring & Induction', firing: 'Firing FMS', srej: 'Sales Rejection FMS', prej: 'Purchase Rejection FMS', scot: 'SCOT', crms: 'CRMS', pms: 'PMS (Lovable)', ind: 'Induction FMS', sysc: 'System Creation FMS', del: 'Delegation' };

/** Locations scored on Delegation only. */
function emNoFms_(loc) { return loc === 'Delegation'; }   // AI Automation is scored like Office (decided 5 Dec 2026)

/** One system's score, NOT rounded (the average and the final are rounded once, at the end): (WC + WOT) ÷ 2, N/A on-time = 0. */
function emSysScore_(st) { return emNum_(st.own) ? st.own : st.assigned ? (st.wc + (st.wot === 'N/A' ? 0 : st.wot)) / 2 : 'N/A'; }

/**
 * FMS (80%) = average of the person's FMS system scores, over the systems with tasks in the period; none → N/A.
 * (The old dashboard added the WC + WOT of every system and divided by 2 — a person in 2 systems could reach −200.)
 */
function emFmsAvg_(loc, stats) {
  if (emNoFms_(loc)) return 'N/A';
  const parts = [emClScore_(loc, stats), emFmsOnly_(loc, stats)].filter(emNum_);
  return parts.length ? parts.reduce(function (s, v) { return s + v; }, 0) / parts.length : 'N/A';
}

/** Checklist score (not rounded); N/A without a checklist task. */
function emClScore_(loc, stats) { return emNoFms_(loc) || !stats.cl ? 'N/A' : emSysScore_(stats.cl); }

/** FMS score = average of the D2C / Hiring / Firing scores with a step due (not rounded); none → N/A. */
function emFmsOnly_(loc, stats) {
  if (emNoFms_(loc)) return 'N/A';
  const sc = EM_FMS_ONLY.map(function (k) { return stats[k] ? emSysScore_(stats[k]) : 'N/A'; }).filter(emNum_);
  return sc.length ? sc.reduce(function (s, v) { return s + v; }, 0) / sc.length : 'N/A';
}

/**
 * Final Score (decided 4 Dec 2026): Checklist 40% + FMS 40% + Delegation 20%. fms here = the 80% part = average of the
 * Checklist score and the FMS score, so: all three → 40 / 40 / 20 · Checklist + Delegation → 80 / 20 · FMS + Delegation → 80 / 20 ·
 * Checklist + FMS → 50 / 50 · one part → that part. Location Delegation → Delegation only.
 */
function emFinal_(fms, del, loc) {   // fms and del NOT rounded; the final is rounded once (same as the Edit preview)
  if (emNoFms_(loc) || fms === 'N/A') return emNum_(del) ? emRound_(del) : 'N/A';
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

/* ------------------ OLD vs NEW (2-week side-by-side with the original EM Scoring Dashboard) ------------------ */

/**
 * For 2 weeks the original "EM Scoring Dashboard → Dashboard (weekly)" keeps running. Every Monday the app reads its
 * Last Week numbers (read only, never written) and compares them person by person with its own Last Week. Every
 * difference gets a reason: one of the expected differences of EM-SCORE-PLAN.md, or "unexplained" (to be fixed or
 * explained before the old dashboard is retired).
 */
const EM_SOURCE_DEFAULT_ID = '15uS88XWwfl-L68i_PJDVjkuYUP_nUIxYt1thaTfTgGM';   // original "EM Scoring Dashboard" (read only)
/** Tabs of the original whose week cell says which week they show. key = system / location group. */
const EM_OLD_SRC = [
  { key: 'd2c', tab: 'D2C', cell: 'H1', name: 'D2C FMS' },
  { key: 'hiring', tab: 'HIRING & INDUCTION ', cell: 'H1', name: 'Hiring & Induction' },
  { key: 'firing', tab: ' Firing FMS', cell: 'H1', name: 'Firing FMS' },
  { key: 'factory', tab: 'Factory Checklist', cell: 'B1', name: 'Factory Checklist' },
  { key: 'alcoOffice', tab: 'ALCO-OFFICE', cell: 'E1', name: 'ALCO Office checklist' },
  { key: 'alcoFactory', tab: 'ALCO-FACTORY', cell: 'E1', name: 'ALCO Factory checklist' },
];
/** Location → the original's tab that held that person's checklist (Office = this app in both). */
const EM_LOC_SRC = { 'Factory': 'factory', 'Alco - Office': 'alcoOffice', 'Alco - Factory': 'alcoFactory' };
/** Holiday List of the old D2C scoring sheets (only used to explain differences: the app moves D2C steps off the app's holidays). */
const EM_OLD_D2C_HOLIDAYS = ['2026-08-15', '2026-08-28', '2026-09-05', '2026-09-14', '2026-09-25', '2026-10-02', '2026-10-20', '2026-11-10', '2026-10-11'];

/** Reasons a person's numbers can differ (labels shown on the page). */
const EM_REASONS = {
  avg: 'In more than one FMS: average of the systems (old: sum ÷ 2)',
  sunday: 'Hiring / Firing step planned on a Sunday: no longer counted',
  d2cFirst: 'First D2C step planned on a Monday: the old sheet skipped it',
  delegation: 'Delegation now has a score (old: not scored)',
  holiday: 'D2C step moved off an app holiday that the old D2C list did not have',
  checklist: 'Factory / ALCO checklist now counted from the app (old: their own sheet)',
  stopped: 'Checklist task marked red (stopped) in the old Task List: no longer counted',
  merged: 'ZV and ALCO checklists of one person counted together (old: two separate rows)',
  doneOnTime: '"Tasks Completed" = done on time for every system (the old D2C column counted every step done)',
  stale: 'The old dashboard had not been updated for this week',
  oldOnly: 'Not in the new EM Score',
  newOnly: 'Not in the old dashboard',
};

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

/** A cell of the original: number (rounded to 2 decimals) · 'N/A' (N/A, Not Found, -, …) · '' (empty). */
function emOldVal_(x) {
  if (x === '' || x == null) return '';
  if (typeof x === 'number') return emRound_(x);
  const t = String(x).replace(/,/g, '').trim();
  if (t === '') return '';
  return isFinite(Number(t)) ? emRound_(Number(t)) : 'N/A';
}

/** Reads the original's Last Week: {from, rows: {empId: {...}}, stale: [{key, name, week}], at}. Throws if it cannot be read. */
function emOldFetch_(today) {
  const P = emPeriod_('last', today);
  const book = SpreadsheetApp.openById(emSourceId_());
  const stale = [];
  EM_OLD_SRC.forEach(function (s) {
    let w = '';
    try { const sh = book.getSheetByName(s.tab); w = sh ? emWeekOf_(sh.getRange(s.cell).getValue()) : ''; } catch (e) { w = ''; }
    if (w !== P.from) stale.push({ key: s.key, name: s.name, week: w });
  });
  const sh = book.getSheetByName('Dashboard (weekly)');
  if (!sh) throw new Error('Tab "Dashboard (weekly)" not found in the original EM Scoring Dashboard.');
  const n = sh.getLastRow() - 5;
  const vals = n > 0 ? sh.getRange(6, 1, n, 19).getValues() : [];
  const rows = {}, V = emOldVal_;
  vals.forEach(function (r) {
    const id = String(r[0]).trim();
    if (!/^ID-\d+$/.test(id)) return;
    rows[id] = { name: String(r[1]).trim(), location: String(r[2]).trim(), fms: V(r[5]), del: V(r[6]), final: V(r[7]), assigned: V(r[8]), completed: V(r[9]), icon: String(r[10] || '').trim(),
      cl: [V(r[11]), V(r[12])], d2c: [V(r[13]), V(r[14])], hiring: [V(r[15]), V(r[16])], firing: [V(r[17]), V(r[18])] };
  });
  return { from: P.from, rows: rows, stale: stale, at: stamp_(new Date()) };
}

/** EM_OLD keeps the read copy for the week. Packed as arrays: Apps Script allows 9 KB per property value (objects were ~10 KB). */
const EM_OLD_F = ['name', 'location', 'fms', 'del', 'final', 'assigned', 'completed', 'icon'];
function emOldPack_(o) {
  const rows = {};
  Object.keys(o.rows).forEach(function (id) {
    const r = o.rows[id];
    rows[id] = EM_OLD_F.map(function (f) { return r[f]; }).concat(r.cl, r.d2c, r.hiring, r.firing);
  });
  return JSON.stringify({ v: 2, from: o.from, at: o.at, stale: o.stale, rows: rows });
}
function emOldUnpack_(txt) {
  let j = null;
  try { j = JSON.parse(txt || 'null'); } catch (e) { return null; }
  if (!j || j.v !== 2 || !j.rows) return null;
  const rows = {};
  Object.keys(j.rows).forEach(function (id) {
    const a = j.rows[id], r = {};
    EM_OLD_F.forEach(function (f, i) { r[f] = a[i]; });
    r.cl = a.slice(8, 10); r.d2c = a.slice(10, 12); r.hiring = a.slice(12, 14); r.firing = a.slice(14, 16);
    rows[id] = r;
  });
  return { from: j.from, at: j.at, stale: j.stale || [], rows: rows };
}

function emOldErrorText_(e) {
  const m = String((e && e.message) || e || '');
  if (/not connected|GOOGLE_SERVICE_ACCOUNT_FILE/i.test(m)) return 'Google Sheets is not connected on this server (no service account yet).';
  if (/not found|does not exist|Requested entity/i.test(m)) return 'Original EM Scoring Dashboard not found (' + m.slice(0, 100) + ')';
  if (/permission|access|denied|authoriz/i.test(m)) return 'No permission to read the original EM Scoring Dashboard — share it as Viewer with the app\'s Google account.';
  return m.slice(0, 250);
}

/** Facts from FmsSteps that explain differences, per person, for the week starting `from`. */
function emCompareFacts_(fms, from, hol) {
  const f = {}, end = addDays_(from, 7), old = {};
  EM_OLD_D2C_HOLIDAYS.forEach(function (h) { old[h] = true; });
  const F = function (id) { return f[id] = f[id] || { sundayHiring: 0, sundayFiring: 0, d2cMonday: 0, holidayMoved: 0 }; };
  (fms || []).forEach(function (o) {
    const sp = o.SheetPlanned instanceof Date ? ymd_(o.SheetPlanned) : '', pl = o.Planned instanceof Date ? ymd_(o.Planned) : '';
    if (!sp || sp < addDays_(from, -14) || sp >= end) return;   // a step can be moved over several holidays into the week
    const id = String(o.EmpID), sys = String(o.Sys);
    if ((sys === 'hiring' || sys === 'firing') && sp >= from && isoWeekday_(sp) === 7) F(id)[sys === 'hiring' ? 'sundayHiring' : 'sundayFiring']++;
    if (sys === 'd2c' && Number(o.StepNo) === 1 && pl === from) F(id).d2cMonday++;
    if (sys === 'd2c' && sp) {   // the old D2C sheets moved Sunday / holiday steps with their own Holiday List, the app with its Holidays tab
      const op = nextWorkingDay_(sp, old);
      if (op !== pl && (pl >= from && pl < end || op >= from && op < end)) F(id).holidayMoved++;
    }
  });
  return f;
}

/** Same value? Numbers within 0.01; '' and N/A both mean "no score". */
function emSame_(a, b) {
  const na = function (v) { return v === '' || v === 'N/A' || v == null; };
  if (na(a) && na(b)) return true;
  if (emNum_(a) && emNum_(b)) return Math.abs(a - b) < 0.011;
  return false;
}

/**
 * Old vs New for Last Week. old = emOldFetch_() result. Row: {empId, name, location, status: same|explained|unexplained,
 * reasons: [code], unexplained: [what], fields: [{label, old, new, same}]}.
 */
function emCompare_(old, opts) {
  opts = opts || {};
  const today = opts.today || todayYmd_();
  const data = opts.data || emData_();
  const r = emCompute_('last', { today: today, data: data });
  const P = r.period;
  const facts = emCompareFacts_(data.fms, P.from, opts.hol || holidaySet_());
  const staleKey = {};
  (old.stale || []).forEach(function (s) { staleKey[s.key] = true; });
  const stoppedIn = {};   // people with an item of a red (stopped) checklist task due in the week
  (data.cl || []).forEach(function (c) {
    if (c.DeletedReason !== CL_STOPPED_REASON) return;
    const due = String(c.DueDay || (c.Planned instanceof Date ? ymd_(c.Planned) : ''));
    if (due >= P.from && due <= P.to) stoppedIn[emRowId_(c.EmpID)] = true;
  });
  const hasAlco = {};   // main IDs that also have an ALCO checklist ID (EM_SAME_PERSON)
  ['ID-36', 'ID-37', 'ID-38', 'ID-39', 'ID-40', 'ID-70'].forEach(function (k) { if (emSkipRow_(k)) hasAlco[EM_SAME_PERSON[k]] = true; });   // pairs the OLD dashboard showed as two rows — only if merged here
  const out = [], seen = {};
  const pair = function (x, k) { return (x.systems || []).indexOf(k) < 0 ? ['', ''] : [x.sys[k].wc, x.sys[k].wc === 'N/A' ? 'N/A' : x.sys[k].wot]; };
  r.rows.forEach(function (x) {
    seen[x.empId] = 1;
    const o = old.rows[x.empId];
    if (!o) {
      const scored = emNum_(x.final);
      out.push({ empId: x.empId, name: x.name, location: x.location, status: scored ? 'explained' : 'same', reasons: scored ? ['newOnly'] : [], unexplained: [], oldFinal: '', newFinal: x.final, fields: [] });
      return;
    }
    const fx = facts[x.empId] || {};
    const fields = [], reasons = {}, un = [];
    const add = function (label, ov, nv) { const same = emSame_(ov, nv); fields.push({ label: label, old: ov, new: nv, same: same }); return !same; };
    const dFinal = add('Final Score', o.final, x.final);
    const dFms = add('FMS (80%)', o.fms, x.fms);
    const dDel = add('Delegation (20%)', o.del, x.delAvg);
    const z = function (v) { return v === 0 ? '' : v; };   // task counts: 0, blank and N/A all mean "no task"
    const dA = add('Tasks Assigned', z(o.assigned), z(x.oldAssigned));   // the old dashboard's meaning: FMS systems only, completed = on time
    const dC = add('Tasks Completed', z(o.completed), z(x.oldCompleted));
    /** Expected reasons a system of this person can differ (none → unexplained). */
    const why = function (k) {
      if (k === 'cl') { const src = EM_LOC_SRC[x.location]; return (src ? [staleKey[src] ? 'stale' : 'checklist'] : []).concat(stoppedIn[x.empId] ? ['stopped'] : []).concat(hasAlco[x.empId] ? ['merged'] : []); }
      if (staleKey[k]) return ['stale'];
      if (k === 'd2c') return (fx.d2cMonday ? ['d2cFirst'] : []).concat(fx.holidayMoved ? ['holiday'] : []);
      return (k === 'hiring' && fx.sundayHiring) || (k === 'firing' && fx.sundayFiring) ? ['sunday'] : [];
    };
    const set = function (c) { reasons[c] = 1; };
    let sysDiff = false;
    ['cl', 'd2c', 'hiring', 'firing'].forEach(function (k) {
      const np = pair(x, k), op = o[k];
      const none = op[0] === -100 && np[0] === -100;   // nothing done: the old sheets show on-time 0, the app N/A — same score
      const d1 = add(EM_SYS_NAME[k] + ' WC', op[0], np[0]), d2 = add(EM_SYS_NAME[k] + ' WOT', none ? 'N/A' : op[1], none ? 'N/A' : np[1]);
      if (!d1 && !d2) return;
      sysDiff = true;
      const c = why(k);
      if (c.length) c.forEach(set); else un.push(EM_SYS_NAME[k]);
    });
    const multi = (x.fmsSys || []).length > 1;
    if (dDel) { if (emNum_(x.delAvg) && !emNum_(o.del)) reasons.delegation = 1; else un.push('Delegation'); }
    if (dFms && multi) reasons.avg = 1;
    if (dFms && !sysDiff && !multi) un.push('FMS');
    const doneAll = (x.fmsSys || []).reduce(function (t, k) { return t + x.sys[k].completed; }, 0);
    if (dC && !dA && emSame_(o.completed, doneAll)) reasons.doneOnTime = 1;   // old counted done steps, new counts done on time
    else if ((dA || dC) && !sysDiff && !multi) {   // only the counts differ (same scores): a step counted on one side only
      const c = [].concat.apply([], (x.fmsSys || []).map(why));
      if (c.length) c.forEach(set); else un.push('Tasks');
    }
    if (dFinal && !dFms && !dDel) un.push('Final Score');
    const codes = Object.keys(reasons);
    const status = !fields.some(function (f) { return !f.same; }) ? 'same' : un.length ? 'unexplained' : 'explained';
    out.push({ empId: x.empId, name: x.name, location: x.location, status: status, reasons: codes, unexplained: un, oldFinal: o.final, newFinal: x.final, fields: fields });
  });
  Object.keys(old.rows).forEach(function (id) {
    if (seen[id]) return;
    const o = old.rows[id];
    out.push({ empId: id, name: o.name, location: o.location, status: emNum_(o.final) ? 'explained' : 'same', reasons: emNum_(o.final) ? [emSkipRow_(id) ? 'merged' : 'oldOnly'] : [], unexplained: [], oldFinal: o.final, newFinal: '', fields: [] });
  });
  const count = function (st) { return out.filter(function (y) { return y.status === st; }).length; };
  return { period: P, oldAt: old.at, oldFrom: old.from, stale: old.stale || [], rows: out, reasonLabels: EM_REASONS,
    summary: { same: count('same'), explained: count('explained'), unexplained: count('unexplained') } };
}

/**
 * Admin: Old vs New for Last Week. refresh = read the original now; otherwise the copy read earlier this week is used
 * (read automatically the first time). The copy is kept in the EM_OLD property.
 */
function api_emCompare(token, refresh) {
  requireAdmin_(token);
  const props = PropertiesService.getScriptProperties(), P = emPeriod_('last');
  if (!emSourceId_()) return { off: true };
  let old = emOldUnpack_(props.getProperty('EM_OLD')), error = '';
  if (old && old.from !== P.from) old = null;
  if (refresh || !old) {
    let fresh = null;
    try { fresh = emOldFetch_(); } catch (e) { error = emOldErrorText_(e); }
    if (fresh) {
      old = fresh;
      try { props.setProperty('EM_OLD', emOldPack_(fresh)); } catch (e) { console.error('EM_OLD not kept: ' + e.message); }   // not keeping the copy only means it is read again next time
    }
  }
  if (!old) return { error: error, period: P };
  const res = emCompare_(old, {});
  res.error = error;   // a failed re-read: the earlier copy is shown, with the reason
  return res;
}

/* ------------------------------ the score ------------------------------ */

/** Everything the score needs, read ONCE (the sheet write computes every period from the same read). */
function emData_() {
  return { cl: readAll_(SHEET.CL), del: readAll_(SHEET.DEL), fms: readAll_(SHEET.FMS), adj: emAdjustments_(), emps: getEmployees_(), own: fmsOwnScores_() };
}

/**
 * Scores of every person for one period (method: see the top of this file).
 * Row: fms (80%) · delAvg (20%) · final · assigned / completed (= on time) summed over the FMS systems · icon ·
 * wc / wot (PC Checklist; '' when the person has no checklist task but another FMS) · sys {cl, d2c, hiring, firing, del}
 * = every system's counts + WC / WOT / score · cl / del / other {d2c, hiring, firing} (same numbers, older shape).
 */
function emCompute_(key, opts) {
  opts = opts || {};
  const today = opts.today || todayYmd_();
  const P = emPeriod_(key, today);
  const data = opts.data || emData_();
  const countInitial = getSetting_('SCORE_INITIAL_DEL', 'no') === 'yes';
  const tally = {};   // empId → {cl, d2c, hiring, firing, del: {a, c, t}, items: []}
  const T = function (id) {
    if (!tally[id]) { tally[id] = { items: [], clCo: { zv: { a: 0, c: 0, t: 0 }, alco: { a: 0, c: 0, t: 0 } } }; EM_SYS.forEach(function (k) { tally[id][k] = { a: 0, c: 0, t: 0 }; }); }
    return tally[id];
  };
  const merged = !!opts.merged;   // true = one row per person (both companies together): the combined score
  const empLoc = {};   // original EmpID → Location
  (data.emps || []).forEach(function (e) { empLoc[String(e.EmpID)] = String(e.Location || ''); });
  // person with a record in each company → { zv: EmpID, alco: EmpID }: a checklist task goes to the record of its company
  const coRec = {};
  if (!merged) (data.emps || []).forEach(function (e) {
    const id = String(e.EmpID);
    if (EM_SPLIT_CO.indexOf(id) < 0 || !isActive_(e)) return;
    const main = emPersonId_(id), r = coRec[main] = coRec[main] || {};
    r[/^alco/i.test(empLoc[id] || '') ? 'alco' : 'zv'] = id;
    r[/^alco/i.test(empLoc[main] || '') ? 'alco' : 'zv'] = r[/^alco/i.test(empLoc[main] || '') ? 'alco' : 'zv'] || main;
  });
  const alcoSch = {};
  data.cl.forEach(function (c) { if (c.ScheduleID && /^A[OF]-/.test(String(c['Task ID']))) alcoSch[c.ScheduleID] = true; });   // same rule as the Checklist page
  const clAlco = function (c) { return /^A[OF]-/.test(String(c['Task ID'])) || /^ALCO-/.test(String(c.ScheduleID || '')) || !!(c.ScheduleID && alcoSch[c.ScheduleID]); };
  const take = function (sys, empId, due, plannedAt, doneAt, task, ref, shifted, alco) {
    // Weekly off: Office (ZV / ALCO) Sunday — nothing planned on a Sunday counts. Factory (ZV / ALCO) works Sunday (off Friday):
    // its Sunday tasks count, its Friday ones do not, and Last Week runs Monday–Sunday for it.
    let rowId = emRowId_(empId, merged);
    if (sys === 'cl' && coRec[emPersonId_(empId)]) rowId = coRec[emPersonId_(empId)][alco ? 'alco' : 'zv'] || rowId;   // ZV task → ZV record, ALCO task → ALCO record
    const factory = /factory/i.test(empLoc[rowId] || empLoc[String(empId)] || '');
    const cut = factory && P.cutFactory ? P.cutFactory : P.cut;
    if (!due || due < P.from || due >= cut) return;
    if (isoWeekday_(due) === (factory ? 5 : 7)) return;
    const doneYmd = doneAt ? ymd_(doneAt) : '';
    const isDone = !!doneYmd && doneYmd < cut;
    if (due >= today && !isDone) return;           // due today / later and not done yet → not counted yet
    const x = T(rowId);
    const n = x[sys]; n.a++;
    const co = sys === 'cl' ? (alco ? 'alco' : 'zv') : '';
    const m = co ? x.clCo[co] : { a: 0, c: 0, t: 0 }; m.a++;
    let st = shifted ? 'Week shifted' : 'Pending';
    if (isDone) {
      n.c++; m.c++;
      const onTime = plannedAt ? doneAt.getTime() <= plannedAt.getTime() : doneYmd <= due;
      if (onTime) { n.t++; m.t++; st = 'On time'; }
      else st = doneYmd === due ? 'Delayed (after ' + Utilities.formatDate(plannedAt, APP.TZ, 'HH:mm') + ')' : 'Delayed (' + (dayNum_(doneYmd) - dayNum_(due)) + 'd)';
    }
    if (opts.items) x.items.push({ sys: sys, co: co, ref: String(ref), task: task, due: due, done: doneYmd, status: st });
  };
  const asDate = function (v) { return v instanceof Date && !isNaN(v) ? v : null; };
  data.cl.forEach(function (c) {
    if (['Pending', 'Completed', 'Not Done'].indexOf(String(c.Status)) < 0) return;
    const due = String(c.DueDay || ymd_(c.Planned));
    const planned = asDate(c.Planned) || (due ? parseYmd_(due, APP.CHECKLIST_DUE_TIME) : null);
    take('cl', c.EmpID, due, planned, c.Status === 'Completed' ? asDate(c.Actual) : null, c.Task, c['Task ID'], false, clAlco(c));
  });
  data.del.forEach(function (t) {
    const s = String(t.Status), due = asDate(t.PlannedDate) ? ymd_(t.PlannedDate) : '';
    if (s !== 'Pending' && s !== 'Completed' && s !== 'Week Shifted') return;
    if (!countInitial && t.CreatedBy === 'Initial data') return;
    if (s === 'Week Shifted') { take('del', t.EmpID, due, null, null, t.Task, t.TaskID, true); return; }   // shifted = missed in the week it was due
    let done = null;
    if (s === 'Completed') {
      done = asDate(t.CompletedAt);
      if (!done && t.CreatedBy === 'Old system' && due) done = parseYmd_(due);   // old app: no completion day → on time, on its planned date
      if (!done) return;
    }
    take('del', t.EmpID, due, null, done, t.Task, t.TaskID);
  });
  (data.fms || []).forEach(function (f) {   // D2C / Hiring / Firing steps (FmsSteps); a step whose planned date could not be read is listed by Fms.gs, not scored
    const sys = String(f.Sys), planned = asDate(f.Planned);
    if (!planned || !f.EmpID || EM_FMS_ONLY.indexOf(sys) < 0) return;   // app step whose doer is not in Employees: listed, not scored
    take(sys, f.EmpID, ymd_(planned), planned, asDate(f.Actual), f.Step, f.Ref);
  });

  // manual corrections (EmAdjust) dated inside this period
  const adjBy = {};
  const adjTo = P.key === 'last' ? addDays_(P.from, 6) : P.to;   // Last Week is scored Mon–Sat, but a correction dated on its Sunday still belongs to it
  data.adj.forEach(function (a) {
    if (a.date < P.from || a.date > adjTo) return;
    (adjBy[emRowId_(a.empId, merged)] = adjBy[emRowId_(a.empId, merged)] || []).push(a);
  });

  const emps = data.emps, byId = {};
  emps.forEach(function (e) { byId[String(e.EmpID)] = e; });
  const fmsDoer = {};   // empId → FMS systems this person is the doer of (FMS_SOURCES)
  FMS_SOURCES.forEach(function (f) { (fmsDoer[f.empId] = fmsDoer[f.empId] || {})[f.sys] = true; });
  (data.fms || []).forEach(function (f) { if (f.EmpID && FMS_APP_SOURCES.some(function (a) { return a.sys === String(f.Sys); })) (fmsDoer[f.EmpID] = fmsDoer[f.EmpID] || {})[String(f.Sys)] = true; });   // app doers
  const rows = [], seen = {};
  const make = function (id, name, loc, inMaster) {
    const x = tally[id] || T(id);
    const adj = adjBy[id] || [];
    const noFms = emNoFms_(loc);
    const n = {}, st = {};   // n = counts incl. corrections, before clamping (api_emAdjust adds its delta to this)
    EM_SYS.forEach(function (k) { n[k] = { a: x[k].a, c: x[k].c, t: x[k].t }; });
    adj.forEach(function (a) {
      if (a.oldBase && ((a.sys === 'cl' && EM_LOC_SRC[loc]) || a.sys === 'del')) { a.notApplied = EM_OLD_ADJ_NOTE[a.sys]; return; }   // see emMethodSince_
      const s = n[a.sys]; if (s) { s.a += a.dA; s.c += a.dC; s.t += a.dT; }
    });
    EM_SYS.forEach(function (k) { st[k] = emStats_(n[k]); });
    // a score the app works out itself (SCOT, 28 Dec 2026) replaces ours; WC and WOT both show it, so every (WC + WOT) ÷ 2 gives that score. Counts stay ours.
    const ownKey = P.key === 'month' || P.key === 'lastMonth' ? P.from.slice(0, 7) : P.from;
    EM_FMS_ONLY.forEach(function (k) {
      const v = (data.own || {})[k + '|' + id + '|' + ownKey];
      if (emNum_(v)) { st[k].own = v; st[k].wc = st[k].wot = st[k].score = v; }
    });
    st.cl.src = 'app';
    const fmsSys = noFms ? [] : EM_FMS_SYS.filter(function (k) { return st[k].assigned > 0; });
    const fmsRaw = emFmsAvg_(loc, st);
    const I = noFms ? '' : fmsSys.reduce(function (s, k) { return s + st[k].assigned; }, 0);   // old dashboard's counts (FMS systems, completed = on time): Old vs New only
    const J = noFms ? '' : fmsSys.reduce(function (s, k) { return s + st[k].onTime; }, 0);
    // Tasks of the person = Checklist + FMS + Delegation together: on time · delayed (done late) · pending (not done)
    const parts = (noFms ? ['del'] : EM_SYS).filter(function (k) { return st[k].assigned > 0; });
    const sum = function (f) { return parts.reduce(function (s, k) { return s + st[k][f]; }, 0); };
    const tA = sum('assigned'), tC = sum('completed'), tT = sum('onTime');
    const clRaw = emClScore_(loc, st), fmsOnly = emFmsOnly_(loc, st);
    let wc, wot;
    if (noFms) { wc = ''; wot = ''; }                                          // like the original: no checklist columns for Delegation
    else if (st.cl.assigned) { wc = st.cl.wc; wot = st.cl.wc === 'N/A' ? 'N/A' : st.cl.wot; }
    else if (fmsSys.length) { wc = ''; wot = ''; }                             // no checklist but another FMS (D2C people)
    else { wc = 'N/A'; wot = 'N/A'; }
    const other = {};
    EM_FMS_ONLY.forEach(function (k) { other[k] = { wc: st[k].wc, wot: st[k].wc === 'N/A' ? 'N/A' : st[k].wot }; });
    const delAvg = st.del.score;
    // systems that apply to this person (page / sheet show the others as blank): checklist (not D2C staff), their FMS sheets, delegation
    const systems = noFms ? ['del'] : EM_SYS.filter(function (k) {
      return k === 'del' || (k === 'cl' ? loc !== 'D2C Fms' : !!(fmsDoer[id] && fmsDoer[id][k])) || n[k].a > 0;
    });
    return {
      empId: id, name: name, location: loc || '', inMaster: inMaster, hasPerson: !!byId[id],
      fms: emNum_(fmsRaw) ? emRound_(fmsRaw) : fmsRaw, delAvg: delAvg, final: emFinal_(fmsRaw, emSysScore_(st.del), loc),
      clScore: emNum_(clRaw) ? emRound_(clRaw) : clRaw, fmsScore: emNum_(fmsOnly) ? emRound_(fmsOnly) : fmsOnly,
      assigned: tA, completed: tC, onTime: tT, delayed: tC - tT, pending: tA - tC, icon: emIcon_(tA, tT), oldAssigned: I, oldCompleted: J, wc: wc, wot: wot,
      sys: st, clCo: { zv: emStats_(x.clCo.zv), alco: emStats_(x.clCo.alco) }, fmsSys: fmsSys, systems: systems, cl: st.cl, del: st.del, other: other, raw: n, adj: adj,
      items: opts.items ? x.items.sort(function (a, b) { return a.due < b.due ? -1 : a.due > b.due ? 1 : 0; }) : undefined,
    };
  };
  const renamed = opts.renamed || emNameEdited_();   // names corrected in the app replace the Master doer name
  EM_MASTER.forEach(function (m) {
    if (removedEmployee_(m[0]) || emSkipRow_(m[0], merged) || emLeft_(m[0], byId, merged)) return;
    seen[m[0]] = 1;
    const e = byId[m[0]];
    rows.push(make(m[0], renamed[m[0]] && e && e.Name ? e.Name : m[1], (e && e.Location) || m[2], true));
  });
  emps.forEach(function (e) {
    const id = String(e.EmpID);
    if (removedEmployee_(id) || seen[id] || emSkipRow_(id, merged) || emLeft_(id, byId, merged)) return;
    seen[id] = 1;
    rows.push(make(id, e.Name, e.Location || 'Office', false));
  });
  rows.forEach(applyEmScoreExclusions_);
  if (!merged) {   // one row per company: add the person's combined score (both companies together) to each of the rows
    const pairs = {};
    rows.forEach(function (x) { const p = emPersonId_(x.empId); if (coRec[p]) (pairs[p] = pairs[p] || []).push(x); });
    const both = Object.keys(pairs).filter(function (p) { return pairs[p].length > 1; });
    if (both.length) {
      const all = emCompute_(key, { today: today, data: data, renamed: opts.renamed, merged: true });
      both.forEach(function (p) {
        const m = all.rows.filter(function (y) { return y.empId === p; })[0];
        if (!m) return;
        const ov = { final: m.final, fms: m.fms, clScore: m.clScore, fmsScore: m.fmsScore, delAvg: m.delAvg, assigned: m.assigned, completed: m.completed, onTime: m.onTime, delayed: m.delayed, pending: m.pending, icon: m.icon };
        pairs[p].forEach(function (x) {
          x.overall = ov;
          x.alsoIn = pairs[p].filter(function (y) { return y !== x; }).map(function (y) { return { empId: y.empId, location: y.location, final: y.final }; });
        });
      });
    }
  }
  // summary row like the original: Master doer people only
  const ms = rows.filter(function (r) { return r.inMaster; });
  const tot = function (f) { return ms.reduce(function (s, r) { return s + (emNum_(r[f]) ? r[f] : 0); }, 0); };
  const summary = {
    office: ms.filter(function (r) { return r.location === 'Office'; }).length, factory: ms.filter(function (r) { return r.location === 'Factory'; }).length,
    assigned: tot('assigned'), completed: tot('completed'),
  };
  return { period: P, today: today, weights: EM_WEIGHT, rows: rows, summary: summary, fms: emFmsInfo_(), generatedAt: stamp_(new Date()) };
}

/** FMS sheets status for the EM page / sheet note: names of the sheets that could not be read + how many steps need a look. */
function emFmsInfo_() {
  const src = fmsStatus_().sources, byErr = {}, order = [];
  let at = '', flagged = 0;
  Object.keys(src).forEach(function (k) {
    const s = src[k];
    if (!s.ok) {   // sheets failing for the same reason are named together
      const e = s.error + (s.at ? ' — using the copy of ' + s.at : '');
      if (!byErr[e]) { byErr[e] = []; order.push(e); }
      byErr[e].push(s.name + ' (' + s.doer + ')');
    }
    if (s.at && s.at > at) at = s.at;
    flagged += Number(s.flagged) || 0;
  });
  return { at: at, failed: order.map(function (e) { return byErr[e].join(', ') + ': ' + e; }), flagged: flagged };
}

/* ------------------------------ app API ------------------------------ */

/** Active manual corrections. */
function emAdjustments_() {
  let rows = [];
  try { rows = readAll_(SHEET.ADJ); } catch (e) { return []; }
  const since = emMethodSince_();
  return rows.filter(function (a) { return String(a.Status) !== 'Removed'; }).map(function (a) {
    return {
      id: String(a.AdjID), empId: String(a.EmpID), name: a.Name, sys: EM_SYS.indexOf(String(a.Sys)) >= 0 ? String(a.Sys) : 'cl',
      date: a.Date instanceof Date ? ymd_(a.Date) : String(a.Date).slice(0, 10),
      dA: Number(a.dAssigned) || 0, dC: Number(a.dCompleted) || 0, dT: Number(a.dOnTime) || 0,
      reason: String(a.Reason || ''), at: stamp_(a.CreatedAt), by: String(a.CreatedBy || ''),
      oldBase: a.CreatedAt instanceof Date && a.CreatedAt.getTime() < since,   // made before the new method (see emMethodSince_)
    };
  });
}

/**
 * When this app first scored with the new method. A correction is a +/− on the counts of its time; two counts changed:
 *  - PC Checklist of Factory / ALCO people (were the original dashboard's numbers, now the app's own rows);
 *  - Delegation of everyone (week shifts and old-app tasks are now counted).
 * Such corrections made before are not applied (they are listed, to be entered again if still needed).
 */
function emMethodSince_() {
  const props = PropertiesService.getScriptProperties();
  let v = Number(props.getProperty('EM_METHOD2_AT'));
  if (!v) { v = Date.now(); props.setProperty('EM_METHOD2_AT', String(v)); }
  return v;
}

/**
 * Edit one EM row: set the NEW totals of one system (Assigned / Completed / On time) for this person in this period.
 * The difference is saved as a correction (with reason) dated f.date (default: first day of the period).
 * f = { key, empId, sys:'cl'|'d2c'|'hiring'|'firing'|'del', assigned, completed, onTime, date?, reason }
 */
function api_emAdjust(token, f) {
  requireAdmin_(token);
  const key = EM_PERIODS.indexOf(f.key) >= 0 ? f.key : 'last';
  const sys = EM_SYS.indexOf(f.sys) >= 0 ? f.sys : null;
  if (!sys) throw new Error('Choose the system to correct.');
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
    if (sys !== 'del' && emNoFms_(row.location)) throw new Error('This person has no FMS score (location ' + row.location + ') — only Delegation can be corrected.');
    const cur = row.sys[sys], raw = row.raw[sys];   // delta from the RAW counts, so the saved totals are exactly what was typed
    const d = { a: A - raw.a, c: C - raw.c, t: Tm - raw.t };
    if (A === cur.assigned && C === cur.completed && Tm === cur.onTime) throw new Error('Nothing changed.');
    appendRows_(SHEET.ADJ, [{
      AdjID: 'A' + randomId_(6), EmpID: row.empId, Name: row.name, Sys: sys, Date: date, dAssigned: d.a, dCompleted: d.c, dOnTime: d.t,
      Reason: reason.slice(0, 300), CreatedAt: new Date(), CreatedBy: 'App', Status: 'Active',
    }]);
    log_('App', 'EM_ADJUST', row.empId, row.name + ' · ' + EM_SYS_NAME[sys] + ' · ' + P.title + ' · ' +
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
  return { id: id, url: id ? 'https://docs.google.com/spreadsheets/d/' + id + '/edit' : '', error: id ? getSetting_('EM_LIVE_ERROR', '') : '', at: getSetting_('EM_LIVE_AT', '') };
}

/** People whose EM Score is shown as N/A. None since 5 Dec 2026 (ID-41 / ID-42 are scored again); kept for server.js. */
const EM_HIDDEN = [];
function applyEmScoreExclusions_(row) {
  if (EM_HIDDEN.indexOf(String(row.empId)) < 0) return row;
  ['final', 'clScore', 'fmsScore', 'fms', 'delAvg', 'wc', 'wot'].forEach(function (key) { row[key] = 'N/A'; });
  ['sys', 'fmsSys'].forEach(function (key) {
    Object.values(row[key] || {}).forEach(function (system) {
      if (system && typeof system === 'object') system.wc = system.wot = system.score = 'N/A';
    });
  });
  return row;
}

function api_emScore(token, key) {
  requireAdmin_(token);
  const r = emCompute_(key || 'last', { items: true });
  r.sheetUrl = SpreadsheetApp.getActive().getUrl();
  r.updatedAt = getSetting_('EM_UPDATED_AT', '');
  r.live = emLiveInfo_();
  return r;
}

/** "Update sheet now": also reads the FMS sheets (D2C / Hiring / Firing) right now. */
function api_emWriteSheets(token) {
  requireAdmin_(token);
  try { fmsRefresh_({ force: true }); } catch (e) { console.error(e); }
  return writeEmSheets_();
}

/* ------------------------------ sheet tabs ------------------------------ */

/** Columns of the EM sheet tabs and of the Excel download (same order). WC = Work Completion, WOT = Work Done On Time. */
const EM_HEAD = ['EmpID', 'Name', 'Location', 'Final Score', 'Checklist + FMS (80%)', 'Delegation (20%)', 'Number of Tasks Assigned', 'Number of Tasks Completed', 'Status',
  'Checklist WC', 'Checklist WOT', 'D2C WC', 'D2C WOT', 'Hiring WC', 'Hiring WOT', 'Firing WC', 'Firing WOT', 'Delegation WC', 'Delegation WOT',
  'Checklist Score', 'FMS Score', 'On Time', 'Delayed', 'Pending',
  'Sales Rejection WC', 'Sales Rejection WOT', 'Purchase Rejection WC', 'Purchase Rejection WOT', 'SCOT WC', 'SCOT WOT', 'CRMS WC', 'CRMS WOT', 'PMS WC', 'PMS WOT',
  'Induction WC', 'Induction WOT', 'System Creation WC', 'System Creation WOT'];   // 35–38 on 26 Dec 2026, 29–32 on 11 Dec 2026, 33–34 on 12 Dec 2026;   // columns 1–19 keep their place; 20–24 added 4 Dec 2026, 25–28 on 7 Dec 2026
const EM_HEAD_SCORE = [3, 4, 5, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37];
const EM_HEAD_SYS = ['cl', 'd2c', 'hiring', 'firing', 'del'];   // systems in columns 10–19 (in this order); later systems are appended at the end   // 0-based columns holding scores (red when negative)

/** Never write into the original EM Scoring Dashboard (it is read only). */
function emIsOriginal_(id) { return !!id && (id === EM_SOURCE_DEFAULT_ID || id === emSourceId_()); }

/**
 * Writes the 3 EM Score tabs + detail + corrections into this database AND into the live sheet in mis@ Drive.
 * Runs every night, within 10 minutes of any change (EM_DIRTY — also set when the FMS sheets changed), and from the app.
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
  const data = emData_();
  const results = {};
  EM_PERIODS.forEach(function (k) { results[k] = emCompute_(k, { today: today, data: data }); });
  const adj = data.adj;
  const writeAll = function (book, live) {
    EM_PERIODS.forEach(function (k) { emWriteMain_(book, EM_TABS[k], results[k], live); });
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
  return { updatedAt: at, people: results.last.rows.length, sheetUrl: ss.getUrl(), live: emLiveInfo_(), fms: results.last.fms };
}

/** Plain-language reason when the live sheet cannot be written (shown in the app). */
function emLiveErrorText_(e) {
  const m = String((e && e.message) || e || '');
  if (/not found|does not exist|Requested entity was not found/i.test(m)) return 'Live sheet not found — it was deleted or the ID in Settings is wrong. (' + m.slice(0, 120) + ')';
  if (/permission|access|denied|authoriz/i.test(m)) return 'No permission to edit the live sheet — share it with pc.zvsteels@gmail.com as Editor. (' + m.slice(0, 120) + ')';
  if (/protected/i.test(m)) return 'A tab of the live sheet is protected — remove the protection (Data → Protect sheets) so the app can update it. (' + m.slice(0, 100) + ')';
  return m.slice(0, 300);
}

/** Every 10 minutes: rewrite only if something changed since the last write (EM_DIRTY: a task change in the app, or new FMS steps). */
function emSyncIfDirty_() {
  if (getSetting_('EM_DIRTY', '1') !== '1') return false;
  writeEmSheets_();
  return true;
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

/** WC / WOT of one system for the sheet: blank = the system does not apply to this person, N/A = no task in the period. */
function emSysCells_(x, k) {
  if ((x.systems || []).indexOf(k) < 0) return ['', ''];
  const s = x.sys[k];
  return [emCell_(s.wc), emCell_(s.wc === 'N/A' ? 'N/A' : s.wot)];
}

/** One row of the main tab, in EM_HEAD order. */
function emRowValues_(x) {
  let v = [x.empId, x.name, x.location, emCell_(x.final), emCell_(x.fms), emCell_(x.delAvg), emCell_(x.assigned), emCell_(x.completed), x.icon || ''];
  EM_HEAD_SYS.forEach(function (k) { v = v.concat(emSysCells_(x, k)); });
  v = v.concat([emCell_(x.clScore), emCell_(x.fmsScore), emCell_(x.onTime), emCell_(x.delayed), emCell_(x.pending)]);
  EM_SYS.filter(function (k) { return EM_HEAD_SYS.indexOf(k) < 0; }).forEach(function (k) { v = v.concat(emSysCells_(x, k)); });
  return v;
}

function emWriteMain_(ss, name, r, live) {
  const sh = emSheet_(ss, name);
  const P = r.period, W = EM_HEAD.length;
  const title = 'EM Score — ' + P.title + ' (' + fmtShortY_(P.from) + ' – ' + fmtShortY_(P.to) + ')' + (live ? '  ·  LIVE from ZV Task Hub' : '');
  const src = r.fms && r.fms.failed.length ? '  ·  FMS sheet not read: ' + r.fms.failed.join(' · ') : '';
  const note = 'Final Score = Checklist 40% + FMS 40% + Delegation 20% (Checklist or FMS missing → the other 80%)  ·  Office Monday–Saturday, Factory Monday–Sunday except Friday  ·  0 = best, −100 = worst  ·  Tasks = Checklist + FMS + Delegation, Completed = done (on time + delayed)  ·  late work (after the planned date / time) is not "on time"  ·  purple EmpID = manually corrected (see "EM Corrections")  ·  updated ' + r.generatedAt + src +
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
    sh.getRange(5, 4, values.length, 3).setNumberFormat('0.00');
    sh.getRange(5, 7, values.length, 2).setNumberFormat('0');
    sh.getRange(5, 10, values.length, 10).setNumberFormat('0.00');
    const bg = [], fc = [];
    values.forEach(function (v, i) {
      if (kinds[i] === 'gap') { bg.push(EM_HEAD.map(function () { return '#DDE7F0'; })); fc.push(EM_HEAD.map(function () { return '#000000'; })); return; }
      const f = v[3];
      const band = typeof f !== 'number' ? '#F5F5F5' : f >= 0 ? '#E8F5E9' : f > -20 ? '#FFF8E1' : '#FFEBEE';
      bg.push(v.map(function (_, j) { return j === 3 ? band : j === 0 && kinds[i] === 'adj' ? '#E1BEE7' : '#FFFFFF'; }));
      fc.push(v.map(function (c, j) { return EM_HEAD_SCORE.indexOf(j) >= 0 && typeof c === 'number' && c < 0 ? '#C62828' : j === 3 && c === 0 ? '#2E7D32' : '#212121'; }));
    });
    body.setBackgrounds(bg);
    body.setFontColors(fc);
    sh.getRange(5, 4, values.length, 1).setFontWeight('bold');
    [80, 180, 115, 90, 90, 95, 95, 95, 70, 85, 85, 75, 75, 75, 75, 75, 75, 90, 90, 90, 90, 75, 75, 75].forEach(function (w, i) { sh.setColumnWidth(i + 1, w); });
  });
}

/** Every period × every person × every system: counts, WC, WOT, score. */
function emWriteDetail_(ss, results) {
  const sh = emSheet_(ss, EM_TABS.detail);
  let head = ['Period', 'From', 'To', 'EmpID', 'Name', 'Location'];
  EM_SYS.forEach(function (k) { const n = EM_SYS_NAME[k]; head = head.concat([n + ' Assigned', n + ' Completed', n + ' On Time', n + ' WC', n + ' WOT', n + ' Score']); });
  head = head.concat(['Checklist Score', 'FMS Score', 'Checklist + FMS (80%)', 'Delegation (20%)', 'Final Score', 'Manual corrections']);
  sh.getRange(1, 1, 1, head.length).setValues([head]);
  const values = [];
  EM_PERIODS.forEach(function (k) {
    const r = results[k];
    r.rows.forEach(function (x) {
      let v = [r.period.title, r.period.from, r.period.to, x.empId, x.name, x.location];
      EM_SYS.forEach(function (k2) {
        const s = x.sys[k2], on = (x.systems || []).indexOf(k2) >= 0;
        v = v.concat(on ? [s.assigned, s.completed, s.onTime, emCell_(s.wc), emCell_(s.wc === 'N/A' ? 'N/A' : s.wot), emCell_(s.score)] : ['', '', '', '', '', '']);
      });
      values.push(v.concat([emCell_(x.clScore), emCell_(x.fmsScore), emCell_(x.fms), emCell_(x.delAvg), emCell_(x.final), (x.adj || []).length || '']));
    });
  });
  if (values.length) sh.getRange(2, 1, values.length, head.length).setValues(values);
  emFmt_(function () {
    sh.getRange(1, 1, 1, head.length).setFontWeight('bold').setBackground('#1E293B').setFontColor('#FFFFFF').setWrap(true);
    sh.setFrozenRows(1);
  });
}

const EM_OLD_ADJ_NOTE = {
  cl: 'Not applied: made when this checklist came from the original dashboard — enter it again if still needed',
  del: 'Not applied: made before week shifts and old-app tasks were counted — enter it again if still needed',
};

function emWriteAdjust_(ss, adj) {
  const sh = emSheet_(ss, EM_TABS.adjust);
  const head = ['Date', 'EmpID', 'Name', 'System', 'Assigned +/−', 'Completed +/−', 'On time +/−', 'Reason', 'Changed at', 'By', 'ID', 'Note'];
  sh.getRange(1, 1, 1, head.length).setValues([head]);
  const vals = adj.slice().sort(function (a, b) { return a.date < b.date ? 1 : -1; }).map(function (a) {
    return [a.date, a.empId, a.name, EM_SYS_NAME[a.sys] || a.sys, a.dA, a.dC, a.dT, a.reason, a.at, a.by, a.id, a.notApplied || ''];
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
    ['HOW EACH SYSTEM IS SCORED  (systems: PC Checklist, D2C FMS, Hiring & Induction, Firing FMS, Sales Rejection FMS, Purchase Rejection FMS, SCOT, CRMS, PMS, Induction FMS, System Creation FMS, Delegation)'],
    ['Work Completion = ROUND(tasks completed ÷ tasks planned × 100 − 100, 2)'],
    ['Work Done On Time = ROUND(tasks done at / before the planned date AND time ÷ tasks completed × 100 − 100, 2)  (N/A when nothing was done)'],
    ['System score = (Work Completion + Work Done On Time) ÷ 2   (an N/A on-time counts as 0, so nothing done = −50)'],
    ['Checklist score = the PC Checklist score · FMS score = AVERAGE of the person’s D2C / Hiring / Firing / Sales Rejection / Purchase Rejection / SCOT / CRMS / PMS / Induction / System Creation scores (the ones with steps in that period)'],
    ['Delegation (20%) = the Delegation system score'],
    ['Delegation: a week-shifted task (REVISE) counts as assigned and NOT done in the week it was due; the new date is scored again. Tasks of the old Delegation app marked done count as done on time on their planned date (the old app kept no completion day).'],
    ['Final Score = Checklist 40% + FMS 40% + Delegation 20%  ·  Checklist + Delegation or FMS + Delegation → 80% / 20%  ·  Checklist + FMS → 50% / 50%  ·  only one part → that one  ·  location Delegation → Delegation only'],
    ['Columns: Final Score · Checklist + FMS (80%) · Delegation (20%) · tasks · Status · then Work Completion (WC) / Work Done On Time (WOT) of every system. Blank = the system does not apply to that person; N/A = no task in the period. Counts of every system: "EM Score Detail".'],
    ['Number of Tasks Assigned = tasks due (Checklist + FMS + Delegation) · Number of Tasks Completed = tasks done · last columns: Checklist Score, FMS Score, On Time, Delayed (done late), Pending (not done)'],
    ['Status: No Tasks · ✓ everything on time · ! some late / not done · ✗ nothing on time'],
    ['0 = best, −100 = worst. N/A = no task in that period.'],
    [''],
    ['WHICH DAYS'],
    ['Monday – Saturday only. A task planned on a Sunday is not counted (D2C steps planned on a Sunday or holiday are moved to the next working day first, as in the D2C sheets).'],
    ['Last Week = Monday – Saturday of the previous week (planned and done before Sunday 00:00). This is the official weekly score; it does not change any more after the week.'],
    ['This Week = Monday – today, live. A task due today counts once it is done. On Monday it becomes "Last Week".'],
    ['This Month = 1st – today, live.'],
    ['Last Month = the whole previous month (1st – last day).'],
    [''],
    ['WHERE THE NUMBERS COME FROM'],
    ['PC Checklist (Office, Factory, ALCO Office, ALCO Factory) + Delegation: this app (every task, every minute).'],
    ['D2C FMS (Veena, Tabassum, Sarika), Hiring & Induction, Firing FMS (Tasneem), Sales / Purchase Rejection FMS (Avishkar): every step of their FMS Google Sheets, read (never changed) every 10 minutes. SCOT: the follow-up calls of the SCOT app (Jennie, Kashmira, the salespeople), read every 10 minutes; for a person whose own Follow-up score SCOT sends, that score is used as it is. CRMS: every order step of the CRMS app, by the person named on the step, read every 10 minutes. Induction FMS (Tasneem) and System Creation FMS (the assigned person; Testing & UAT = the requester): every step of the two apps, read every 10 minutes.'],
    ['Manual corrections are listed in "EM Corrections" with the reason; the EmpID cell of a corrected person is purple.'],
    [''],
    ['Tabs: EM Score (Last Week) · EM Score (This Week) · EM Score (This Month) · EM Score (Last Month) · EM Score Detail · EM Corrections'],
  ];
  sh.getRange(1, 1, lines.length, 1).setValues(lines);
  emFmt_(function () { sh.getRange(1, 1).setFontWeight('bold').setFontSize(14); [4, 16, 23].forEach(function (r) { sh.getRange(r, 1).setFontWeight('bold'); }); sh.setColumnWidth(1, 1100); });
}

/* ------------------------------ commitments ------------------------------ */

/**
 * Every person commits to the EM Score they will reach next week (Old vs New tab). Week = Monday (yyyy-MM-dd) of the
 * committed week, Target = −100 … 0. One row per person and week: committing again changes it. Set by HR / Director
 * now; built so an employee login can set its own later.
 */
function emCommitWeeks_(today) {
  today = today || todayYmd_();
  const monday = addDays_(today, 1 - isoWeekday_(today));
  return { last: addDays_(monday, -7), week: monday, next: addDays_(monday, 7) };
}

function emCommitToClient_(c) {
  return { empId: String(c.EmpID), name: c.Name, week: String(c.Week), target: Number(c.Target), note: String(c.Note || ''), by: String(c.CreatedBy || ''), at: stamp_(c.UpdatedAt || c.CreatedAt) };
}

function api_emCommits(token) {
  requireAdmin_(token);
  const W = emCommitWeeks_();
  const from = addDays_(W.week, -56);
  return { weeks: W, list: readAll_(SHEET.COMMIT).filter(function (c) { return String(c.Week) >= from; }).map(emCommitToClient_) };
}

/** f = {empId, week (a Monday, this week or later), target (−100 … 0), note} · target '' = remove the commitment */
function api_emCommit(token, f) {
  requireAdmin_(token);
  return emSaveCommit_(f, 'App');
}

/** saves (or with target '' removes) one commitment · by = who set it ('App' = HR / Director, 'Employee (name)' = the person) */
function emSaveCommit_(f, by) {
  f = f || {};
  return withLock_(function () {
    const emp = getEmployee_(String(f.empId || ''));
    if (!emp) throw new Error('Person not found — refresh the page and try again.');
    const W = emCommitWeeks_(), week = String(f.week || W.next);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(week) || isoWeekday_(week) !== 1) throw new Error('Choose the Monday of the committed week.');
    if (week < W.week) throw new Error('Only this week or a later week can be committed.');
    const old = readAll_(SHEET.COMMIT).filter(function (c) { return String(c.EmpID) === String(emp.EmpID) && String(c.Week) === week; })[0];
    if (f.target === '' || f.target == null) {
      if (old) { sh_(SHEET.COMMIT).deleteRow(old._row); log_('App', 'EM_COMMIT_DEL', String(emp.EmpID), week); }
      return { removed: true, empId: String(emp.EmpID), week: week };
    }
    const target = Number(f.target);
    if (!isFinite(target) || target < -100 || target > 0) throw new Error('The committed score must be between −100 and 0 (0 = best).');
    const rec = { EmpID: String(emp.EmpID), Name: emp.Name, Week: week, Target: emRound_(target), Note: String(f.note || '').trim().slice(0, 300), UpdatedAt: new Date(), CreatedBy: by || 'App' };   // CreatedBy = who set it last
    if (old) updateObj_(SHEET.COMMIT, old._row, rec);
    else { rec.CreatedAt = new Date(); appendRows_(SHEET.COMMIT, [rec]); }
    log_(by || 'App', 'EM_COMMIT', String(emp.EmpID), week + ' → ' + rec.Target + (rec.Note ? ' · ' + rec.Note : ''));
    return emCommitToClient_(Object.assign({}, old || {}, rec));
  });
}


/**
 * An employee leaves (Employees → Remove, or EM dashboard → Delete):
 *   1. ALL their open work (pending Delegation, pending checklist, recurring checklist tasks) goes to f.toId — required
 *      whenever something is open, so no task is ever left behind or lost;
 *   2. mode 'remove' = set inactive (can be activated again) · mode 'delete' = removed for good from the EM Score,
 *      Employees and every list (decided 9 Dec 2026). Completed tasks always stay as history.
 */
function api_employeeLeaving(token, f) {
  requireAdmin_(token);
  f = f || {};
  const id = String(f.empId || '').trim(), mode = f.mode === 'delete' ? 'delete' : 'remove';
  const reason = String(f.reason || '').trim();
  if (!id) throw new Error('Choose a person.');
  if (mode === 'delete' && reason.length < 3) throw new Error('Please write a reason.');
  return withLock_(function () {
    if (deletedEmpIds_().indexOf(id) >= 0) throw new Error('This person is already deleted.');
    const e = getEmployee_(id);
    if (!e && mode === 'remove') throw new Error('Employee not found.');
    const name = e ? e.Name : id;
    let moved = null;
    const open = openWork_(id);
    if (openWorkCount_(open)) {
      if (!f.toId) throw new Error(name + ' still has ' + open.del + ' pending Delegation task(s), ' + open.cl + ' pending checklist item(s) and ' + open.sch + ' recurring checklist task(s). Choose who takes them over.');
      moved = transferWork_(id, f.toId, (mode === 'delete' ? 'deleted' : 'left') + (reason ? ': ' + reason : ''));
    }
    personIds_(id).forEach(function (x) {   // the second ID of the same person goes too
      const r = getEmployee_(x);
      if (r && isActive_(r)) updateObj_(SHEET.EMP, r._row, { Active: false, UpdatedAt: new Date() });
    });
    const props = PropertiesService.getScriptProperties();
    if (mode === 'delete') props.setProperty('DELETED_EMP_IDS', deletedEmpIds_().concat(personIds_(id).filter(function (x) { return deletedEmpIds_().indexOf(x) < 0; })).join(','));
    props.setProperty('EM_DIRTY', '1');
    log_('App', mode === 'delete' ? 'EMP_DELETE' : 'EMP_LEFT', id, name + (moved ? ' · tasks → ' + moved.to : '') + (reason ? ' · ' + reason.slice(0, 300) : ''));
    return { empId: id, name: name, mode: mode, moved: moved };
  });
}

/** Older name of the EM dashboard delete (no transfer: refused while work is open). */
function api_emDeleteEmployee(token, empId, reason, toId) {
  return api_employeeLeaving(token, { empId: empId, reason: reason, toId: toId, mode: 'delete' });
}

/* =========================================================================
 * SCORE EMAIL — EM Score → a person → "Send Score Email": one fixed template, the period that is open on
 * screen (Last Week / This Week / This Month / Last Month). Every send (and failure) is logged in ScoreEmails.
 * P = period, x = that person's row exactly as the EM Score shows it (computed by the server, never by the browser).
 * ========================================================================= */
const EM_MAIL_COLOR = function (v) { return !emNum_(v) ? '#757575' : v >= -10 ? '#2E7D32' : v >= -25 ? '#F9A825' : v >= -50 ? '#EF6C00' : '#C62828'; };
function emMailFmt_(v) { return emNum_(v) ? (Math.round(v * 100) / 100).toFixed(2) : 'N/A'; }

function emScoreEmail_(P, x, emp) {
  const F = 'font-family:Roboto,Segoe UI,Helvetica,Arial,sans-serif;', org = APP.COMPANY, brand = '#5E35B1';
  const range = fmtShortY_(P.from) + ' – ' + fmtShortY_(P.to);
  const running = P.key === 'week' || P.key === 'month';
  const subject = 'Your EM Score — ' + P.title + ' (' + range + '): ' + emMailFmt_(x.final);
  const chip = function (v, big) {
    return '<span style="' + F + 'display:inline-block;padding:' + (big ? '8px 18px' : '2px 9px') + ';border-radius:' + (big ? '8px' : '10px') + ';background:' + EM_MAIL_COLOR(v) +
      ';color:#fff;font-size:' + (big ? '26px' : '12.5px') + ';font-weight:700;white-space:nowrap">' + emMailFmt_(v) + '</span>';
  };
  const td = 'style="' + F + 'padding:8px 10px;border-bottom:1px solid #EEEEEE;font-size:13px;color:#212121"';
  const tdn = 'style="' + F + 'padding:8px 10px;border-bottom:1px solid #EEEEEE;font-size:13px;color:#212121;text-align:center"';
  const th = function (t, c) { return '<th style="' + F + 'padding:8px 10px;background:#EDE7F6;color:#4527A0;font-size:12px;text-align:' + (c ? 'center' : 'left') + '">' + t + '</th>'; };
  const sysRows = (x.systems || []).map(function (k) {
    const s = x.sys[k] || {}, sc = k === 'cl' ? x.clScore : emNum_(emSysScore_(s)) ? emRound_(emSysScore_(s)) : 'N/A';
    return '<tr><td ' + td + '><b>' + escHtml_(k === 'cl' ? 'Checklist' : EM_SYS_NAME[k] || k) + '</b>' + (k === 'del' ? ' <span style="color:#757575">(20%)</span>' : '') + '</td><td ' + tdn + '>' + (s.assigned || 0) + '</td><td ' + tdn + '>' + (s.completed || 0) +
      '</td><td ' + tdn + '>' + (s.onTime || 0) + '</td><td ' + tdn + '>' + chip(sc) + '</td></tr>';
  }).join('');
  const sysLabel = function (i) { return i.sys === 'cl' ? (i.co === 'alco' ? 'ALCO Checklist' : 'ZV Checklist') : EM_SYS_NAME[i.sys] || i.sys; };
  const bad = (x.items || []).filter(function (i) { return i.status !== 'On time'; }).sort(function (a, b) { return String(a.due).localeCompare(String(b.due)); });
  const shown = bad.slice(0, 40);
  const badRows = shown.map(function (i) {
    const late = i.status !== 'Pending' && i.status !== 'Week shifted';
    return '<tr><td ' + td + '>' + escHtml_(sysLabel(i)) + '</td><td ' + td + '>' + escHtml_(truncate_(String(i.task || ''), 140)) + '</td><td ' + td + ' nowrap>' + fmtShortY_(i.due) + '</td><td ' + td + ' nowrap>' +
      (i.done ? fmtShortY_(i.done) : '—') + '</td><td ' + td + ' nowrap><span style="color:' + (late ? '#EF6C00' : '#C62828') + ';font-weight:600">' + escHtml_(i.status === 'Pending' ? 'Not done' : i.status) + '</span></td></tr>';
  }).join('');
  const total = (x.items || []).length, onTime = total - bad.length;
  const link = empLink_(emp.EmpID);
  const intro = 'We hope you are doing well. Please find below your EM Score for <b>' + escHtml_(P.title) + '</b> (' + range + ').' +
    (running ? ' This period is still running, so the score can change until it ends.' : '');
  const html = '<!doctype html><html><body style="margin:0;padding:0;background:#ECEFF1">' +
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#ECEFF1;padding:24px 10px"><tr><td align="center">' +
    '<table role="presentation" width="640" cellspacing="0" cellpadding="0" style="max-width:640px;width:100%;background:#ffffff;border-radius:8px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,.12)">' +
    emailHeader_(brand, 'EM Score · ' + P.title) +
    '<tr><td style="padding:26px 28px 4px;' + F + 'font-size:16px;color:#212121">Dear <b>' + escHtml_(x.name) + '</b>,</td></tr>' +
    '<tr><td style="padding:6px 28px 14px;' + F + 'font-size:14px;line-height:1.7;color:#424242">' + intro + '</td></tr>' +
    '<tr><td style="padding:0 28px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #E0E0E0;border-left:4px solid ' + EM_MAIL_COLOR(x.final) + ';border-radius:6px"><tr>' +
    '<td style="padding:16px 18px;' + F + '"><div style="font-size:11px;font-weight:700;letter-spacing:.8px;text-transform:uppercase;color:#757575">Final score · ' + escHtml_(P.title) + '</div>' +
    '<div style="margin-top:8px">' + chip(x.final, true) + '</div>' +
    (x.overall ? '<div style="font-size:12.5px;color:#616161;margin-top:8px">Both companies together: <b>' + emMailFmt_(x.overall.final) + '</b></div>' : '') + '</td>' +
    '<td style="padding:16px 18px;' + F + 'font-size:13px;color:#424242;text-align:right;vertical-align:middle">' + total + ' task' + (total === 1 ? '' : 's') + ' due<br><b style="color:#2E7D32">' + onTime + '</b> on time<br><b style="color:#C62828">' + bad.length + '</b> late or not done</td>' +
    '</tr></table></td></tr>' +
    '<tr><td style="padding:12px 28px 0;' + F + 'font-size:12px;color:#757575">The best score is 0.00 — every late or pending task lowers it (down to −100).</td></tr>' +
    (sysRows ? '<tr><td style="padding:18px 28px 0"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #EEEEEE;border-radius:6px;border-collapse:separate">' +
      '<tr>' + th('System') + th('Due', 1) + th('Done', 1) + th('On time', 1) + th('Score', 1) + '</tr>' + sysRows + '</table></td></tr>' : '') +
    (bad.length ? '<tr><td style="padding:22px 28px 6px;' + F + 'font-size:14px;font-weight:700;color:#212121">Late or not done — ' + bad.length + '</td></tr>' +
      '<tr><td style="padding:0 28px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #EEEEEE;border-radius:6px;border-collapse:separate">' +
      '<tr>' + th('System') + th('Task') + th('Due') + th('Done') + th('Result') + '</tr>' + badRows + '</table>' +
      (bad.length > shown.length ? '<div style="' + F + 'font-size:12px;color:#757575;padding-top:6px">… and ' + (bad.length - shown.length) + ' more.</div>' : '') + '</td></tr>'
      : '<tr><td style="padding:20px 28px 0;' + F + 'font-size:14px;color:#2E7D32;font-weight:600">' + (total ? 'Everything was done on time — well done!' : 'No task was due in this period.') + '</td></tr>') +
    (link ? '<tr><td align="center" style="padding:26px 28px 4px"><a href="' + link + '" style="display:inline-block;background:' + brand + ';color:#ffffff;text-decoration:none;' + F + 'font-size:14px;font-weight:600;letter-spacing:.3px;padding:12px 26px;border-radius:6px">Open my tasks &amp; score</a></td></tr>' : '') +
    '<tr><td style="padding:24px 28px 4px;' + F + 'font-size:14px;line-height:1.6;color:#424242">If anything here looks wrong, simply reply to this email and we will check it.<br><br>Warm regards,<br><b>PC Team</b><br><span style="color:#757575">' + escHtml_(org) + '</span></td></tr>' +
    '<tr><td style="padding:16px 28px 22px;' + F + 'font-size:11.5px;line-height:1.6;color:#9E9E9E;border-top:1px solid #EEEEEE">How the score works: each system = (work completed + done on time) ÷ 2. ' +
    'Checklist and FMS make 80% of the final score and Delegation 20%. This email is only for ' + escHtml_(x.name) + '.</td></tr>' +
    '</table></td></tr></table></body></html>';
  let text = 'Dear ' + x.name + ',\n\n' + intro.replace(/<[^>]+>/g, '') + '\n\nFINAL SCORE (' + P.title + '): ' + emMailFmt_(x.final) + (x.overall ? '\nBoth companies together: ' + emMailFmt_(x.overall.final) : '') +
    '\n' + total + ' task(s) due · ' + onTime + ' on time · ' + bad.length + ' late or not done\n';
  (x.systems || []).forEach(function (k) {
    const s = x.sys[k] || {}, sc = k === 'cl' ? x.clScore : emNum_(emSysScore_(s)) ? emRound_(emSysScore_(s)) : 'N/A';
    text += '- ' + (k === 'cl' ? 'Checklist' : EM_SYS_NAME[k] || k) + ': ' + emMailFmt_(sc) + ' (due ' + (s.assigned || 0) + ', done ' + (s.completed || 0) + ', on time ' + (s.onTime || 0) + ')\n';
  });
  if (bad.length) { text += '\nLATE OR NOT DONE\n'; shown.forEach(function (i) { text += '- ' + sysLabel(i) + ': ' + String(i.task || '').replace(/\s+/g, ' ') + ' — due ' + fmtShortY_(i.due) + ' — ' + (i.status === 'Pending' ? 'Not done' : i.status) + '\n'; }); }
  if (link) text += '\nOpen my tasks & score: ' + link + '\n';
  text += '\nIf anything here looks wrong, simply reply to this email.\n\nWarm regards,\nPC Team\n' + org;
  return { subject: subject, html: html, text: text };
}

/** Preview (opts.send false) or send one score email. by = who clicked. Returns { to, subject, html, sent, log }. */
function emScoreMail_(P, x, opts) {
  opts = opts || {};
  if (!x) throw new Error('This person has no EM Score in this period.');
  const emp = getEmployee_(x.empId) || getEmployee_(emPersonId_(x.empId));
  if (!emp) throw new Error('Employee ' + x.empId + ' not found.');
  if (!isEmail_(emp.Email)) throw new Error(emp.Name + ' has no valid email — add it in Employees first.');
  const mail = emScoreEmail_(P, x, emp);
  const test = testMode_();
  const out = { to: emp.Email, testTo: test ? test.to : '', subject: mail.subject, html: mail.html, sent: false };
  if (!opts.send) { out.log = emScoreMailLog_(x.empId); return out; }
  ensureSchema_();
  const row = { SentAt: new Date(), EmpID: String(x.empId), Name: x.name, Email: test ? test.to + ' (test mode)' : emp.Email, Period: P.title, PeriodFrom: P.from, PeriodTo: P.to,
    Final: emNum_(x.final) ? x.final : 'N/A', SentBy: String(opts.by || 'App'), Status: 'Sent', Error: '' };
  try {
    if (MailApp.getRemainingDailyQuota() < 1) throw new Error('Daily email limit reached — try again tomorrow.');
    const o = { to: test ? test.to : emp.Email, subject: (test ? '[TEST → ' + emp.Name + ' <' + emp.Email + '>] ' : '') + mail.subject, htmlBody: mail.html, body: mail.text,
      name: EM_MAIL_FROM, inlineImages: { zvlogo: logoBlob_() } };
    const adminEmail = getSetting_('ADMIN_EMAIL', '');
    if (isEmail_(adminEmail)) o.replyTo = adminEmail;
    MailApp.sendEmail(o);
  } catch (e) {
    row.Status = 'Failed'; row.Error = String(e && e.message || e).slice(0, 300);
  }
  withLock_(function () { appendRows_(SHEET.SCOREMAIL, [row]); });
  log_(row.SentBy, 'EM_SCORE_MAIL', String(x.empId), P.title + ' · ' + row.Status + (row.Error ? ' · ' + row.Error : '') + ' → ' + row.Email);
  if (row.Status !== 'Sent') throw new Error('Email not sent: ' + row.Error);
  out.sent = true; out.to = row.Email; out.log = emScoreMailLog_(x.empId);
  return out;
}

/** "Send score mail to all employees": everyone with a score in this period → { people: [{ empId, name, location, final, email, sentToday, skip }], testTo }.
 *  email '' = no valid address · sentToday = already got this period's score today · skip = director left out of the automatic emails (not ticked at first). */
function emScoreMailAllInfo_(P, rows) {
  const today = todayYmd_(), got = {}, test = testMode_(), skip = DAILY_SKIP;
  let log = [];
  try { log = readAll_(SHEET.SCOREMAIL); } catch (e) { log = []; }
  log.forEach(function (r) {
    if (r.Status === 'Sent' && r.Period === P.title && (ymd_(r.PeriodFrom) || String(r.PeriodFrom)) === P.from && r.SentAt instanceof Date && ymd_(r.SentAt) === today) got[String(r.EmpID)] = true;
  });
  const emps = {};
  getEmployees_().forEach(function (e) { emps[String(e.EmpID)] = e; });
  return {
    testTo: test ? test.to : '',
    people: rows.filter(function (x) { return emNum_(x.final); }).map(function (x) {
      const e = emps[String(x.empId)] || emps[String(emPersonId_(x.empId))];
      return { empId: String(x.empId), name: x.name, location: x.location || '', final: x.final, email: e && isEmail_(e.Email) ? String(e.Email).trim() : '', sentToday: !!got[String(x.empId)], skip: skip.indexOf(String(emPersonId_(x.empId))) >= 0 };
    }).sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); }),
  };
}

/** Score emails sent to a person (newest first). */
function emScoreMailLog_(empId) {
  const ids = [String(empId), String(emPersonId_(empId))];
  let rows = [];
  try { rows = readAll_(SHEET.SCOREMAIL); } catch (e) { return []; }
  return rows.filter(function (r) { return ids.indexOf(String(r.EmpID)) >= 0; })
    .map(function (r) { return { at: stamp_(r.SentAt), period: r.Period, from: ymd_(r.PeriodFrom) || String(r.PeriodFrom), to: ymd_(r.PeriodTo) || String(r.PeriodTo), final: r.Final, email: r.Email, by: r.SentBy, status: r.Status, error: r.Error }; })
    .sort(function (a, b) { return String(b.at).localeCompare(String(a.at)); });
}

/* =========================================================================
 * EM Score → "Mail to Director": one email with the scores of the employees ticked in the popup (15 Dec 2026).
 * The address is kept in the DIRECTOR_EMAIL setting (first: zam@zvsteels.com) and can be changed in the popup.
 * Every send is logged in ScoreEmails with EmpID "DIRECTOR".
 * ========================================================================= */
const EM_DIRECTOR_DEFAULT = 'zam@zvsteels.com';
/** Sender name on the EM Score emails (to employees and to the director) */
const EM_MAIL_FROM = 'PC Team - Shifa';

function emDirectorEmail_(P, rows) {
  const F = 'font-family:Roboto,Segoe UI,Helvetica,Arial,sans-serif;', org = APP.COMPANY, brand = '#5E35B1';
  const range = fmtShortY_(P.from) + ' – ' + fmtShortY_(P.to);
  // each name opens that person's detailed score in the app (sign-in first if needed)
  const base = webAppUrl_();
  const link = function (x) { return base ? base + '?em=' + encodeURIComponent(P.key) + '&emp=' + encodeURIComponent(x.empId) + '&from=' + encodeURIComponent(P.from) : ''; };
  const running = P.key === 'week' || P.key === 'month';
  const scored = rows.filter(function (x) { return emNum_(x.final); });
  const avg = scored.length ? scored.reduce(function (s, x) { return s + x.final; }, 0) / scored.length : 'N/A';
  const perfect = scored.filter(function (x) { return x.final === 0; }).length, weak = scored.filter(function (x) { return x.final < -50; }).length;
  const subject = 'EM Score — ' + P.title + ' (' + range + '): ' + rows.length + ' employee' + (rows.length === 1 ? '' : 's') + ', average ' + emMailFmt_(avg);
  const chip = function (v, big) {
    return '<span style="' + F + 'display:inline-block;padding:' + (big ? '6px 14px' : '2px 8px') + ';border-radius:' + (big ? '8px' : '10px') + ';background:' + EM_MAIL_COLOR(v) +
      ';color:#fff;font-size:' + (big ? '20px' : '12px') + ';font-weight:700;white-space:nowrap">' + emMailFmt_(v) + '</span>';
  };
  const td = function (c) { return 'style="' + F + 'padding:7px 8px;border-bottom:1px solid #EEEEEE;font-size:12.5px;color:#212121' + (c ? ';text-align:center' : '') + '"'; };
  const th = function (t, c) { return '<th style="' + F + 'padding:8px;background:#EDE7F6;color:#4527A0;font-size:11.5px;text-align:' + (c ? 'center' : 'left') + '">' + t + '</th>'; };
  const sorted = rows.slice().sort(function (a, b) {   // worst first, N/A last
    const av = emNum_(a.final) ? a.final : 1, bv = emNum_(b.final) ? b.final : 1;
    return av - bv || String(a.name).localeCompare(String(b.name));
  });
  const body = sorted.map(function (x, i) {
    const u = link(x), nm = '<b>' + escHtml_(x.name) + '</b>';
    return '<tr><td ' + td(1) + '>' + (i + 1) + '</td><td ' + td() + '>' + (u ? '<a href="' + escHtml_(u) + '" style="color:' + brand + ';text-decoration:none">' + nm + ' <span style="font-size:11px;font-weight:400;text-decoration:underline">details ›</span></a>' : nm) +
      '<div style="color:#757575;font-size:11px">' + escHtml_(x.empId) + ' · ' + escHtml_(x.location || '') + '</div></td>' +
      '<td ' + td(1) + '>' + chip(x.final) + '</td><td ' + td(1) + '>' + emMailFmt_(x.clScore) + '</td><td ' + td(1) + '>' + emMailFmt_(x.fmsScore) + '</td><td ' + td(1) + '>' + emMailFmt_(x.delAvg) + '</td>' +
      '<td ' + td(1) + '>' + (x.assigned || 0) + '</td><td ' + td(1) + ' style="color:#2E7D32">' + (x.onTime || 0) + '</td><td ' + td(1) + '>' + (x.delayed || 0) + '</td><td ' + td(1) + '>' + (x.pending || 0) + '</td></tr>';
  }).join('');
  const html = '<!doctype html><html><body style="margin:0;padding:0;background:#ECEFF1">' +
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#ECEFF1;padding:24px 10px"><tr><td align="center">' +
    '<table role="presentation" width="760" cellspacing="0" cellpadding="0" style="max-width:760px;width:100%;background:#ffffff;border-radius:8px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,.12)">' +
    emailHeader_(brand, 'EM Score report · ' + P.title) +
    '<tr><td style="padding:24px 24px 4px;' + F + 'font-size:16px;color:#212121">Dear <b>Sir</b>,</td></tr>' +
    '<tr><td style="padding:6px 24px 14px;' + F + 'font-size:14px;line-height:1.7;color:#424242">Please find below the EM Score of ' + rows.length + ' employee' + (rows.length === 1 ? '' : 's') +
      ' for <b>' + escHtml_(P.title) + '</b> (' + range + '), lowest score first.' + (base ? ' Click a name to see that person\'s detailed score.' : '') + (running ? ' This period is still running, so the scores can change until it ends.' : '') + '</td></tr>' +
    '<tr><td style="padding:0 24px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #E0E0E0;border-radius:6px"><tr>' +
      '<td style="padding:12px 16px;' + F + 'font-size:12px;color:#757575">AVERAGE<div style="margin-top:6px">' + chip(avg, true) + '</div></td>' +
      '<td style="padding:12px 16px;' + F + 'font-size:12px;color:#757575">EMPLOYEES<div style="margin-top:6px;font-size:20px;font-weight:700;color:#212121">' + rows.length + '</div></td>' +
      '<td style="padding:12px 16px;' + F + 'font-size:12px;color:#757575">PERFECT (0.00)<div style="margin-top:6px;font-size:20px;font-weight:700;color:#2E7D32">' + perfect + '</div></td>' +
      '<td style="padding:12px 16px;' + F + 'font-size:12px;color:#757575">BELOW −50<div style="margin-top:6px;font-size:20px;font-weight:700;color:#C62828">' + weak + '</div></td>' +
    '</tr></table></td></tr>' +
    '<tr><td style="padding:16px 24px 0"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #EEEEEE;border-radius:6px;border-collapse:separate">' +
      '<tr>' + th('#', 1) + th('Employee') + th('Final', 1) + th('Checklist', 1) + th('FMS', 1) + th('Delegation', 1) + th('Tasks', 1) + th('On time', 1) + th('Delayed', 1) + th('Pending', 1) + '</tr>' + body + '</table></td></tr>' +
    '<tr><td style="padding:22px 24px 4px;' + F + 'font-size:14px;line-height:1.6;color:#424242">Warm regards,<br><b>PC Team</b><br><span style="color:#757575">' + escHtml_(org) + '</span></td></tr>' +
    '<tr><td style="padding:14px 24px 20px;' + F + 'font-size:11.5px;line-height:1.6;color:#9E9E9E;border-top:1px solid #EEEEEE">0.00 = best, −100 = worst. Final = Checklist 40% + FMS 40% + Delegation 20% (no FMS: Checklist 80%; no Checklist: FMS 80%). N/A = no task due in that system.</td></tr>' +
    '</table></td></tr></table></body></html>';
  let text = 'Dear Sir,\n\nEM Score of ' + rows.length + ' employee(s) for ' + P.title + ' (' + range + '), lowest first.' + (running ? ' This period is still running.' : '') +
    '\nAverage ' + emMailFmt_(avg) + ' · Perfect ' + perfect + ' · Below −50: ' + weak + '\n\n';
  sorted.forEach(function (x, i) {
    text += (i + 1) + '. ' + x.name + ' (' + x.empId + ') — Final ' + emMailFmt_(x.final) + ' · Checklist ' + emMailFmt_(x.clScore) + ' · FMS ' + emMailFmt_(x.fmsScore) + ' · Delegation ' + emMailFmt_(x.delAvg) +
      ' · tasks ' + (x.assigned || 0) + ', on time ' + (x.onTime || 0) + ', delayed ' + (x.delayed || 0) + ', pending ' + (x.pending || 0) + '\n' + (link(x) ? '   Details: ' + link(x) + '\n' : '');
  });
  text += '\nWarm regards,\nPC Team\n' + org;
  return { subject: subject, html: html, text: text, avg: avg };
}

/** Preview (opts.send false) or send the director report. rows = EM Score rows ticked in the popup · opts = { send, by, to }. */
function emDirectorMail_(P, rows, opts) {
  opts = opts || {};
  rows = (rows || []).filter(Boolean);
  const to = String(opts.to || getSetting_('DIRECTOR_EMAIL', EM_DIRECTOR_DEFAULT)).trim();
  const out = { to: to, saved: getSetting_('DIRECTOR_EMAIL', EM_DIRECTOR_DEFAULT), sent: false };
  if (!rows.length) throw new Error('Tick at least one employee.');
  if (!isEmail_(to)) throw new Error('Please enter a valid director email.');
  const mail = emDirectorEmail_(P, rows);
  const test = testMode_();
  out.testTo = test ? test.to : ''; out.subject = mail.subject; out.html = mail.html;
  if (!opts.send) { out.log = emScoreMailLog_('DIRECTOR'); return out; }
  ensureSchema_();
  const row = { SentAt: new Date(), EmpID: 'DIRECTOR', Name: 'Director report · ' + rows.length + ' employee' + (rows.length === 1 ? '' : 's'), Email: test ? test.to + ' (test mode)' : to,
    Period: P.title, PeriodFrom: P.from, PeriodTo: P.to, Final: emNum_(mail.avg) ? emRound_(mail.avg) : 'N/A', SentBy: String(opts.by || 'App'), Status: 'Sent', Error: '' };
  try {
    if (MailApp.getRemainingDailyQuota() < 1) throw new Error('Daily email limit reached — try again tomorrow.');
    const o = { to: test ? test.to : to, subject: (test ? '[TEST → ' + to + '] ' : '') + mail.subject, htmlBody: mail.html, body: mail.text,
      name: EM_MAIL_FROM, inlineImages: { zvlogo: logoBlob_() } };
    const adminEmail = getSetting_('ADMIN_EMAIL', '');
    if (isEmail_(adminEmail)) o.replyTo = adminEmail;
    MailApp.sendEmail(o);
  } catch (e) {
    row.Status = 'Failed'; row.Error = String(e && e.message || e).slice(0, 300);
  }
  withLock_(function () { appendRows_(SHEET.SCOREMAIL, [row]); });
  if (to !== out.saved) { PropertiesService.getScriptProperties().setProperty('DIRECTOR_EMAIL', to); out.saved = to; }   // the address used last is remembered
  log_(row.SentBy, 'EM_DIRECTOR_MAIL', 'DIRECTOR', P.title + ' · ' + rows.length + ' employees · ' + row.Status + (row.Error ? ' · ' + row.Error : '') + ' → ' + row.Email);
  if (row.Status !== 'Sent') throw new Error('Email not sent: ' + row.Error);
  out.sent = true; out.to = row.Email; out.log = emScoreMailLog_('DIRECTOR');
  return out;
}
