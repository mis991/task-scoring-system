'use strict';
/**
 * Automatic emails (src/Mailer.gs): the daily email and the new-task emails, on the real runtime with a throw-away database,
 * a fixed clock and a fake mailbox (made-up people, nothing is really sent).
 *   node test/mail-test.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { Store } = require('../store');
const { createRuntime } = require('../gas');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zv-mail-'));
const store = new Store(path.join(dir, 'db.sqlite'));
const at = s => Date.parse(s + '+05:30');
let clock = at('2026-12-28T09:00:00');   // a Monday
const rt = createRuntime({ store, srcDir: path.join(__dirname, '..', '..', 'src'), filesDir: path.join(dir, 'files'), baseUrl: 'http://x', log: () => {}, now: () => clock });
const C = rt.ctx, js = x => rt.evalJs(x);
let box = [], quota = 400, failFor = '';
C.MailApp = { getRemainingDailyQuota: () => quota, sendEmail: o => { if (failFor && o.to === failFor) throw new Error('SMTP down'); box.push(o); quota--; } };
C.fmsRefresh_ = () => {}; C.emSyncIfDirty_ = () => {};
C.ensureSchema_();
const props = C.PropertiesService.getScriptProperties(), set = (k, v) => props.setProperty(k, v);
set('TEST_MODE', 'off'); set('AUTO_MAIL', 'off'); set('WEBAPP_URL', 'http://x/exec'); set('SECRET', 'test-only');
const D = (d, h) => C.parseYmd_(d, h || '18:00'), add = (sheet, rows) => C.appendRows_(sheet, rows);
const emp = (id, name, email, loc) => ({ EmpID: id, Name: name, Email: email, Location: loc || 'ZV - Office', Active: true });
add('Employees', [emp('T-1', 'Asha', 'asha@x.test'), emp('T-2', 'Bilal', 'bilal@x.test', 'ZV - Factory'), emp('T-3', 'Chitra', ''), emp('T-4', 'Dev', 'dev@x.test'), Object.assign(emp('T-5', 'Esha', 'esha@x.test'), { Active: false }),
  emp('ID-9', 'Pair', 'pair@x.test'), emp('ID-37', 'Pair Alco', 'pair@x.test', 'Alco - Office')]);
let n = 0, cid = 0;
const cl = (e, due, task, status) => ({ 'Task ID': 'C' + (++cid), EmpID: e, Task: task, Freq: 'D', DueDay: due, Planned: D(due), Status: status || 'Pending' });
const fms = (e, due, step, o) => Object.assign({ Key: 'k' + (++cid), Sys: 'crms', EmpID: e, Ref: 'R' + cid, Step: step, Planned: D(due), Actual: '' }, o);
const old = Array.from({ length: 13 }, (_, i) => cl('T-1', '2026-12-' + String(i + 1).padStart(2, '0'), 'Old item ' + (i + 1)));
add('Checklist', old.reverse().concat([cl('T-1', '2026-12-28', 'Today <b>item</b>'), cl('T-1', '2026-12-29', 'Tomorrow checklist'), cl('T-1', '2026-12-20', 'Finished one', 'Completed'), cl('T-2', '2026-12-28', 'Factory item'), cl('T-3', '2026-12-28', 'No mail item'), cl('T-5', '2026-12-01', 'Left the company'), cl('ID-9', '2026-12-28', 'ZV work'), cl('ID-37', '2026-12-28', 'Alco work')]));
const del = (id, e, due, st) => ({ TaskID: id, EmpID: e, Task: 'Delegation ' + id, PlannedDate: D(due), Status: st || 'Pending', CreatedAt: D('2026-12-10'), CreatedBy: 'App' });
add('Delegation', [del('D1', 'T-1', '2026-12-30'), del('D2', 'T-1', '2026-12-31'), del('D3', 'T-1', '2026-12-29', 'On Hold'), del('D4', 'T-4', '2027-01-20')]);
add('FmsSteps', [fms('T-1', '2026-12-27', 'Late step'), fms('T-1', '2026-12-28', 'Step today'), fms('T-1', '2026-12-26', 'Done step', { Actual: D('2026-12-26') }), fms('T-1', '2026-12-29', 'Future step'), fms('', '2026-12-01', 'Nobody'), fms('T-1', '2026-12-01', 'Bad date', { Planned: '' })]);
const drain = () => { for (let i = 0; i < 40; i++) C.mailBatchJob(); };
const to = a => box.filter(m => m.to === a), kinds = () => C.readAll_('EmailQueue').map(q => q.Kind + ' ' + q.Status);
const t = (name, fn) => { box = []; fn(); n++; console.log('ok', n, name); };

t('both switches off: the morning run sends nothing', () => { C.dailyJob(); drain(); assert.strictEqual(box.length, 0); });

t('daily email: one per person, right tasks, none for people without email / inactive / nothing waiting', () => {
  C.api_setDailyMail('', true); assert.strictEqual(box.length, 0, 'switching on sends nothing');
  C.dailyJob(); assert.strictEqual(box.length, 2, 'first batch only'); drain();
  assert.deepStrictEqual(box.map(m => m.to).sort(), ['asha@x.test', 'bilal@x.test', 'pair@x.test']);
  const m = to('asha@x.test')[0], b = m.body;
  assert.strictEqual(m.subject, 'Your tasks for 28 Dec 2026: 14 overdue, 2 due today, 1 coming up'); assert.strictEqual(m.name, 'PC Team - Shifa');
  assert.ok(b.includes('OVERDUE · CHECKLIST (13)') && b.includes('- Old item 1 ') && b.includes('- Old item 10 ') && !b.includes('Old item 11') && b.includes('and 3 more'));
  assert.ok(b.includes('Late step') && b.includes('Step today') && b.includes('Delegation D1'));
  ['Tomorrow checklist', 'Finished one', 'Delegation D2', 'Delegation D3', 'Done step', 'Future step', 'Nobody', 'Bad date', 'Factory item'].forEach(x => assert.ok(!b.includes(x), x));
  assert.ok(b.indexOf('OVERDUE') < b.indexOf('DUE TODAY') && b.indexOf('DUE TODAY') < b.indexOf('NEXT 2 DAYS'));
  assert.ok(m.htmlBody.includes('Today &lt;b&gt;item&lt;/b&gt;') && !m.htmlBody.includes('undefined') && !b.includes('undefined'));
  const p = to('pair@x.test')[0].body; assert.ok(p.includes('ZV work') && p.includes('Alco work'), 'two records of one person = one email');
  assert.deepStrictEqual(JSON.parse(props.getProperty('DAILY_LAST')).noEmail.slice(), ['Chitra']);
});

t('people left out get no daily email; someone sharing their inbox still gets only their own tasks', () => {
  add('Employees', [emp('ID-46', 'Boss', 'share@x.test'), emp('ID-50', 'Boss Two', 'boss2@x.test'), emp('T-6', 'Farah', 'share@x.test')]);
  add('Checklist', [cl('ID-46', '2026-12-28', 'Boss item'), cl('ID-50', '2026-12-28', 'Boss two item'), cl('T-6', '2026-12-28', 'Farah item')]);
  C.dailyJob(); drain(); assert.deepStrictEqual(box.map(m => m.to), ['share@x.test']);
  assert.ok(box[0].body.includes('Farah item') && !/Boss/.test(box[0].body + box[0].subject + box[0].htmlBody));
  C.readAll_('Checklist').filter(c => c.EmpID === 'T-6').forEach(c => C.updateObj_('Checklist', c._row, { Status: 'Completed' }));
});

t('running the morning run again on the same day sends nothing twice', () => { C.dailyJob(); drain(); assert.strictEqual(box.length, 0); });

t('work finished before its batch is sent → no email', () => {
  clock = at('2026-12-29T09:00:00');
  js("withLock_(function () { queueDaily_(); })");
  C.readAll_('Checklist').filter(c => c.EmpID === 'T-2').forEach(c => C.updateObj_('Checklist', c._row, { Status: 'Completed' }));
  drain(); assert.strictEqual(to('bilal@x.test').length, 0); assert.strictEqual(to('asha@x.test').length, 1);
});

t('an unsent daily email is not sent the next day', () => {
  clock = at('2026-12-30T09:00:00'); quota = 0; C.dailyJob(); drain(); assert.strictEqual(box.length, 0);
  clock = at('2026-12-31T08:00:00'); quota = 400; drain(); assert.strictEqual(box.length, 0);
});

t('a failed daily email can go out again the same day', () => {
  clock = at('2026-12-31T09:00:00'); failFor = 'asha@x.test'; C.dailyJob(); drain(); assert.strictEqual(to('asha@x.test').length, 0);
  failFor = ''; C.dailyJob(); drain(); assert.strictEqual(to('asha@x.test').length, 1); assert.strictEqual(to('pair@x.test').length, 1);
});

t('Friday: office yes, factory no; Sunday: factory yes, office no; holiday: nobody', () => {
  add('Checklist', [cl('T-2', '2026-12-31', 'Factory open')]);
  clock = at('2027-01-01T09:00:00'); C.dailyJob(); drain(); assert.ok(to('asha@x.test').length === 1 && !to('bilal@x.test').length); box = [];
  clock = at('2027-01-03T09:00:00'); C.dailyJob(); drain(); assert.deepStrictEqual(box.map(m => m.to), ['bilal@x.test']); box = [];
  clock = at('2027-01-04T09:00:00'); add('Holidays', [{ Date: D('2027-01-04'), Name: 'Test holiday' }]); C.dailyJob(); drain(); assert.strictEqual(box.length, 0);
});

t('new-task emails off: adding tasks sends nothing', () => {
  clock = at('2027-01-05T10:00:00');
  C.api_addDelegation('', { empId: 'T-4', task: 'Quiet', plannedDate: '2027-01-08' }); C.api_addSchedule('', { empId: 'T-4', task: 'Quiet daily', freq: 'D', start: '2027-01-05' });
  C.queueJob(); assert.strictEqual(box.length, 0);
});

t('new-task emails on: Delegation + Checklist added together = one email, no 2-day reminder beside the daily email', () => {
  C.api_setAutoMail('', true); assert.strictEqual(box.length, 0);
  C.api_addDelegation('', { empId: 'T-4', task: 'Brand new', plannedDate: '2027-01-08' });
  C.__sid = C.api_addSchedule('', { empId: 'T-4', task: 'Brand new daily', freq: 'D', start: '2027-01-05' }).id;
  C.mailBatchJob(); assert.strictEqual(box.length, 0, 'waits for the 10-minute run');
  C.queueJob(); assert.strictEqual(box.length, 1); assert.strictEqual(box[0].to, 'dev@x.test');
  assert.ok(box[0].body.includes('Brand new') && box[0].body.includes('Brand new daily'));
  assert.ok(!kinds().some(k => /^DEL_REMIND/.test(k)));
});

t('date changes: recurring rule, one checklist date and Delegation each send an email; a text edit does not', () => {
  const s = { id: C.__sid, empId: 'T-4', task: 'Brand new daily', freq: 'D', start: '2027-01-05' };
  C.api_updateSchedule('', Object.assign({}, s, { task: 'Brand new daily (text)' })); C.queueJob(); assert.strictEqual(box.length, 0);
  C.api_updateSchedule('', Object.assign({}, s, { freq: 'W', weekdays: [3] })); C.queueJob(); assert.strictEqual(box.length, 1); assert.match(box[0].subject, /^Checklist dates updated/); box = [];
  const c = C.readAll_('Checklist').find(x => x.ScheduleID === C.__sid && x.Status === 'Pending');
  C.api_editChecklistItem('', { id: c['Task ID'], task: c.Task, due: '2027-01-08' }); C.queueJob(); assert.match(box[0].subject, /^Checklist date updated.*08 Jan 2027/); box = [];
  const d = C.readAll_('Delegation').find(x => x.Task === 'Brand new');
  C.api_reviseDelegation('', { taskId: d.TaskID, newDate: '2027-01-12' }); C.queueJob(); assert.match(box[0].subject, /^Planned date updated/);
});

t('test mode: the daily email goes only to the test inbox', () => {
  set('TEST_MODE', 'on'); set('TEST_EMAIL', 'test@x.test'); clock = at('2027-01-06T09:00:00'); C.dailyJob(); drain();
  assert.ok(box.length >= 3 && box.every(m => m.to === 'test@x.test' && /^\[TEST/.test(m.subject))); box = [];
  const r = C.api_testEmail('', 'T-1', 'DAILY'); assert.strictEqual(r.to, 'test@x.test'); assert.strictEqual(box.length, 1);
});

/* ---------- "Send score mail to all employees" (server/score-mail.js) ---------- */
(async () => {
  const { scoreMail } = require('../score-mail');
  const T = async (name, fn) => { box = []; await fn(); n++; console.log('ok', n, name); };
  set('TEST_MODE', 'off'); quota = 400;
  const run = async (fn, args) => C[fn](...args), period = async key => C.api_emScore(null, key);
  const mk = o => scoreMail(Object.assign({ run, period, remaining: () => quota, log: () => {}, pause: 0 }, o));
  await T('score mail to all: everyone with a score, own score only, no address = listed but not sent, sent today = marked', async () => {
    const s = mk(), i = await s.info('last'), who = i.people.map(p => p.empId);
    assert.ok(i.people.length >= 3 && i.people.every(p => typeof p.final === 'number') && !who.includes('T-5'));   // T-5 left
    assert.ok(i.people.every(p => !p.sentToday)); assert.strictEqual(i.people.find(p => p.empId === 'T-3') ? i.people.find(p => p.empId === 'T-3').email : '', '');
    const ok = i.people.filter(p => p.email);
    await s.start('last', who.concat('NOBODY'), 'Tester'); await assert.rejects(s.start('last', who, 'Tester'), /already being sent/);
    await s.finished();
    assert.deepStrictEqual([s.status().running, s.status().sent, s.status().failed.length], [false, ok.length, 0]);
    assert.deepStrictEqual(box.map(m => m.to).sort(), [...ok.map(p => p.email)].sort());
    box.forEach(m => assert.match(m.subject, /^Your EM Score — Last Week/));
    const again = await s.info('last'); assert.ok(again.people.filter(p => p.email).every(p => p.sentToday));
    assert.ok((await s.info('month')).people.every(p => !p.sentToday));   // another period is another email
  });
  await T('score mail to all: only the ticked ones; one failure does not stop the rest; the daily limit does', async () => {
    const s = mk(), ok = (await s.info('last')).people.filter(p => p.email);
    await assert.rejects(s.start('last', [], 'Tester'), /at least one/); await assert.rejects(s.start('bad', ['T-1'], 'x'));
    await s.start('last', [ok[0].empId], 'Tester'); await s.finished(); assert.deepStrictEqual(box.map(m => m.to), [ok[0].email]); box = [];
    failFor = ok[0].email; await s.start('last', ok.map(p => p.empId), 'Tester'); await s.finished(); failFor = '';
    assert.strictEqual(s.status().failed.length, ok.filter(p => p.email === ok[0].email).length); assert.strictEqual(s.status().sent + s.status().failed.length, ok.length); box = [];
    quota = 1; await s.start('last', ok.map(p => p.empId), 'Tester'); await s.finished(); assert.strictEqual(box.length, 1); assert.match(s.status().stopped, /limit/); quota = 400;
  });
  console.log('Automatic emails: all ' + n + ' tests passed');
  store.db && store.db.close && store.db.close();
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* Windows may still hold the file */ }
})().catch(e => { console.error(e); process.exit(1); });
