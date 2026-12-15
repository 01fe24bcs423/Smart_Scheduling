import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { api, setExpectedIdentity } from '../src/api.js';
import { canViewOrganizerManagement, filterOrganizers } from '../src/organizer-management.js';

test('Organizer Management is Admin-only', () => {
  assert.equal(canViewOrganizerManagement('Admin'), true);
  assert.equal(canViewOrganizerManagement('Organizer'), false);
});

test('Organizer search filters by username or email and status filters combine', () => {
  const organizers = [
    { username: 'alice', email: 'alice@campus.test', account_status: 'Approved', login_status: 'Online' },
    { username: 'bob', email: 'bob@campus.test', account_status: 'Pending', login_status: 'Offline' },
    { username: 'carol', email: 'carol@campus.test', account_status: 'Approved', login_status: 'Offline' },
  ];
  assert.deepEqual(filterOrganizers(organizers, { search: 'ALICE' }), [organizers[0]]);
  assert.deepEqual(filterOrganizers(organizers, { search: '@campus.test' }), organizers);
  assert.deepEqual(filterOrganizers(organizers, { accountStatus: 'Approved' }), [organizers[0], organizers[2]]);
  assert.deepEqual(filterOrganizers(organizers, { accountStatus: 'Approved' }), [organizers[0], organizers[2]]);
  assert.deepEqual(filterOrganizers(organizers, { search: 'alice', accountStatus: 'Approved' }), [organizers[0]]);
});

test('Organizer Management displays account status without login activity UI', async () => {
  const source = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  const view = source.split('function organizerManagementView() {')[1].split('\nfunction infoPage(')[0];
  assert.match(view, /Total Organizers/);
  assert.match(view, /Approved/);
  assert.match(view, /Pending/);
  assert.match(view, /Search Organizer/);
  assert.match(view, /Account status/);
  assert.doesNotMatch(view, /Currently online|logged_in|login_status|last_login_at|last_active_at|Login status|Last login|Last active|organizer-login-filter/);
});

test('Organizer management and heartbeat use authenticated endpoints', async () => {
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    return new Response(JSON.stringify({ counts: {}, organizers: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  try {
    await api.session();
    await api.organizerManagement();
    await api.activityHeartbeat();
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.deepEqual(calls.map((call) => call.url), ['/api/session', '/api/organizer-management', '/api/activity/heartbeat']);
  assert.ok(calls.every((call) => call.options.credentials === 'include'));
});

test('API responses for a different account invalidate stale tab state', async () => {
  const originalFetch = globalThis.fetch;
  setExpectedIdentity('Organizer', 'alice');
  globalThis.fetch = async () => new Response(JSON.stringify({ error: 'Access denied for your role' }), {
    status: 403,
    headers: {
      'Content-Type': 'application/json',
      'X-Campusflow-Role': 'Admin',
      'X-Campusflow-Username': 'admin',
    },
  });
  try {
    await assert.rejects(api.myBookings(), (error) => {
      assert.equal(error.status, 401);
      assert.equal(error.code, 'SESSION_CHANGED');
      assert.match(error.message, /changed in another tab/);
      return true;
    });
  } finally {
    globalThis.fetch = originalFetch;
    setExpectedIdentity(null, null);
  }
});
