'use strict';
/**
 * EM Score → "Send score mail to all employees" (29 Dec 2026): the same email as "Send Score Email" of one person, to everyone ticked,
 * one after another in the background with a short pause, so the app stays usable. One run at a time; progress is kept in memory.
 * Every email is logged in ScoreEmails: after a restart the popup shows who already got it today, and only the others are ticked.
 */
function scoreMail({ run, period, remaining, log, pause = 1500 }) {
  let job = null;
  const view = () => job && { title: job.title, from: job.from, to: job.to, by: job.by, total: job.total, sent: job.sent, failed: job.failed, running: job.running, stopped: job.stopped };
  async function info(key) {
    const r = await period(key);
    const x = await run('emScoreMailAllInfo_', [r.period, r.rows]);
    return Object.assign({}, x, { remaining: remaining(), job: view() });
  }
  async function work(P, rows, by) {
    let inRow = 0;
    for (const x of rows) {
      if (remaining() < 1) { job.stopped = 'Daily email limit reached. Send the rest tomorrow.'; break; }
      try { await run('emScoreMail_', [P, x, { send: true, by }]); job.sent++; inRow = 0; }
      catch (e) {
        job.failed.push({ name: x.name, error: String((e && e.message) || e).slice(0, 200) });
        if (++inRow >= 5) { job.stopped = 'Stopped after 5 failed emails in a row.'; break; }
      }
      await new Promise(r => setTimeout(r, pause));
    }
  }
  /** starts the run and returns at once; the people come from the server's own score, the page only sends the ticked EmpIDs */
  async function start(key, empIds, by) {
    if (job && job.running) throw new Error('Score emails are already being sent (' + job.sent + ' of ' + job.total + '). Please wait until they are done.');
    const mine = job = { title: '', from: '', to: '', by, total: 0, sent: 0, failed: [], running: true, stopped: '' };   // set before the first await: two clicks never start two runs
    try {
      const r = await period(key), can = await run('emScoreMailAllInfo_', [r.period, r.rows]);
      const want = new Set((Array.isArray(empIds) ? empIds : []).map(String)), ok = new Set(can.people.filter(p => p.email).map(p => String(p.empId)));
      const rows = r.rows.filter(x => want.has(String(x.empId)) && ok.has(String(x.empId)));
      if (!rows.length) throw new Error('Tick at least one employee.');
      Object.assign(mine, { title: r.period.title, from: r.period.from, to: r.period.to, total: rows.length });
      mine.done = work(r.period, rows, by).catch(e => { mine.stopped = String((e && e.message) || e); })
        .then(() => { mine.running = false; log('info', 'score emails to all: ' + mine.sent + ' sent, ' + mine.failed.length + ' failed of ' + mine.total + (mine.stopped ? ' · ' + mine.stopped : '')); });
      return view();
    } catch (e) { job = null; throw e; }
  }
  return { info, start, status: view, finished: () => job && job.done };
}
module.exports = { scoreMail };
