/**
 * DELEGATION — one-off tasks given from the app.
 *
 * Status life-cycle (identical words to the old sheet so scoring keeps working):
 *   Pending ──Done──► Completed            (CompletedAt = click time, OnTime, DelayDays, proof)
 *   Pending ──Revise─► Week Shifted  +  NEW row "Pending" with the new date (RevisionNo + 1)
 *   Pending/Completed ──Delete─► Cancelled (ignored by scoring; PrevStatus + reason kept → Restore)
 *   Completed ──Reopen─► Pending            (admin correction)
 *   Pending ──Hold─► On Hold ──Resume─► Pending (new planned date)   (genuine issue: out of the EM Score, no emails while held)
 * Completed / shifted / cancelled tasks disappear from all pending screens automatically,
 * but stay in the sheet forever for scoring and audit.
 */

function delToClient_(t) {
  return {
    id: String(t.TaskID), empId: String(t.EmpID), name: t.Name, phone: String(t.Phone || ''), email: t.Email,
    task: t.Task, planned: ymd_(t.PlannedDate), status: t.Status, rev: Number(t.RevisionNo || 0),
    root: String(t.RootTaskID || ''), parent: String(t.ParentTaskID || ''), reason: t.RevisionReason || '',
    created: stamp_(t.CreatedAt), createdBy: t.CreatedBy || '', reminded: stamp_(t.ReminderSentAt),
    completed: stamp_(t.CompletedAt), completedBy: t.CompletedBy || '', onTime: t.OnTime || '',
    delay: t.DelayDays === '' ? '' : Number(t.DelayDays), proof: t.ProofURL || '', remarks: t.Remarks || '',
    deleted: stamp_(t.DeletedAt), deletedReason: t.DeletedReason || '', prevStatus: t.PrevStatus || '',
    held: stamp_(t.HeldAt), holdReason: t.HoldReason || '',
    old: t.OldName ? { name: t.OldName, first: ymd_(t.FirstDate), r1: ymd_(t.Revision1), r2: ymd_(t.Revision2), total: String(t.TotalRevisions === '' || t.TotalRevisions == null ? '' : t.TotalRevisions) } : null,
  };
}

function newDelegationIds_(n) {
  const used = {};
  const s = sh_(SHEET.DEL);
  if (s.getLastRow() > 1) s.getRange(2, 1, s.getLastRow() - 1, 1).getValues().forEach(function (r) { used[r[0]] = 1; });
  const out = [];
  while (out.length < n) {
    const id = randomId_(7);
    if (!used[id]) { used[id] = 1; out.push(id); }
  }
  return out;
}

/** f = { empId, task, plannedDate:'yyyy-MM-dd', bulk:boolean } */
function api_addDelegation(token, f) {
  requireAdmin_(token);
  return withLock_(function () {
    const emp = getEmployee_(f.empId);
    if (!emp || !isActive_(emp)) throw new Error('Please select a valid, active employee.');
    if (!isEmail_(emp.Email)) throw new Error(emp.Name + ' has no valid email. Add it in Settings → Employees first.');
    const plannedYmd = String(f.plannedDate || '');
    const planned = parseYmd_(plannedYmd);
    if (plannedYmd < todayYmd_()) throw new Error('Planned date cannot be in the past.');
    const raw = String(f.task || '').trim();
    const tasks = f.bulk ? raw.split(/\r?\n/).map(function (s) { return s.replace(/^\s*[-•*\d.)]+\s*/, '').trim(); }).filter(Boolean) : [raw];
    if (!tasks.length || !tasks[0]) throw new Error('Task description is required.');
    if (tasks.length > 50) throw new Error('Maximum 50 tasks at once.');
    tasks.forEach(function (t) { if (t.length > 3000) throw new Error('A task is too long (max 3000 characters).'); });

    const ids = newDelegationIds_(tasks.length);
    const now = new Date();
    const rows = tasks.map(function (t, i) {
      return {
        TaskID: ids[i], EmpID: emp.EmpID, Name: emp.Name, DelegationName: emp.DelegationName || emp.Name,
        Phone: emp.Phone, Email: emp.Email, Task: t, PlannedDate: planned, Status: 'Pending',
        RevisionNo: 0, RootTaskID: ids[i], ParentTaskID: '', CreatedAt: now, CreatedBy: 'App',
      };
    });
    appendRows_(SHEET.DEL, rows);
    if (autoMail_()) enqueue_(rows.map(function (r) {   // Automail OFF → no automatic email (manual buttons only)
      return { emp: emp, kind: 'DEL_ASSIGN', ref: r.TaskID, payload: { task: r.Task, due: plannedYmd } };
    }));
    log_('App', 'DEL_ADD', ids.join(','), emp.Name + ' · due ' + plannedYmd);
    return { ok: true, ids: ids, count: ids.length };
  });
}

