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
    ok('employee can complete their own task', !!own && (await workspace(sc, { action:'done',type:'del',id:own.id })).status === 200);
    const saved = (await (await workspace(sc, { action:'tasks' })).json()).result.tasks;
    ok('completion is saved and reflected in task list', !!own && saved.some(t=>t.id===own.id && t.done));
    const afterDone = tally(saved);
    ok('saved completion moves exactly one task from pending to completed', afterDone.pending===beforeDone.pending-1 &&
      afterDone.done===beforeDone.done+1 && afterDone.overdue===beforeDone.overdue);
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
