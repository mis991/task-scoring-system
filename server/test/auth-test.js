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
const env = Object.assign({}, process.env, { DATA_DIR: TMP, PORT: '8097', NO_JOBS: '1', APP_PASSWORD: '', BASE_URL: 'http://localhost:8097', ZV_ENV_FILE: path.join(TMP, 'none.env') });
const cli = (args, input) => spawnSync(process.execPath, ['cli.js', ...args], { cwd: ROOT, env, input, encoding: 'utf8' });
const B = 'http://localhost:8097';
const get = (p, o) => fetch(B + p, Object.assign({ redirect: 'manual' }, o));
const login = (email, password) => get('/login', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ email, password, next: '/' }) });
const rpc = (cookie, fn) => get('/rpc', { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'ZVTaskHub', cookie: cookie || '' }, body: JSON.stringify({ fn, args: [] }) });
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
    ok('employee account → "coming soon", not the dashboard', r.status === 200 && /not open yet/.test(await r.text()));
    r = await rpc(sc, 'api_emScore');
    ok('employee cannot call the API', r.status === 401);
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
