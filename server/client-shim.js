/* google.script.run for the server version: same calls, sent to /rpc (the page code is unchanged). */
(function () {
  function runner(ok, fail) {
    return new Proxy({}, {
      get: function (_, name) {
        if (name === 'withSuccessHandler') return function (f) { return runner(f, fail); };
        if (name === 'withFailureHandler') return function (f) { return runner(ok, f); };
        if (name === 'withUserObject') return function () { return runner(ok, fail); };
        return function () {
          var args = Array.prototype.slice.call(arguments);
          var tries = 0;
          (function go() {
            fetch('rpc', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-requested-with': 'ZVTaskHub' }, body: JSON.stringify({ fn: name, args: args }) })
              .then(function (r) {
                if (r.status === 401) { throw new Error('Login required — please reload the page.'); }
                return r.json().catch(function () { throw new Error('Server error (' + r.status + ') — please try again.'); });
              })
              .then(function (j) {
                if (j && j.ok) { ok && ok(j.result); }
                else { fail && fail(new Error((j && j.error) || 'Server error')); }
              })
              .catch(function (e) {
                // network drop (Wi-Fi, server restart): read-only calls are retried; changes are never sent twice
                if (/^api_(bootstrap|emScore|emp_get|previewSchedule)$/.test(name) && tries++ < 3 && !/Login/.test(e.message)) return setTimeout(go, 1500 * tries);
                fail && fail(e instanceof TypeError ? new Error('No connection to the server — check the internet and try again.') : e);
              });
          })();
        };
      }
    });
  }
  window.google = { script: { run: runner(null, null), host: { close: function () {}, setHeight: function () {} } } };
})();