/** Shared by the app + employee page. proof = {name, mime, data(base64)} or null. */
function completeDelegation_(taskId, by, remarks, proof, mustBeEmpId) {
  // validate first (no lock) so slow proof upload doesn't block others
  let row = findRow_(SHEET.DEL, taskId);
  if (!row) throw new Error('Task not found.');
  let t = getObj_(SHEET.DEL, row);
  if (mustBeEmpId && String(t.EmpID) !== String(mustBeEmpId)) throw new Error('This task is not assigned to you.');
  if (t.Status === 'Completed') return delToClient_(t);   // a second click (the first one was slow) → already done, no error
  if (t.Status !== 'Pending') throw new Error('This task is already ' + t.Status + '.');
  const proofFile = proof ? saveProof_(proof, 'DEL-' + taskId, t.Name) : null;

  return withLock_(function () {
    row = findRow_(SHEET.DEL, taskId);
    t = getObj_(SHEET.DEL, row);
    if (t.Status !== 'Pending') {
      if (proofFile) proofFile.setTrashed(true);
      if (t.Status === 'Completed') return delToClient_(t);
      throw new Error('This task was already marked ' + t.Status + '.');
    }
    const now = new Date();
    const delay = daysBetween_(t.PlannedDate, now);
    updateObj_(SHEET.DEL, row, {
      Status: 'Completed', CompletedAt: now, CompletedBy: by, OnTime: delay <= 0 ? 'Yes' : 'No',
      DelayDays: Math.max(0, delay), ProofURL: proofFile ? proofFile.getUrl() : '', Remarks: String(remarks || '').slice(0, 1000),
    });
    log_(by, 'DEL_DONE', taskId, (delay <= 0 ? 'on time' : delay + ' day(s) late') + (proofFile ? ' · proof' : ''));
    return delToClient_(getObj_(SHEET.DEL, row));
  });
}

function api_completeDelegation(token, f) {
  requireAdmin_(token);
  return completeDelegation_(f.taskId, 'App', f.remarks, f.proof, null);
}

/** f = { taskId, newDate:'yyyy-MM-dd', reason } */
function api_reviseDelegation(token, f) {
  requireAdmin_(token);
  return withLock_(function () {
    const row = findRow_(SHEET.DEL, f.taskId);
    if (!row) throw new Error('Task not found.');
    const t = getObj_(SHEET.DEL, row);
    if (t.Status !== 'Pending') throw new Error('Only pending tasks can be revised (this one is ' + t.Status + ').');
    const newYmd = String(f.newDate || '');
    const newDate = parseYmd_(newYmd);
    if (newYmd < todayYmd_()) throw new Error('New date cannot be in the past.');
    if (newYmd === ymd_(t.PlannedDate)) throw new Error('Pick a date different from the current planned date.');
    const emp = getEmployee_(t.EmpID) || {};
    const reason = String(f.reason || '').trim().slice(0, 500);

    updateObj_(SHEET.DEL, row, { Status: 'Week Shifted', RevisionReason: reason });
    const id = newDelegationIds_(1)[0];
    const rec = {
      TaskID: id, EmpID: t.EmpID, Name: emp.Name || t.Name, DelegationName: emp.DelegationName || t.DelegationName,
      Phone: emp.Phone || t.Phone, Email: emp.Email || t.Email, Task: t.Task, PlannedDate: newDate, Status: 'Pending',
      RevisionNo: Number(t.RevisionNo || 0) + 1, RootTaskID: t.RootTaskID || t.TaskID, ParentTaskID: t.TaskID,
      RevisionReason: reason, CreatedAt: new Date(), CreatedBy: 'App (Revise)',
    };
    appendRows_(SHEET.DEL, [rec]);
    if (emp.EmpID && autoMail_()) enqueue_([{ emp: emp, kind: 'DEL_REVISE', ref: id, payload: { task: t.Task, due: newYmd, oldDue: ymd_(t.PlannedDate), reason: reason } }]);
    log_('App', 'DEL_REVISE', t.TaskID + '→' + id, ymd_(t.PlannedDate) + ' → ' + newYmd + (reason ? ' · ' + reason : ''));
    return { ok: true, newId: id };
  });
}

