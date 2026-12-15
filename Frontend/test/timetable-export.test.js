import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { api, setExpectedIdentity } from '../src/api.js';
import { canExportTimetable, timetablePrintDocument } from '../src/timetable-export.js';

test('timetable export controls are Admin-only', () => {
  assert.equal(canExportTimetable('Admin'), true);
  assert.equal(canExportTimetable('Organizer'), false);
});

test('print document has CAMPUSFLOW headings, safe fields, sorted records and empty state', () => {
  const html = timetablePrintDocument([
    { booking_id: 2, event: 'Later <event>', date: '2026-11-03', start: '13:00', end: '14:00', resource: 'Lab 2', organizer: 'alice', status: 'Confirmed' },
    { booking_id: 1, event: 'Earlier & event', date: '2026-11-02', start: '09:00', end: '10:00', resource: 'Lab 1', organizer: 'bob', status: 'Confirmed' },
  ], '2026-11-01', '2026-11-30');
  assert.ok(html.indexOf('Earlier &amp; event') < html.indexOf('Later &lt;event&gt;'));
  for (const text of ['CAMPUSFLOW', 'CS Department Timetable', 'Event name', 'Event date', 'Start time',
    'End time', 'Allocated room', 'Organizer', 'Booking status', 'alice', 'Confirmed']) {
    assert.ok(html.includes(text), `missing ${text}`);
  }
  assert.match(timetablePrintDocument([], '2026-11-01', '2026-11-30'), /No timetable records for the selected date range/);
});

test('export API uses the selected date range and downloads an authenticated XLSX', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    if (String(url).includes('format=xlsx')) {
      return new Response(new Blob(['workbook']), { status: 200, headers: {
        'Content-Disposition': 'attachment; filename="campusflow-timetable-2026-11-01-2026-11-30.xlsx"',
      } });
    }
    return new Response(JSON.stringify({ bookings: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  setExpectedIdentity('Admin', 'admin');
  try {
    await api.timetableExport({ start_date: '2026-11-01', end_date: '2026-11-30' });
    const workbook = await api.timetableExport({ start_date: '2026-11-01', end_date: '2026-11-30', format: 'xlsx' });
    assert.equal(await workbook.blob.text(), 'workbook');
    assert.match(workbook.filename, /campusflow-timetable-2026-11-01-2026-11-30\.xlsx/);
  } finally {
    globalThis.fetch = originalFetch;
    setExpectedIdentity(null, null);
  }
  assert.deepEqual(calls.map(({ url }) => url), [
    '/api/timetable/export?start_date=2026-11-01&end_date=2026-11-30&format=json',
    '/api/timetable/export?start_date=2026-11-01&end_date=2026-11-30&format=xlsx',
  ]);
  assert.ok(calls.every(({ options }) => options.credentials === 'include'));
});

test('Admin timetable provides range controls and both export actions', async () => {
  const source = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  assert.match(source, /canExportTimetable\(state\.role\)/);
  assert.match(source, /timetable-export-start/);
  assert.match(source, /timetable-export-end/);
  assert.match(source, /export-timetable-pdf/);
  assert.match(source, /export-timetable-xlsx/);
  assert.match(source, /api\.timetableExport/);
});
