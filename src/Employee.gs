/**
 * EMPLOYEE SELF-SERVICE — opened from the personal link in every email
 * (…/exec?u=ID-5&k=<signed key>). No login; the key is an HMAC of the EmpID,
 * so it can't be guessed or changed to see someone else's tasks.
 */

function verifyEmp_(empId, key) {
  if (!empId || !key || !safeEq_(empKey_(String(empId)), String(key))) throw new Error('This link is not valid. Please use the latest link from your email.');
  const e = getEmployee_(empId);
  if (!e || !isActive_(e)) throw new Error('Your profile is not active. Please contact the admin.');
  return e;
}

function api_emp_get(empId, key) {
  const e = verifyEmp_(empId, key);
  const today = todayYmd_();
  const recentCut = addDays_(today, -14);
  // both records of a person (ZV + ALCO), like the emails and the signed-in workspace (29 Dec 2026)
  const mine = function (x) { return samePerson_(x.EmpID, e.EmpID); };
  const del = readAll_(SHEET.DEL).filter(mine);
  const cl = readAll_(SHEET.CL).filter(mine);
  return {
    today: today,
    org: getSetting_('ORG_NAME', APP.ORG),
    me: { name: e.Name, empId: String(e.EmpID), dept: e.Department || '' },
    delegation: del.filter(function (t) { return t.Status === 'Pending'; }).map(delToClient_)
      .sort(function (a, b) { return a.planned.localeCompare(b.planned); }),
    checklist: cl.filter(function (c) { return c.Status === 'Pending'; }).map(clToClient_)
      .sort(function (a, b) { return a.due.localeCompare(b.due); }),
    doneRecent: del.filter(function (t) { return t.Status === 'Completed' && ymd_(t.CompletedAt) >= recentCut; }).map(delToClient_)
      .concat(cl.filter(function (c) { return c.Status === 'Completed' && ymd_(c.Actual) >= recentCut; }).map(function (c) {
        const o = clToClient_(c); o.kind = 'cl'; return o;
      })),
  };
}

/** f = { type:'del'|'cl', id, remarks, proof } */
function api_emp_done(empId, key, f) {
  const e = verifyEmp_(empId, key);
  return employeeDone_(e, f);
}

/** true when a task row belongs to this person — also under their second ID (EM_SAME_PERSON, e.g. an ALCO checklist ID) */
function samePerson_(a, b) { return String(emPersonId_(a)) === String(emPersonId_(b)); }

function employeeDone_(e, f) {
  const who = 'Employee (' + e.Name + ')';
  // Delegation tasks are marked done only from the admin app (HR / Director), never by the employee — decided 15 Dec 2026
  if (f.type === 'del') throw new Error('Delegation tasks are marked done by HR. Please send your proof to HR once the task is finished.');
  if (f.type === 'cl') {
    const row = findRow_(SHEET.CL, f.id);
    let owner = String(e.EmpID);
    if (row) {
      const c = getObj_(SHEET.CL, row);
      if (!samePerson_(c.EmpID, e.EmpID)) throw new Error('This task is not assigned to you.');
      owner = String(c.EmpID);
      const due = employeeChecklistDue_(c);
      if (!due) throw new Error('This checklist item has no valid due date. Please contact your manager.');
      if (due > todayYmd_()) throw new Error('This checklist item is due on ' + fmtNice_(due) + ' — you can mark it done from that day.');
    }
    // the employee answers "Proof? Yes / No" (15 Dec 2026): Yes → a file is required · No → done without one · shown after the task on the dashboard
    const choice = String(f.proofChoice || '');
    if (choice !== 'Yes' && choice !== 'No') throw new Error('Please choose Proof: Yes or No.');
    const hasFile = !!(f.proof && f.proof.data);
    if (choice === 'Yes' && !hasFile) throw new Error('You chose Proof: Yes — please attach the proof (a photo, screenshot or PDF).');
    return completeChecklist_(f.id, who, f.remarks, choice === 'Yes' ? f.proof : null, owner, choice);
  }
  throw new Error('Unknown task type.');
}

function employeeChecklistDue_(row) {
  const due = String(row.DueDay || '');
  return /^\d{4}-\d{2}-\d{2}$/.test(due) ? due : ymd_(row.Planned);
}

function helpDeskDepartments_(company) {
  const alco = company === 'ALCO';
  const roster = Object.values(CHECKLIST_ROSTER.companies[alco ? 'Alco' : 'ZV']);
  const fromEmployees = getEmployees_().filter(e => {
    const context = String(e.Location || '') + ' ' + String(e.Department || '');
    return /\balco\b/i.test(context) === alco;
  }).map(e => e.Department);
  const fromSchedules = readAll_(SHEET.SCH).filter(s => /^ALCO-/.test(s.ScheduleID) === alco).map(s => s.Department);
  const departments = roster.concat(fromEmployees, fromSchedules);
  const distinct = new Map();
  departments.forEach(value => {
    const name = String(value || '').trim();
    if (name && !distinct.has(name.toLowerCase())) distinct.set(name.toLowerCase(), name);
  });
  return Array.from(distinct.values()).sort((a,b) => a.localeCompare(b));
}