/**
 * Edit a task (correction).
 *   Pending   → task text, doer, planned date (not in the past). Use "Revise" to postpone with history.
 *   Completed → task text, doer, planned date and completed date (on time / days late recalculated) — a reason is required,
 *               because it changes the EM Score.
 * f = { taskId, task, empId, plannedDate, completedDate?, reason? }
 */
function api_editDelegation(token, f) {
  requireAdmin_(token);
  return withLock_(function () {
    const row = findRow_(SHEET.DEL, f.taskId);
    if (!row) throw new Error('Task not found.');
    const t = getObj_(SHEET.DEL, row);
    if (t.Status !== 'Pending' && t.Status !== 'Completed') throw new Error('This task is ' + t.Status + ' — it cannot be edited' + (t.Status === 'Cancelled' ? ' (restore it first).' : t.Status === 'On Hold' ? ' (resume it first).' : '.'));
    const done = t.Status === 'Completed';
    const task = String(f.task || '').trim();
    if (!task) throw new Error('Task description is required.');
    if (task.length > 3000) throw new Error('Task is too long (max 3000 characters).');
    const emp = getEmployee_(f.empId || t.EmpID);
    if (!emp) throw new Error('Please select a valid employee.');
    const empChanged = String(emp.EmpID) !== String(t.EmpID);
    if (empChanged && !isActive_(emp)) throw new Error(emp.Name + ' is inactive — choose an active employee.');
    if (!done && !isEmail_(emp.Email)) throw new Error(emp.Name + ' has no valid email. Add it in Employees first.');
    const newYmd = String(f.plannedDate || ymd_(t.PlannedDate));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(newYmd)) throw new Error('Planned date is not valid.');
    const dateChanged = newYmd !== ymd_(t.PlannedDate);
    if (!done && dateChanged && newYmd < todayYmd_()) throw new Error('Planned date cannot be in the past.');
    const patch = { Task: task, PlannedDate: parseYmd_(newYmd), EmpID: emp.EmpID, Name: emp.Name, DelegationName: emp.DelegationName || emp.Name, Phone: emp.Phone, Email: emp.Email };
    let note = '';
    if (done && !ymd_(t.CompletedAt) && !f.completedDate) {
      // done in the OLD system, which kept no completion date: text / person / date can be corrected, no score data to change
      const reason = String(f.reason || '').trim();
      if (reason) patch.Remarks = (t.Remarks ? t.Remarks + ' | ' : '') + 'Edited ' + stamp_(new Date()) + ': ' + reason.slice(0, 300);
      note = reason ? 'reason: ' + reason + ' · ' : '';
    } else if (done) {
      const oldDone = ymd_(t.CompletedAt);
      const doneYmd = String(f.completedDate || oldDone);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(doneYmd)) throw new Error('Completed date is not valid.');
      if (doneYmd > todayYmd_()) throw new Error('Completed date cannot be in the future.');
      const scoreChange = dateChanged || doneYmd !== oldDone || empChanged;
      const reason = String(f.reason || '').trim();
      if (scoreChange && reason.length < 3) throw new Error('Please write a reason — this change affects the EM Score.');
      if (doneYmd !== oldDone) {
        // keep the original time of day when only the date is corrected
        const keep = t.CompletedAt instanceof Date ? Utilities.formatDate(t.CompletedAt, APP.TZ, 'HH:mm') : '18:00';
        patch.CompletedAt = parseYmd_(doneYmd, keep);
      }
      const delay = dayNum_(doneYmd) - dayNum_(newYmd);
      patch.OnTime = delay <= 0 ? 'Yes' : 'No';
      patch.DelayDays = Math.max(0, delay);
      if (scoreChange) patch.Remarks = (t.Remarks ? t.Remarks + ' | ' : '') + 'Edited ' + stamp_(new Date()) + ': ' + reason.slice(0, 300);
      note = (doneYmd !== oldDone ? 'done ' + oldDone + ' → ' + doneYmd + ' · ' : '') + (reason ? 'reason: ' + reason + ' · ' : '');
    } else if (dateChanged || empChanged) patch.ReminderSentAt = '';   // the 2-day reminder is recalculated for the new date / person
    updateObj_(SHEET.DEL, row, patch);
    if (!done && (empChanged || dateChanged) && autoMail_()) enqueue_([{ emp: emp, kind: 'DEL_ASSIGN', ref: t.TaskID, payload: { task: task, due: newYmd } }]);
    log_('App', 'DEL_EDIT', t.TaskID, (empChanged ? t.Name + ' → ' + emp.Name + ' · ' : '') + (dateChanged ? ymd_(t.PlannedDate) + ' → ' + newYmd + ' · ' : '') + note + task.slice(0, 80));
    return delToClient_(getObj_(SHEET.DEL, row));
  });
}

