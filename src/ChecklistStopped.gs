/**
 * STOPPED CHECKLIST TASKS — rows marked RED in the "Task List" tab of the 4 old checklist sheets (read 4 Dec 2026).
 * Rule (decided 4 Dec 2026): only checklist tasks that are NOT red count. A red task is a stopped task:
 *   - its recurring rule is set to "Ended" (no new items), and
 *   - every item of it, past and future, is set to "Cancelled" with the reason below (out of every list and the EM Score;
 *     "Restore" on an item puts it back).
 * Matched on sheet + checklist name + task + old frequency code, because some tasks exist twice with a different
 * frequency (the red one stopped, the other one still running).
 * Done at setup / reload of the old checklist data, and by running stopRedChecklistTasks (editor or: node cli.js run stopRedChecklistTasks).
 *
 * [sheet prefix ('' Office · 'F-' Factory · 'AO-' ALCO Office · 'AF-' ALCO Factory), checklist name, task, old frequency code]
 */
const CL_STOPPED = [
  ["","Bhagyashri","Daily SO Entry in ERP","D"],
  ["","Bhagyashri","Ai audit checker - GRN,Work order , Gate pass & Invoices","D"],
  ["","Bhagyashri","Billing Dashboard Mistake Reports","D"],
  ["","Bhagyashri","Purchase Bill Sort and TDS Entry","D"],
  ["","Gauri","Email to Sahadev - the PMS report","W"],
  ["","Gauri","daily update on the No RM Sheet","D"],
  ["","Gauri","Share the weekly CRM call transcription report with ZRL sir and mark the relevant team members in CC","W"],
  ["","Gauri","Share the weekly NBD sales call transcription report with ZRL sir and mark the relevant team members in CC","W"],
  ["","Mangesh","Send the No RM Sheet to RKL Sir via Email every day","D"],
  ["","Mustan","2009 income tax followup","M"],
  ["","Novena","OM , Sales EM, Rejection ,CRM Meeting","W"],
  ["","Novena","Follow up every 3 days with Abdur (factory) on the PMS group regarding on non moving FG","W"],
  ["","Ritul","Verification of Sales Order Processing","W"],
  ["","Ritul","Verification & Update of \"SO\"  Master","W"],
  ["","Ritul","SO master check","W"],
  ["","Sachin","Weekly O/S to Sales person","W"],
  ["","Sachin","Outstanding Vendor List","W"],
  ["","Sachin","CRM performance Score Meeting","W"],
  ["","Sachin","KYC/ Buyers Contract Meeting","W"],
  ["","Sachin","Run Steel Prompt Share with ZRL & Sales Team","M"],
  ["","Sachin","Existing customers KYC pending","W"],
  ["","Sachin","Credit Limit and OS ageing","W"],
  ["","Sachin","Identify Low GP customers","M"],
  ["","Shaikh","2009 income tax followup","W"],
  ["","Tasneem","Month HR Training Session (Mumbai)","M"],
  ["","Tasneem","Month HR Training Session (Taloja)","M"],
  ["","Tushar","Auction - Check Auction Portal JSW","D"],
  ["","Tushar","Auction - Check Auction Portal AMNS","D"],
  ["","Tushar","Auction - Check Auction Portal Tata","D"],
  ["","Tushar","Auction - Check Auction Portal POSCO","D"],
  ["","Tushar","Auction - Check Auction Portal Other","D"],
  ["","Tushar","Billing Dashboard Mistake Reports","D"],
  ["","Tushar","D2C FMS Step 1 (Bill Checking)","D"],
  ["","Sarika","Non Moving Fg&Rm","D"],
  ["","Sarika","Reco Leadger For Trade Parties","M"],
  ["","Dhiraj Gaud","Coordinate with the Accounts Team for ledger reconciliation and resolution of outstanding differences.","W"],
  ["","Dhiraj Gaud","Review customers' payment trends and recommend changes to credit terms where necessary.","M"],
  ["","Dhiraj Gaud","Identify and evaluate customers suitable for Bill Discounting / Supply Chain Finance based on payment behaviour, credit profile, and transaction volume to improve the company's cash flow and optimize working capital.","M"],
  ["","Dhiraj Gaud","Coordinate and share the required documents for TCI Audit and ensure timely submission of all audit-related information.","Y"],
  ["","Dhiraj Gaud","Update and maintain the CRM Manual, ensuring that credit policies, procedures, customer information, and process changes are accurately documented and kept up to date.","Y"],
  ["","Hiten","To prepare the AMNS customer sales summary in pivot table format.","M"],
  ["","Avishkar","Conduct training with the labour team (ZV)","W"],
  ["","Sachin","Plan the Year (discount structure)","M"],
  ["","Novena","Share the S-30 meeting highlights with ZRL Sir","D"],
  ["","Rashida","Gstr1 Reconciliation-Alco Llp","M"],
  ["","Rashida","Gstr3B Reconciliation-Alco Llp","M"],
  ["","Dhiraj Gaud","Weekly Credit Limit Review-\nA. List of customer who have reached their credit limit crossed their overdue date\nB. List of Customer who are not no the credit limit","W"],
  ["","Dhiraj Gaud","Reports to tata AIG & Origin","M"],
  ["","Novena","Review the Non-Moving / Aging Allocated RM Report and update ZRL Sir.","M"],
  ["","Novena","Review the Non-Moving / Aging Allocated RM Report and update ZRL Sir.","M"],
  ["","Hiten","Stock Movement Reconciliation ERP Vs Tally","D"],
  ["","Hiten","Verification of API Tally posting from ERP (GRN+Plant Trf + Gate Pass)","D"],
  ["","Novena","Share ZRL Sir’s HDFC credit card statement PDF on WhatsApp","M"],
  ["","Novena","Share ZRL Sir’s HDFC credit card statement PDF on WhatsApp every month","M"],
  ["F-","Sahadev Sharma","factory expenses","F"],
  ["F-","Sunil","Zameer sir wants a daily WhatsApp update on dispatch: ZV, Alco, and Others (total)","D"],
  ["F-","Sunil","Zameer sir wants a daily WhatsApp update on PDN (production data entry in Tally): ZV, Alco, and Others (total).","D"],
  ["F-","Sunil","pf factor checkning (factory task)","D"],
  ["F-","Sahadev Sharma","Factory Expenses","M"],
  ["AO-","Tasneem","Provide Attendance data to employees","E1st"],
  ["AF-","Vijay Patil","Factory housekeeping & dusting (factory task)","F"],
  ["AF-","Vijay Patil","Gutter cleaning and drain maintenance (factory task)","E1st"],
  ["AF-","Vijay Patil","Factory expense sheet preparation and send (factory task)","M"],
  ["AF-","Vijay Patil","Monthly expense of company vechile sheet (factory task)","M"],
  ["AF-","Vijay Patil","To share the truck details data (Omkar)","M"],
];

