'use strict';
/**
 * Sign-in tests: accounts, roles, sessions — on a COPY of the local database, with a real server over HTTP.
 *   node test/auth-test.js
 * Test passwords below are made up for this test only.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { DatabaseSync } = require('node:sqlite');
const cfg = require('../config');
const { Auth } = require('../auth');

const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'zv-auth-'));
const DB = path.join(TMP, 'zv-task-hub.sqlite');
let fail = 0, n = 0;
const ok = (name, cond, info) => { n++; console.log((cond ? 'ok   ' : 'FAIL ') + name + (cond || info === undefined ? '' : ' → ' + JSON.stringify(info))); if (!cond) fail++; };

const src = new DatabaseSync(cfg.DB_FILE, { readOnly: true }); src.prepare('VACUUM INTO ?').run(DB); src.close();
const fixture = new DatabaseSync(DB);
if (fixture.prepare("SELECT 1 FROM sqlite_master WHERE name='users'").get()) fixture.exec('DELETE FROM sessions; DELETE FROM users');
fixture.close();
const env = Object.assign({}, process.env, { DATA_DIR: TMP, PORT: '8097', NO_JOBS: '1', SMTP_USER: '', SMTP_PASS: '', APP_PASSWORD: '', BASE_URL: 'http://localhost:8097', ZV_ENV_FILE: path.join(TMP, 'none.env') });
const cli = (args, input) => spawnSync(process.execPath, ['cli.js', ...args], { cwd: ROOT, env, input, encoding: 'utf8' });
const B = 'http://localhost:8097';
const get = (p, o) => fetch(B + p, Object.assign({ redirect: 'manual' }, o));
const login = (email, password) => get('/login', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ email, password, next: '/' }) });
const rpc = (cookie, fn, ...args) => get('/rpc', { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'ZVTaskHub', cookie: cookie || '' }, body: JSON.stringify({ fn, args }) });
const workspace = (cookie, input) => get('/workspace/api', { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'ZVTaskHub', cookie }, body: JSON.stringify(input) });
const cookieOf = r => (String(r.headers.get('set-cookie') || '').match(/zvsid=[^;]*/) || [''])[0];