function employeeWorkspace_(empId, action, input, reference) {
  const e = getEmployee_(String(empId));
  if (!e || !isActive_(e)) throw new Error('Your employee profile is not active. Contact your manager.');
  const owns = row => samePerson_(row.EmpID, e.EmpID);   // both IDs of a person listed twice (ZV + ALCO)
  const today = todayYmd_();
  if (action === 'done') {
    employeeDone_(e, { type: input.type, id: String(input.id || ''), remarks: String(input.remarks || '').slice(0, 1000), proof: input.proof || null, proofChoice: String(input.proofChoice || '') });
    return { saved: true };
  }
  const scoreOf = (period, ref) => {
    const report = emCompute_(period, {});
    const useReference = ref && ref.period.from === report.period.from && ref.period.to === report.period.to;
    const owner = String(emPersonId_(e.EmpID));
    const found = (useReference ? ref.rows : report.rows).find(r => String(r.empId) === owner);
    const row = found && useReference ? applyEmScoreExclusions_(JSON.parse(JSON.stringify(found))) : found;
    return { period: report.period, score: row ? {
      final: row.final, delegation: row.delAvg, checklist: row.clScore, fms: row.fmsScore,
      assigned: row.assigned, completed: row.completed, onTime: row.onTime,
    } : null };
  };
  if (action === 'score') return scoreOf(input.period, reference);
  if (action === 'commits' || action === 'commit') {
    // the person's own commitment for next week (same as Old vs New → Scores & commitments); reference = saved reports by period
    const W = emCommitWeeks_(), owner = String(emPersonId_(e.EmpID));
    if (action === 'commit') {
      const t = input.target;
      if (t === '' || t == null || !isFinite(Number(t))) throw new Error('Enter the score you commit to, between −100 and 0.');
      emSaveCommit_({ empId: owner, week: W.next, target: Number(t), note: input.note }, 'Employee (' + e.Name + ')');
    }
    const mine = readAll_(SHEET.COMMIT).filter(c => String(c.EmpID) === owner);
    const at = w => { const c = mine.find(x => String(x.Week) === w); return c ? emCommitToClient_(c) : null; };
    const last = scoreOf('last', reference && reference.last), week = scoreOf('week', null);
    return { weeks: W, last: last.score ? last.score.final : null, week: week.score ? week.score.final : null, target: at(W.week), next: at(W.next) };
  }
  const checklist = readAll_(SHEET.CL);
  const alco = new Set(checklist.filter(c => /^A[OF]-/.test(String(c['Task ID']))).map(c => c.ScheduleID));
  const visible = row => row.Status === 'Pending' || row.Status === 'Completed';
  const delegation = readAll_(SHEET.DEL).filter(t => owns(t) && (visible(t) || t.Status === 'On Hold')).map(t => ({
    id: String(t.TaskID), type: 'del', source: 'Delegation', task: t.Task, due: ymd_(t.PlannedDate),
    done: t.Status === 'Completed', completed: ymd_(t.CompletedAt), canComplete: false,   // only HR / Director mark Delegation done (admin app)
    held: t.Status === 'On Hold', holdReason: t.Status === 'On Hold' ? String(t.HoldReason || '') : '',
  }));
  const items = checklist.filter(t => owns(t) && visible(t)).map(t => {
    const due = employeeChecklistDue_(t);
    return {
      id: String(t['Task ID']), type: 'cl', source: alco.has(t.ScheduleID) || /^ALCO-/.test(t.ScheduleID) ? 'ALCO Checklist' : 'ZV Checklist',
      task: t.Task, due, done: t.Status === 'Completed', completed: ymd_(t.Actual),
      canComplete: t.Status === 'Pending' && !!due && due <= today,
    };
  });
  const fms = readAll_(SHEET.FMS).filter(owns).map(t => ({
    id: String(t.Key), type: 'fms', source: 'FMS', task: t.Step || 'FMS task', due: ymd_(t.Planned),
    done: !!t.Actual, completed: ymd_(t.Actual), canComplete: false,
  }));
  return { today, name: e.Name, department: e.Department || '', tasks: delegation.concat(items, fms) };
}

/** Admin can copy any employee's personal link from Settings → Employees. */
function api_empLink(token, empId) {
  requireAdmin_(token);
  if (!webAppUrl_()) throw new Error('Deploy the web app first (Deploy → New deployment → Web app), then open it once.');
  return empLink_(empId);
}
