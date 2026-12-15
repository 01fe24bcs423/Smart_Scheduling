import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { api } from '../src/api.js';
import { canViewConflictManagement, conflictCounts, filterConflicts } from '../src/conflict-management.js';

const rows = [
  { conflict_id: 1, resolution_status: 'Open' },
  { conflict_id: 2, resolution_status: 'Resolved' },
  { conflict_id: 3, resolution_status: 'Open' },
];

test('Conflict Management is Admin-only and its counts and filters reflect API records', () => {
  assert.equal(canViewConflictManagement('Admin'), true);
  assert.equal(canViewConflictManagement('Organizer'), false);
  assert.deepEqual(conflictCounts(rows), { total: 3, open: 2, resolved: 1 });
  assert.deepEqual(filterConflicts(rows, 'Open').map((row) => row.conflict_id), [1, 3]);
  assert.deepEqual(filterConflicts(rows, 'Resolved').map((row) => row.conflict_id), [2]);
  assert.equal(filterConflicts(rows, 'All').length, 3);
});

test('resolve endpoint sends only the supplied corrective action fields to the authenticated API', async () => {
  const originalFetch = globalThis.fetch;
  let request;
  globalThis.fetch = async (url, options) => {
    request = { url, options };
    return new Response(JSON.stringify({ status: 'RESOLVED', conflict_id: 42 }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
  };
  try {
    await api.resolveConflict(42, {
      action_taken: 'Equipment arranged',
      resolution_details: 'The requested projector was arranged before the event.',
      confirm_corrective_action: true,
    });
    assert.equal(request.url, '/api/conflicts/42/resolve');
    assert.equal(request.options.credentials, 'include');
    assert.deepEqual(JSON.parse(request.options.body), {
      action_taken: 'Equipment arranged',
      resolution_details: 'The requested projector was arranged before the event.',
      confirm_corrective_action: true,
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Admin navigation and resolution form remain gated by Admin checks', async () => {
  const [html, app, styles] = await Promise.all([
    readFile(new URL('../index.html', import.meta.url), 'utf8'),
    readFile(new URL('../src/app.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/styles.css', import.meta.url), 'utf8'),
  ]);
  assert.match(html, /data-view="conflict-management" data-role-only="Admin"/);
  assert.match(app, /canViewConflictManagement\(state\.role\)/);
  assert.match(app, /confirm_corrective_action/);
  assert.match(app, /data-action="manage-conflicts"/);
  assert.match(styles, /@media\(max-width:520px\).*conflict-management-toolbar/s);
});