function api_reopenDelegation(token, taskId) {
  requireAdmin_(token);
  return withLock_(function () {
    const row = findRow_(SHEET.DEL, taskId);
    if (!row) throw new Error('Task not found.');
    const t = getObj_(SHEET.DEL, row);
    if (t.Status !== 'Completed') throw new Error('Only completed tasks can be reopened.');
    updateObj_(SHEET.DEL, row, { Status: 'Pending', CompletedAt: '', CompletedBy: '', OnTime: '', DelayDays: '', Remarks: (t.Remarks ? t.Remarks + ' | ' : '') + 'Reopened ' + stamp_(new Date()) });
    log_('App', 'DEL_REOPEN', taskId, '');
    return true;
  });
}

/**
 * Hold = Status "On Hold" (HR, for a genuine issue). While held the task is NOT in the EM Score (any week),
 * gets no reminder emails and cannot be marked done; it shows in its own "On Hold" list. A reason is required.
 */
function api_holdDelegation(token, taskIds, reason) {
  requireAdmin_(token);
  const ids = (Array.isArray(taskIds) ? taskIds : [taskIds]).map(String).filter(function (v, i, a) { return v && a.indexOf(v) === i; });
  if (!ids.length) throw new Error('No task selected.');
  if (ids.length > 500) throw new Error('Maximum 500 tasks at once.');
  reason = String(reason || '').trim().slice(0, 300);
  if (reason.length < 3) throw new Error('Please write why the task is put on hold.');
  return withLock_(function () {
    const rows = {};
    readAll_(SHEET.DEL).forEach(function (t) { rows[String(t.TaskID)] = t; });
    ids.forEach(function (id) {
      const t = rows[id];
      if (!t) throw new Error('Task ' + id + ' not found.');
      if (t.Status !== 'Pending') throw new Error('"' + String(t.Task).slice(0, 40) + '" is ' + t.Status + ' — only pending tasks can be put on hold.');
    });
    const now = new Date();
    ids.forEach(function (id) { updateObj_(SHEET.DEL, rows[id]._row, { Status: 'On Hold', HeldAt: now, HoldReason: reason }); });
    log_('App', 'DEL_HOLD', ids.slice(0, 20).join(','), ids.length + ' task(s) · ' + reason);
    return { held: ids.length };
  });
}

