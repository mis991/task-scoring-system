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
  const del = readAll_(SHEET.DEL).filter(function (t) { return String(t.EmpID) === String(e.EmpID); });
  const cl = readAll_(SHEET.CL).filter(function (c) { return String(c.EmpID) === String(e.EmpID); });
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
  const who = 'Employee (' + e.Name + ')';
  if (f.type === 'del') return completeDelegation_(f.id, who, f.remarks, f.proof, e.EmpID);
  if (f.type === 'cl') {
    const row = findRow_(SHEET.CL, f.id);
    if (row) {
      const c = getObj_(SHEET.CL, row);
      if (String(c.DueDay) > todayYmd_()) throw new Error('This checklist item is due on ' + fmtNice_(String(c.DueDay)) + ' — you can mark it done from that day.');
    }
    return completeChecklist_(f.id, who, f.remarks, f.proof, e.EmpID);
  }
  throw new Error('Unknown task type.');
}

/** Admin can copy any employee's personal link from Settings → Employees. */
function api_empLink(token, empId) {
  requireAdmin_(token);
  if (!webAppUrl_()) throw new Error('Deploy the web app first (Deploy → New deployment → Web app), then open it once.');
  return empLink_(empId);
}
