import test from 'node:test';
import assert from 'node:assert/strict';
import { api } from '../src/api.js';
import { canManageAllBooking, canManageMyBooking, canShowBookingActions, canViewMyBookings, visibleMyBookings } from '../src/my-bookings.js';

const ownedConfirmed = { booking_id: 3, status: 'Confirmed', can_edit: true };
const otherConfirmed = { booking_id: 8, status: 'Confirmed', can_edit: false };

test('My Bookings navigation is Organizer-only', () => {
  assert.equal(canViewMyBookings('Organizer'), true);
  assert.equal(canViewMyBookings('Admin'), false);
});

test('Organizer My Bookings view only accepts rows marked owned by the backend', () => {
  assert.deepEqual(visibleMyBookings('Organizer', [ownedConfirmed, otherConfirmed]), [ownedConfirmed]);
  assert.deepEqual(visibleMyBookings('Admin', [ownedConfirmed, otherConfirmed]), []);
});

test('Edit and Cancel actions are enabled only for owned confirmed Organizer bookings', () => {
  assert.equal(canManageMyBooking('Organizer', ownedConfirmed), true);
  assert.equal(canManageMyBooking('Organizer', otherConfirmed), false);
  assert.equal(canManageMyBooking('Admin', ownedConfirmed), false);
  assert.equal(canManageMyBooking('Organizer', { ...ownedConfirmed, status: 'Cancelled' }), false);
});

test('All Bookings actions are Admin-only, including for an Organizer-owned booking', () => {
  assert.equal(canShowBookingActions('Organizer', false), false);
  assert.equal(canShowBookingActions('Admin', false), true);
  assert.equal(canShowBookingActions('Organizer', true), true);
  assert.equal(canManageAllBooking('Organizer', ownedConfirmed), false);
  assert.equal(canManageAllBooking('Admin', otherConfirmed), true);
  assert.equal(canManageAllBooking('Admin', { ...otherConfirmed, status: 'Cancelled' }), false);
});

test('My Bookings reuses the authenticated list, edit, and cancel API routes', async () => {
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  try {
    await api.myBookings();
    await api.editMyBooking(3, { eventName: 'Updated event' });
    await api.cancelMyBooking(3);
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.deepEqual(calls.map((call) => call.url), [
    '/api/my-bookings', '/api/my-bookings/3/edit', '/api/my-bookings/3/cancel',
  ]);
  assert.equal(calls[0].options.credentials, 'include');
  assert.deepEqual(JSON.parse(calls[1].options.body), { eventName: 'Updated event' });
  assert.deepEqual(JSON.parse(calls[2].options.body), {});
});
