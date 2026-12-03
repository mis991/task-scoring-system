'use strict';
// Only ONE process may use the database at a time (the server keeps it in memory). data/server.pid guards that.
const fs = require('fs');
const path = require('path');
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
function acquire(dataDir, who) {
  fs.mkdirSync(dataDir, { recursive: true });
  const f = path.join(dataDir, 'server.pid');
  if (fs.existsSync(f)) {
    const [pid, by] = fs.readFileSync(f, 'utf8').trim().split(' ');
    if (+pid && +pid !== process.pid && alive(+pid)) {
      throw new Error('The database is in use by ' + (by || 'another process') + ' (pid ' + pid + '). Stop it first (e.g. sudo systemctl stop zv-task-hub).');
    }
  }
  fs.writeFileSync(f, process.pid + ' ' + who);
  const release = () => { try { if (fs.readFileSync(f, 'utf8').startsWith(process.pid + ' ')) fs.unlinkSync(f); } catch (e) { /* gone */ } };
  process.on('exit', release);
  return release;
}
module.exports = { acquire };
