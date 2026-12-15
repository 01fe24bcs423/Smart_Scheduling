import test from 'node:test';
import assert from 'node:assert/strict';
import { api, setExpectedIdentity } from '../src/api.js';
import { logoutAfterServerConfirmation, logoutFailureMessage } from '../src/logout.js';

test('logout uses the POST JSON endpoint and clears local state only after server confirmation', async () => {
  const calls = [];
  const originalFetch = globalThis.fetch;
  setExpectedIdentity('Organizer', 'alice');
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    return new Response(JSON.stringify({ ok: true }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
  };
  let cleared = false;
  try {
    await logoutAfterServerConfirmation(api.logout, () => { cleared = true; });
  } finally {
    globalThis.fetch = originalFetch;
    setExpectedIdentity(null, null);
  }
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/api/logout');
  assert.equal(calls[0].options.method, 'POST');
  assert.equal(calls[0].options.credentials, 'include');
  assert.deepEqual(JSON.parse(calls[0].options.body), {});
  assert.equal(cleared, true);
});

test('server and network logout failures preserve local auth state and report the right failure', async () => {
  const originalFetch = globalThis.fetch;
  let cleared = false;
  globalThis.fetch = async () => new Response(JSON.stringify({ error: 'Session store unavailable' }), {
    status: 503, headers: { 'Content-Type': 'application/json' },
  });
  try {
    await assert.rejects(
      logoutAfterServerConfirmation(api.logout, () => { cleared = true; }),
      (error) => {
        assert.equal(error.status, 503);
        assert.match(logoutFailureMessage(error), /Logout failed \(HTTP 503\): Session store unavailable/);
        return true;
      },
    );
    assert.equal(cleared, false);

    globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
    await assert.rejects(
      logoutAfterServerConfirmation(api.logout, () => { cleared = true; }),
      (error) => {
        assert.match(logoutFailureMessage(error), /Could not reach the server to log out/);
        return true;
      },
    );
    assert.equal(cleared, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
