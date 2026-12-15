import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { api, setExpectedIdentity } from '../src/api.js';
import { auditChangeRows, canViewBookingHistory } from '../src/booking-history.js';

test('Booking History page is Admin-only', () => {
  assert.equal(canViewBookingHistory('Admin'), true);
  assert.equal(canViewBookingHistory('Organizer'), false);
});

test('audit edit rows show previous and updated values', () => {
  assert.deepEqual(auditChangeRows({ action: 'Edited', changes: { fields: {
    event_name: { previous: 'Old seminar', updated: 'New seminar' },
    attendees: { previous: 20, updated: 35 },
  } } }), [
    { field: 'event_name', previous: 'Old seminar', updated: 'New seminar' },
    { field: 'attendees', previous: 20, updated: 35 },
  ]);
  assert.equal(auditChangeRows({ action: 'Created', changes: { updated: { date: '2026-11-30' } } })[0].previous, '—');
});

test('booking history API passes search and filters with authenticated credentials', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  setExpectedIdentity('Admin', 'admin');
  try {
    await api.bookingHistory({ event: 'seminar', organizer: 'alice', action: 'Edited', start_date: '2026-11-01' });
  } finally {
    globalThis.fetch = originalFetch;
    setExpectedIdentity(null, null);
  }
  assert.equal(calls[0].url, '/api/booking-history?event=seminar&organizer=alice&action=Edited&start_date=2026-11-01');
  assert.equal(calls[0].options.credentials, 'include');
});

test('Admin Booking History view displays audit actor, snapshots, filters and states', async () => {
  const app = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  const nav = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(nav, /data-view="booking-history" data-role-only="Admin"[^>]*>[\s\S]*?Booking History/);
  assert.match(app, /entry\.actor_username/);
  assert.match(app, /change\.previous/);
  assert.match(app, /change\.updated/);
  assert.match(app, /name="organizer"/);
  assert.match(app, /name="action"/);
  assert.match(app, /name="start_date"/);
  assert.match(app, /No booking history found/);
  assert.match(app, /inlineError\(state\.bookingHistoryError\)/);
  assert.match(app, /'booking-history'.*role !== 'Admin'/);
});