(async () => {
  // unit
  const h = Auth.hash('test-pass-123');
  ok('hash is scrypt and not the password', /^scrypt\$/.test(h) && !h.includes('test-pass-123'));
  ok('verify right / wrong', Auth.verify('test-pass-123', h) && !Auth.verify('test-pass-124', h));

  // CLI
  let r = cli(['user-add', 'Director@Example.com', 'director', 'Test Director'], 'ab\nab\n');
  ok('password under 3 characters refused', r.status !== 0 && /at least 3/.test(r.stderr), r.stderr);
  r = cli(['user-add', 'bad name', 'director', 'X'], 'abc\nabc\n');
  ok('username with a space refused', r.status !== 0 && /Username must/.test(r.stderr), r.stderr);
  r = cli(['user-add', 'ZED', 'hr', 'Short Name'], 'zed\nzed\n');
  ok('plain username + 3-letter password allowed (stored lower case)', r.status === 0 && /zed/.test(r.stdout), r.stderr);
  r = cli(['user-add', 'director@example.com', 'director', 'Test Director'], 'test-pass-123\ntest-pass-999\n');
  ok('two different passwords refused', r.status !== 0 && /not the same/.test(r.stderr), r.stderr);
  r = cli(['user-add', 'Director@Example.com', 'director', 'Test Director'], 'test-pass-123\ntest-pass-123\n');
  ok('director account made, username = email (lower case)', r.status === 0 && /director@example\.com/.test(r.stdout), r.stderr);
  ok('password not printed', !/test-pass-123/.test(r.stdout + r.stderr));
  r = cli(['user-add', 'director@example.com', 'hr', 'Again'], 'test-pass-123\ntest-pass-123\n');
  ok('same email twice refused', r.status !== 0 && /already exists/.test(r.stderr));
  cli(['user-add', 'staff@example.com', 'employee', 'Test Staff', 'ID-1'], 'staff-pass-1\nstaff-pass-1\n');
  cli(['user-add', 'manager', 'manager', 'Test Manager'], 'manager-pass\nmanager-pass\n');
  const db = new DatabaseSync(DB, { readOnly: true });
  ok('database keeps only a hash', !JSON.stringify(db.prepare('SELECT * FROM users').all()).includes('test-pass-123')); db.close();

  // server
  const srv = spawn(process.execPath, ['server.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; srv.stdout.on('data', d => out += d); srv.stderr.on('data', d => out += d);
  for (let i = 0; i < 120 && !/running on/.test(out); i++) await new Promise(s => setTimeout(s, 500));
  try {
    r = await get('/');
    ok('app without sign-in → sign-in page', r.status === 302 && /^\/login/.test(r.headers.get('location')), r.status);
    r = await rpc('', 'api_emScore');
    ok('API without sign-in → 401', r.status === 401);
    r = await get('/admin/download-db');
    ok('database download without sign-in → sign-in page', r.status === 302);
    r = await get('/setup');
    ok('first-account page gone once an account exists', r.status === 404);
    r = await get('/login');
    ok('sign-in page shows', r.status === 200 && /name="password"/.test(await r.text()));
    r = await login('director@example.com', 'wrong-pass');
    ok('wrong password → stays on sign-in with message', r.status === 401 && /Wrong username or password/.test(await r.text()) && !cookieOf(r));
    r = await login('nobody@example.com', 'test-pass-123');
    ok('unknown email → same message', r.status === 401 && /Wrong username or password/.test(await r.text()));
    r = await login('DIRECTOR@example.com', 'test-pass-123');
    const dc = cookieOf(r);
    ok('director signs in (email any case) → cookie HttpOnly', r.status === 303 && dc && /HttpOnly/.test(r.headers.get('set-cookie')));
    r = await get('/', { headers: { cookie: dc } });
    const page = await r.text();
    ok('director opens the app, sees name + Sign out', r.status === 200 && /Test Director · Director/.test(page) && /\/logout/.test(page));
    r = await rpc(dc, 'api_emScore');
    ok('director can call the API', r.status === 200 && (await r.json()).ok);
    r = await get('/me', { headers: { cookie: dc } });
    ok('/me says director', (await r.json()).user.role === 'director');
    r = await get('/', { headers: { cookie: 'zvsid=' + 'x'.repeat(43) } });
    ok('made-up cookie → sign-in page', r.status === 302);
    r = await login('staff@example.com', 'staff-pass-1');
    const sc = cookieOf(r);
    r = await get('/', { headers: { cookie: sc } });
    ok('employee is routed to their workspace', r.status === 302 && r.headers.get('location') === '/workspace');
    r = await get('/workspace', { headers: { cookie: sc } });
    ok('employee workspace renders both sections', r.status === 200 && /My EM score/.test(await r.text()));
    r = await login('manager', 'manager-pass');
    const manager = cookieOf(r);
    ok('manager can access main dashboard APIs', !!manager && (await rpc(manager, 'api_bootstrap')).status === 200 && (await rpc(manager, 'api_emScore')).status === 200);
    r = await workspace('', { action: 'tasks' });
    ok('workspace requires an employee session', r.status === 401);
    const first = await (await workspace(sc, { action: 'tasks', empId:'ID-4' })).json();
    const plannedDate = first.result.today;
    await rpc(dc, 'api_addDelegation', 'open', { empId:'ID-1', task:'Workspace own test task', plannedDate });
    const foreign = await (await rpc(dc, 'api_addDelegation', 'open', { empId:'ID-4', task:'Workspace private test task', plannedDate })).json();
    const tasks = (await (await workspace(sc, { action:'tasks', empId:'ID-4' })).json()).result.tasks;
    const own = tasks.find(task => task.task === 'Workspace own test task');
    ok('employee sees their own tasks only', !!own && !tasks.some(t => t.task === 'Workspace private test task'));
    const tally = rows => {
      const pending = rows.filter(row=>!row.done);
      return { pending:pending.length, overdue:pending.filter(row=>row.due && row.due<plannedDate).length, done:rows.length-pending.length };
    };
    const initial = tally(first.result.tasks);
    const beforeDone = tally(tasks);
    ok('a due-today task adds exactly one pending count and zero overdue', own?.due === plannedDate &&
      beforeDone.pending===initial.pending+1 && beforeDone.overdue===initial.overdue && beforeDone.done===initial.done);
    const foreignId = foreign.result?.ids?.[0];
    ok('cannot complete another employee’s task', !!foreignId && (await workspace(sc, { action:'done',type:'del',id:foreignId,empId:'ID-4' })).status === 422);
    const png = { name:'p.png', mime:'image/png', data:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' };
    // Delegation is marked done only by HR / Director (15 Dec 2026): the employee is refused even with proof, and gets no Mark done button
    const byEmp = own && await workspace(sc, { action:'done',type:'del',id:own.id,remarks:'done with proof',proof:png });
    ok('employee cannot mark their own Delegation task done, even with proof', !!byEmp && byEmp.status === 422 && /HR/.test(await byEmp.text()) && own.canComplete === false);
    const stillOpen = (await (await workspace(sc, { action:'tasks' })).json()).result.tasks.find(t => t.id === own.id);
    ok('the refused task stays pending', !!stillOpen && !stillOpen.done);
    ok('HR / Director can mark it done from the app', !!own && (await rpc(dc, 'api_completeDelegation', 'tok', { taskId:own.id, remarks:'done with proof', proof:png })).status === 200);
    const proofRow = own && ((await (await rpc(dc, 'api_proofList', 'tok', 'del')).json()).result || []).find(x => x.id === own.id);
    ok('the proof is saved and listed in the Proofs viewer', !!proofRow && !!proofRow.proof && proofRow.remarks === 'done with proof');
    const saved = (await (await workspace(sc, { action:'tasks' })).json()).result.tasks;
    ok('completion is saved and reflected in task list', !!own && saved.some(t=>t.id===own.id && t.done));
    const afterDone = tally(saved);
    ok('saved completion moves exactly one task from pending to completed', afterDone.pending===beforeDone.pending-1 &&
      afterDone.done===beforeDone.done+1 && afterDone.overdue===beforeDone.overdue);
    // Checklist (15 Dec 2026): the employee answers "Proof? Yes / No" — Yes needs a file, No is done straight away; the dashboard shows the answer
    for (const name of ['Proof yes test', 'Proof no test']) await rpc(dc, 'api_addSchedule', 'tok', { empId:'ID-1', task:name, freq:'D', start:plannedDate });
    let clTasks = (await (await workspace(sc, { action:'tasks' })).json()).result.tasks;
    // on a day off (Sunday / holiday) the first date is the next working day, not to be ticked yet: move it to today
    for (const name of ['Proof yes test', 'Proof no test']) {
      const first = clTasks.filter(t => t.task === name).sort((a, b) => a.due.localeCompare(b.due))[0];
      if (first && first.due > plannedDate) await rpc(dc, 'api_editChecklistItem', 'tok', { id:first.id, task:name, due:plannedDate });
    }
    clTasks = (await (await workspace(sc, { action:'tasks' })).json()).result.tasks;
    const clYes = clTasks.find(t => t.task === 'Proof yes test' && t.canComplete), clNo = clTasks.find(t => t.task === 'Proof no test' && t.canComplete);
    const noChoice = clYes && await workspace(sc, { action:'done', type:'cl', id:clYes.id });
    ok('checklist done without a Proof Yes / No answer is refused', !!noChoice && noChoice.status === 422 && /Yes or No/.test(await noChoice.text()));
    const yesNoFile = clYes && await workspace(sc, { action:'done', type:'cl', id:clYes.id, proofChoice:'Yes' });
    ok('Proof: Yes without a file is refused', !!yesNoFile && yesNoFile.status === 422 && /attach/.test(await yesNoFile.text()));
    ok('Proof: Yes with a file is saved', !!clYes && (await workspace(sc, { action:'done', type:'cl', id:clYes.id, proofChoice:'Yes', proof:png })).status === 200);
    ok('Proof: No is done without a file', !!clNo && (await workspace(sc, { action:'done', type:'cl', id:clNo.id, proofChoice:'No', proof:png })).status === 200);
    const boot = (await (await rpc(dc, 'api_bootstrap', 'tok')).json()).result.checklist;
    const bYes = boot.find(c => c.id === clYes?.id), bNo = boot.find(c => c.id === clNo?.id);
    ok('dashboard gets the answer: Yes with its proof, No with none', bYes?.proofChoice === 'Yes' && !!bYes.proof && bNo?.proofChoice === 'No' && !bNo.proof && bNo.status === 'Completed');
    const score = await (await workspace(sc, { action:'score',period:'week',empId:'ID-4' })).json();
    ok('score response contains only an individual score', !!score.result?.period && Object.hasOwn(score.result,'score') && !Object.hasOwn(score.result,'rows'));
    r = await rpc(sc, 'api_emScore');
    ok('employee cannot call the API', r.status === 401);
    r = await get('/help-desk', { headers: { cookie: sc } });
    const helpPage = await r.text();
    ok('employee sees company-wide Help Desk and roster departments', r.status === 200 && /Warehouse or yard/.test(helpPage) && /Credit Control/.test(helpPage) && /Supply Chain Management/.test(helpPage));
    const zvOptions=helpPage.match(/id="departments-ZV">([^<]*(?:<option>.*?<\/option>)*)<\/template>/)?.[1] || '';
    const alcoOptions=helpPage.match(/id="departments-ALCO">([^<]*(?:<option>.*?<\/option>)*)<\/template>/)?.[1] || '';
    ok('company selector has no default and offers separate department lists', /value="" selected disabled>Select ZV or ALCO/.test(helpPage) &&
      zvOptions.includes('Credit Control') && !alcoOptions.includes('Credit Control') && alcoOptions.includes('Supply Chain Management'));
    const ticket = { name:'Test Staff', company:'ALCO', department:'Factory', workplace:'Factory or plant', category:'Problem', area:'Maintenance and breakdown', subject:'Example test ticket', description:'This is an isolated test.' };
    const report = (cookie, header) => get('/help-desk', { method:'POST', headers:{'content-type':'application/json',cookie,'x-requested-with':header},body:JSON.stringify(ticket) });
    ok('Help Desk rejects signed-out requests', (await report('', 'ZVTaskHub')).status === 401);
    ok('Help Desk rejects cross-site form requests', (await report(sc, '')).status === 403);
    const pdf=Buffer.alloc(12*1024*1024,32);
    pdf.write('%PDF-1.7');pdf.write('%%EOF',pdf.length-5);
    ticket.image=pdf.toString('base64');
    r = await report(sc,'ZVTaskHub');
    const receipt = await r.json();
    ok('Help Desk saves a ticket and reports pending email when SMTP is off', r.status === 201 && /^HD-/.test(receipt.id) && receipt.sent === false);
    const ticketDb=new DatabaseSync(DB,{readOnly:true});
    const stored=ticketDb.prepare('SELECT image_type, length(image) AS bytes FROM help_tickets WHERE id=?').get(receipt.id || '');
    ok('Help Desk upload accepts and persists a full 12 MB PDF', stored?.image_type==='pdf' && stored.bytes===pdf.length);
    ticketDb.close();
    r = await get('/?u=ID-1&k=x');
    ok('employee e-mailed links still work without sign-in', r.status === 200);
    r = await get('/login?next=//evil.example');
    r = await login('director@example.com', 'test-pass-123');
    r = await get('/login', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ email: 'director@example.com', password: 'test-pass-123', next: '//evil.example' }) });
    r = await login('Zed', 'zed');
    ok('plain username signs in, any case', r.status === 303 && !!cookieOf(r));
    ok('sign-in never sends you to another site', r.headers.get('location') === '/');
    r = await get('/logout', { headers: { cookie: dc } });
    ok('sign out clears the cookie', r.status === 303 && /Max-Age=0/.test(r.headers.get('set-cookie')));
    r = await get('/', { headers: { cookie: dc } });
    ok('old cookie no longer works after sign out', r.status === 302);
    // login links (Settings → Logins), Help Desk admin, email account
    const mc = cookieOf(await login('manager', 'manager-pass'));
    const call = async (cookie, fn, ...a) => { const x = await rpc(cookie, fn, 'tok', ...a); return x.status === 200 ? x.json() : { status: x.status }; };
    let j = await call(mc, 'api_logins');
    ok('admin sees the employee login list (test mode on, email off)', j.ok && j.result.rows.length > 5 && j.result.testMode === true && j.result.mail === false, j.error);
    ok('login list has no password hashes or tokens', !/scrypt|"token"/.test(JSON.stringify(j.result)));
    ok('employee cannot open the login list', (await call(sc, 'api_logins')).status === 401);
    ok('signed out cannot open the login list', (await call('', 'api_logins')).status === 401);
    j = await call(mc, 'api_loginSendAll');
    ok('email everyone refused while email is not set up', !j.ok && /not set up/.test(j.error), j);
    const target = (await call(mc, 'api_logins')).result.rows.find(x => x.active && x.account === 'none');
    j = await call(mc, 'api_loginLink', target.empId);
    const link1 = j.result.link, tok1 = new URL(link1).searchParams.get('t');
    ok('copy link gives a set-password link and username', j.ok && /\/set-password\?t=/.test(link1) && j.result.username === target.username, j);
    j = await call(mc, 'api_loginLink', target.empId);
    const tok2 = new URL(j.result.link).searchParams.get('t');
    r = await get('/set-password?t=' + tok1);
    ok('a new link replaces the older one', r.status === 400 && /not valid/.test(await r.text()));
    r = await get('/set-password?t=' + tok2);
    ok('link page shows name and username', r.status === 200 && (await r.text()).includes(target.username));
    ok('link page is not sent as a referrer', r.headers.get('referrer-policy') === 'no-referrer');
    r = await get('/set-password?t=nonsense-token-123456');
    ok('made-up link refused', r.status === 400);
    const setPw = (t, a, b) => get('/set-password', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ t, password: a, password2: b }) });
    r = await setPw(tok2, 'link-pass-1', 'link-pass-2');
    ok('two different passwords refused on the link page', r.status === 400 && /not the same/.test(await r.text()));
    r = await setPw(tok2, 'link-pass-1', 'link-pass-1');
    const lc = cookieOf(r);
    ok('choosing a password signs the employee in to the workspace', r.status === 303 && r.headers.get('location') === '/workspace' && !!lc);
    r = await workspace(lc, { action: 'tasks' });
    ok('new login sees their own workspace', r.status === 200);
    r = await setPw(tok2, 'link-pass-3', 'link-pass-3');
    ok('a link works only once', r.status === 400 && /already been used/.test(await r.text()));
    r = await login(target.username, 'link-pass-1');
    ok('employee signs in later with username + chosen password', r.status === 303 && r.headers.get('location') === '/workspace');
    j = await call(mc, 'api_logins');
    ok('list shows the new login', j.result.rows.find(x => x.empId === target.empId).account === 'on');
    j = await call(mc, 'api_loginActive', target.empId, false);
    r = await login(target.username, 'link-pass-1');
    ok('switched-off login cannot sign in', j.ok && r.status === 401 && /switched off/.test(await r.text()));
    j = await call(mc, 'api_loginLink', target.empId);
    ok('no new link for a switched-off login', !j.ok && /switched off/.test(j.error), j);
    // a person listed twice (ZV + ALCO ID) has one login that shows both
    j = await call(mc, 'api_logins');
    const second = j.result.rows.find(x => x.empId === 'ID-36'), mainRow = j.result.rows.find(x => x.empId === 'ID-6');
    ok('second ID shows as the same person, without its own login', second && second.sameAs === 'ID-6' && second.account === 'same' && !second.username, second);
    ok('second ID is not in "email everyone"', !(await call(mc, 'api_logins')).result.rows.some(x => x.sameAs && x.account === 'none'));
    j = await call(mc, 'api_loginLink', 'ID-36');
    ok('no separate link for the second ID', !j.ok && /same person as ID-6/.test(j.error), j);
    ok('main ID can use the shared email as username (only shared with themself)', mainRow.username === mainRow.email.toLowerCase(), mainRow);
    j = await call(mc, 'api_loginLink', 'ID-6');
    r = await setPw(new URL(j.result.link).searchParams.get('t'), 'link-pass-6', 'link-pass-6');
    const pc = cookieOf(r);
    r = await workspace(pc, { action: 'tasks' });
    const ptasks = (await r.json()).result.tasks;
    ok('one login shows the tasks of both IDs (ZV and ALCO checklist)', ptasks.some(t => t.source === 'ALCO Checklist') && ptasks.some(t => t.source !== 'ALCO Checklist'), ptasks.map(t => t.source).filter((v, i, a) => a.indexOf(v) === i));
    // the employee's own commitment for next week
    r = await workspace(sc, { action: 'commits' });
    let cm = (await r.json()).result;
    ok('employee sees last week, this week and next week for the commitment', r.status === 200 && cm.weeks && /^\d{4}-\d{2}-\d{2}$/.test(cm.weeks.next) && 'last' in cm && 'week' in cm);
    r = await workspace(sc, { action: 'commit', target: 5 });
    ok('commitment above 0 refused', r.status === 422 && /between −100 and 0/.test((await r.json()).error));
    r = await workspace(sc, { action: 'commit', target: '' });
    ok('empty commitment refused', r.status === 422);
    r = await workspace(sc, { action: 'commit', target: -7.5, note: 'finish checklist on time' });
    cm = (await r.json()).result;
    ok('employee saves their commitment for next week', r.status === 200 && cm.next && cm.next.target === -7.5 && /^Employee/.test(cm.next.by), cm);
    j = await call(mc, 'api_emCommits');
    ok('HR / Director see the employee\'s commitment', j.ok && j.result.list.some(c => c.empId === 'ID-1' && c.week === cm.weeks.next && c.target === -7.5));
    r = await workspace(pc, { action: 'commits' });
    ok('another employee does not see it as theirs', !((await r.json()).result.next || {}).note);
    j = await call(mc, 'api_mailSetup', { user: 'x@example.com', pass: 'abcdabcdabcdabcd' });
    ok('only Director or HR can set the email password', !j.ok && /Only the Director or HR/.test(j.error), j);
    j = await call(mc, 'api_mailStatus');
    ok('email status shows not set up, no password', j.ok && j.result.configured === false && !('pass' in j.result));
    j = await call(mc, 'api_helpTickets');
    ok('Help Desk list shows the saved request, default recipient', j.ok && j.result.rows.some(t => t.id === receipt.id && t.file === 'pdf' && !t.sent) && j.result.recipient === 'pc.zvsteels@gmail.com', j.error);
    j = await call(mc, 'api_saveSettings', { HELPDESK_EMAIL: 'not-an-email' });
    ok('Help Desk email must be valid', !j.ok);
    await call(mc, 'api_saveSettings', { HELPDESK_EMAIL: 'helpdesk@example.com' });
    ok('Help Desk email can be changed', (await call(mc, 'api_helpTickets')).result.recipient === 'helpdesk@example.com');
    j = await call(mc, 'api_helpResend', receipt.id);
    ok('send again explains that email is not set up', !j.ok && /not set up/.test(j.error));
    r = await get('/admin/help-file?id=' + receipt.id, { headers: { cookie: mc } });
    ok('admin opens the attached file', r.status === 200 && r.headers.get('content-type') === 'application/pdf');
    r = await get('/admin/help-file?id=' + receipt.id, { headers: { cookie: sc } });
    ok('employee cannot open Help Desk files', r.status === 302);
    for (let i = 0; i < 8; i++) await login('director@example.com', 'bad-' + i);
    r = await login('director@example.com', 'test-pass-123');
    ok('8 wrong tries → locked for 15 minutes', r.status === 401 && /Too many/.test(await r.text()));
  } finally { srv.kill(); await new Promise(s => srv.on('exit', s)); }

  r = cli(['user-off', 'staff@example.com']);
  ok('switch an account off', r.status === 0);
  r = cli(['users']);
  ok('users list shows accounts, no hashes', /director@example\.com/.test(r.stdout) && !/scrypt/.test(r.stdout));

  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(fail ? `AUTH TESTS FAILED ${fail}/${n}` : `AUTH TESTS OK ${n}/${n}`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