const CL_STOPPED_REASON = 'Stopped task (red in the old checklist Task List)';

function clStopKey_(prefix, name, task, code) {
  const n = function (s) { return String(s == null ? '' : s).toLowerCase().replace(/\s+/g, ' ').trim(); };
  return [n(prefix), n(name), n(task), n(code)].join('|');
}

function clStoppedSet_() {
  const set = {};
  CL_STOPPED.forEach(function (t) { set[clStopKey_(t[0], t[1], t[2], t[3])] = true; });
  return set;
}

/** Seed: is this old-sheet task one of the red (stopped) ones? */
function clIsStopped_(prefix, name, task, code) {
  return !!clStoppedSet_()[clStopKey_(prefix, name, task, code)];
}

/** Editor / CLI: applies the rule to the data now. Safe to run again (already stopped tasks are left as they are). */
function stopRedChecklistTasks() {
  const r = withLock_(stopRedChecklist_);
  Logger.log(JSON.stringify(r));
  return r;
}

/**
 * Ends the recurring rules of the red tasks and cancels all their items. A rule's sheet is known from its items' Task IDs
 * ("F-…" Factory, "AO-…" ALCO Office, "AF-…" ALCO Factory, a number = Office); its old frequency code from its Notes ("(code M)").
 */
function stopRedChecklist_() {
  const set = clStoppedSet_(), now = new Date();
  const cl = readAll_(SHEET.CL), prefix = {};
  cl.forEach(function (c) {
    const m = /^(F|AO|AF)-/.exec(String(c['Task ID'])), sid = String(c.ScheduleID);
    if (sid && m) prefix[sid] = m[1] + '-';
  });
  const stopped = {};
  let ended = 0;
  readAll_(SHEET.SCH).forEach(function (s) {
    const sid = String(s.ScheduleID), m = /\(code ([^)]+)\)/.exec(String(s.Notes || ''));
    if (!set[clStopKey_(prefix[sid] || '', s.Name, s.Task, m ? m[1] : s.Freq)]) return;
    stopped[sid] = true;
    if (String(s.Active) === 'Ended' || String(s.Active) === 'Deleted') return;
    updateObj_(SHEET.SCH, s._row, { Active: 'Ended', UpdatedAt: now, Notes: (s.Notes ? s.Notes + ' · ' : '') + CL_STOPPED_REASON });
    ended++;
  });
  let cancelled = 0;
  cl.forEach(function (c) {
    if (!stopped[String(c.ScheduleID)] || ['Pending', 'Completed', 'Not Done'].indexOf(String(c.Status)) < 0) return;
    updateObj_(SHEET.CL, c._row, { Status: 'Cancelled', PrevStatus: c.Status, DeletedAt: now, DeletedReason: CL_STOPPED_REASON });
    cancelled++;
  });
  const r = { redTasks: CL_STOPPED.length, rulesFound: Object.keys(stopped).length, rulesEnded: ended, itemsCancelled: cancelled };
  if (ended || cancelled) {
    PropertiesService.getScriptProperties().setProperty('EM_DIRTY', '1');
    log_('App', 'CL_STOP_RED', '', JSON.stringify(r));
  }
  return r;
}