/** Resume = back to Pending with a planned date from today on (the doer gets an email with the date). f = { taskId, newDate } */
function api_resumeDelegation(token, f) {
  requireAdmin_(token);
  return withLock_(function () {
    const row = findRow_(SHEET.DEL, f.taskId);
    if (!row) throw new Error('Task not found.');
    const t = getObj_(SHEET.DEL, row);
    if (t.Status !== 'On Hold') throw new Error('This task is not on hold (it is ' + t.Status + ').');
    const newYmd = String(f.newDate || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(newYmd)) throw new Error('Choose the new planned date.');
    if (newYmd < todayYmd_()) throw new Error('Planned date cannot be in the past.');
    const emp = getEmployee_(t.EmpID);
    if (!emp || !isActive_(emp)) throw new Error((t.Name || 'This person') + ' is inactive — move the task to someone else first.');
    const note = 'On hold ' + ymd_(t.HeldAt) + ' → ' + todayYmd_() + (t.HoldReason ? ': ' + t.HoldReason : '');
    updateObj_(SHEET.DEL, row, { Status: 'Pending', PlannedDate: parseYmd_(newYmd), HeldAt: '', HoldReason: '', ReminderSentAt: '',
      Remarks: (t.Remarks ? t.Remarks + ' | ' : '') + note });
    if (autoMail_() && isEmail_(emp.Email)) enqueue_([{ emp: emp, kind: 'DEL_ASSIGN', ref: t.TaskID, payload: { task: t.Task, due: newYmd } }]);
    log_('App', 'DEL_RESUME', t.TaskID, note + ' · due ' + newYmd);
    return delToClient_(getObj_(SHEET.DEL, row));
  });
}

/**
 * Delete = Status "Cancelled" (kept in the sheet for audit, removed from every list and from the EM Score).
 * Pending or Completed tasks; a completed or overdue task needs a reason (it changes the score). Restore puts it back exactly.
 */
function api_deleteDelegation(token, taskIds, reason) {
  requireAdmin_(token);
  const ids = (Array.isArray(taskIds) ? taskIds : [taskIds]).map(String).filter(function (v, i, a) { return v && a.indexOf(v) === i; });
  if (!ids.length) throw new Error('No task selected.');
  if (ids.length > 500) throw new Error('Maximum 500 tasks at once.');
  reason = String(reason || '').trim().slice(0, 300);
  return withLock_(function () {
    const rows = {};
    readAll_(SHEET.DEL).forEach(function (t) { rows[String(t.TaskID)] = t; });
    const now = new Date();
    let n = 0;
    ids.forEach(function (id) {
      const t = rows[id];
      if (!t) throw new Error('Task ' + id + ' not found.');
      if (t.Status !== 'Pending' && t.Status !== 'Completed' && t.Status !== 'On Hold') throw new Error('"' + String(t.Task).slice(0, 40) + '" is ' + t.Status + ' — only pending, on-hold or completed tasks can be deleted.');
      if ((t.Status === 'Completed' || (t.Status === 'Pending' && ymd_(t.PlannedDate) < todayYmd_())) && reason.length < 3) throw new Error('Please write a reason — deleting a completed or overdue task changes the EM Score.');
    });
    ids.forEach(function (id) {
      const t = rows[id];
      updateObj_(SHEET.DEL, t._row, { Status: 'Cancelled', PrevStatus: t.Status, DeletedAt: now, DeletedReason: reason || 'Deleted in app' });
      n++;
    });
    log_('App', 'DEL_DELETE', ids.slice(0, 20).join(','), n + ' task(s)' + (reason ? ' · ' + reason : ''));
    return { deleted: n };
  });
}

function api_restoreDelegation(token, taskId) {
  requireAdmin_(token);
  return withLock_(function () {
    const row = findRow_(SHEET.DEL, taskId);
    if (!row) throw new Error('Task not found.');
    const t = getObj_(SHEET.DEL, row);
    if (t.Status !== 'Cancelled') throw new Error('Only deleted tasks can be restored.');
    const back = t.PrevStatus === 'Completed' ? 'Completed' : t.PrevStatus === 'On Hold' ? 'On Hold' : 'Pending';
    const emp = getEmployee_(t.EmpID);
    if (back !== 'Completed' && (!emp || !isActive_(emp))) throw new Error((t.Name || 'This person') + ' is inactive — activate them first, or restore and then change the doer.');
    updateObj_(SHEET.DEL, row, { Status: back, PrevStatus: '', DeletedAt: '', DeletedReason: '', Remarks: (t.Remarks ? t.Remarks + ' | ' : '') + 'Restored ' + stamp_(new Date()) });
    log_('App', 'DEL_RESTORE', taskId, back);
    return { status: back };
  });
}

/**
 * "Send Reminders" button: one follow-up per pending task.
 * empIds = only these people (empty = everyone); taskIds = only these tasks (the ticked ones in the picker).
 */
