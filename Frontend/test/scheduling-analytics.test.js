import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { api, setExpectedIdentity } from '../src/api.js';
import { canViewSchedulingAnalytics, monthlyTrendBars } from '../src/scheduling-analytics.js';

test('Scheduling Analytics is restricted to Admin accounts', () => {
  assert.equal(canViewSchedulingAnalytics('Admin'), true);
  assert.equal(canViewSchedulingAnalytics('Organizer'), false);
  assert.equal(canViewSchedulingAnalytics(null), false);
});

test('monthly chart scales only the actual confirmed-event values', () => {
  assert.deepEqual(monthlyTrendBars([
    { month: '2026-10', confirmed_events: 0 },
    { month: '2026-11', confirmed_events: 2 },
    { month: '2026-12', confirmed_events: 4 },
  ]), [
    { month: '2026-10', confirmed_events: 0, bar_percent: 0 },
    { month: '2026-11', confirmed_events: 2, bar_percent: 50 },
    { month: '2026-12', confirmed_events: 4, bar_percent: 100 },
  ]);
  assert.deepEqual(monthlyTrendBars([{ month: '2026-10', confirmed_events: 0 }])[0].bar_percent, 0);
});

test('analytics API sends the selected inclusive date range with authenticated credentials', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    return new Response(JSON.stringify({ summary: {} }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  setExpectedIdentity('Admin', 'admin');
  try {
    await api.schedulingAnalytics({ start_date: '2026-11-01', end_date: '2026-11-30' });
  } finally {
    globalThis.fetch = originalFetch;
    setExpectedIdentity(null, null);
  }
  assert.equal(calls[0].url, '/api/analytics/scheduling?start_date=2026-11-01&end_date=2026-11-30');
  assert.equal(calls[0].options.credentials, 'include');
});

test('Admin analytics view uses backend metrics and includes empty and error states', async () => {
  const app = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  const nav = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(nav, /data-view="scheduling-analytics" data-role-only="Admin"[^>]*>[\s\S]*?Scheduling Analytics/);
  assert.match(app, /summary\.total_events/);
  assert.match(app, /summary\.confirmed_events/);
  assert.match(app, /summary\.open_conflicts/);
  assert.match(app, /summary\.resolved_conflicts/);
  assert.match(app, /No active rooms/);
  assert.match(app, /No confirmed bookings/);
  assert.match(app, /inlineError\(state\.analyticsError\)/);
  assert.match(app, /10 hours per active room per calendar day/);
  assert.match(app, /'scheduling-analytics'.*role !== 'Admin'/);
});