function api_sendPendingReminders(token, empIds, taskIds) {
  requireAdmin_(token);
  const filter = (empIds && empIds.length) ? empIds.map(String) : null;
  const only = (taskIds && taskIds.length) ? taskIds.map(String) : null;
  if (Array.isArray(taskIds) && !taskIds.length && Array.isArray(empIds) && !empIds.length && arguments.length > 2) throw new Error('Nobody is ticked.');
  const emps = {};
  getEmployees_().forEach(function (e) { emps[String(e.EmpID)] = e; });
  const items = [];
  readAll_(SHEET.DEL).forEach(function (t) {
    if (t.Status !== 'Pending') return;
    if (filter && filter.indexOf(String(t.EmpID)) < 0) return;
    if (only && only.indexOf(String(t.TaskID)) < 0) return;
    const e = emps[String(t.EmpID)];
    if (!e || !isActive_(e) || !isEmail_(e.Email)) return;
    items.push({ emp: e, kind: 'DEL_NUDGE', ref: t.TaskID, payload: { task: t.Task, due: ymd_(t.PlannedDate) } });
  });
  if (!items.length) return { people: 0, tasks: 0, sent: 0 };
  withLock_(function () { enqueue_(items); });
  const res = flushQueue_();
  const people = {};
  items.forEach(function (i) { people[i.emp.EmpID] = 1; });
  log_('App', 'DEL_NUDGE', '', items.length + ' tasks / ' + Object.keys(people).length + ' people');
  return { people: Object.keys(people).length, tasks: items.length, sent: res.sent, emails: res.emails, left: res.left, held: res.held };
}

/* =========================================================================
 * PROOF UPLOADS  (Drive folder owned by pc.zvsteels@gmail.com)
 * ========================================================================= */

const PROOF_MIME = /^(image\/(png|jpe?g|webp|gif|heic|heif)|application\/pdf)$/i;

function saveProof_(proof, prefix, personName) {
  if (!proof || !proof.data) return null;
  const mime = String(proof.mime || '').toLowerCase();
  if (!PROOF_MIME.test(mime)) throw new Error('Proof must be an image or PDF.');
  const bytes = Utilities.base64Decode(String(proof.data).replace(/^data:[^,]+,/, ''));
  if (bytes.length > APP.MAX_PROOF_MB * 1024 * 1024) throw new Error('Proof file is larger than ' + APP.MAX_PROOF_MB + ' MB.');
  const ext = mime === 'application/pdf' ? 'pdf' : (mime.split('/')[1] || 'jpg').replace('jpeg', 'jpg');
  const safeName = String(personName || '').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_').slice(0, 40);
  const fileName = prefix + '_' + safeName + '_' + Utilities.formatDate(new Date(), APP.TZ, 'yyyyMMdd_HHmmss') + '.' + ext;
  const folder = DriveApp.getFolderById(ensureProofFolder_());
  return folder.createFile(Utilities.newBlob(bytes, mime, fileName));
}


/** Every attached proof (all time) of Delegation ('del') or Checklist ('cl') tasks, newest first — the "Proofs" button (HR / Director). */
function api_proofList(token, type) {
  requireAdmin_(token);
  const out = [];
  if (type === 'cl') {
    readAll_(SHEET.CL).forEach(function (c) {
      if (!c.ProofURL) return;
      out.push({ id: String(c['Task ID']), empId: String(c.EmpID), name: c.Name, task: c.Task, due: String(c.DueDay || ymd_(c.Planned)), done: stamp_(c.Actual),
        onTime: c.OnTime || '', by: c.CompletedBy || '', proof: c.ProofURL, remarks: c.Remarks || '', status: c.Status, co: /^A[OF]-/.test(String(c['Task ID'])) ? 'ALCO' : 'ZV' });
    });
  } else {
    readAll_(SHEET.DEL).forEach(function (t) {
      if (!t.ProofURL) return;
      out.push({ id: String(t.TaskID), empId: String(t.EmpID), name: t.Name, task: t.Task, due: ymd_(t.PlannedDate), done: stamp_(t.CompletedAt),
        onTime: t.OnTime || '', by: t.CompletedBy || '', proof: t.ProofURL, remarks: t.Remarks || '', status: t.Status });
    });
  }
  return out.sort(function (a, b) { return a.done < b.done ? 1 : a.done > b.done ? -1 : 0; });
}
