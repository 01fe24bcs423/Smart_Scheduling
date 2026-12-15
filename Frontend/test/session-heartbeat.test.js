import test from 'node:test';
import assert from 'node:assert/strict';
import { createHeartbeatController } from '../src/session-heartbeat.js';

function fakeScheduler() {
  const timers = [];
  return {
    timers,
    schedule(callback, delay) {
      const timer = { callback, delay, cancelled: false };
      timers.push(timer);
      return timer;
    },
    cancel(timer) { timer.cancelled = true; },
  };
}

test('delayed background heartbeat can be resumed immediately without expiring an idle Organizer', async () => {
  const scheduler = fakeScheduler();
  let heartbeats = 0;
  let expired = 0;
  const controller = createHeartbeatController({
    heartbeat: async () => { heartbeats += 1; },
    isCurrent: () => true,
    onExpired: () => { expired += 1; },
    intervalMs: 60_000,
    schedule: scheduler.schedule,
    cancel: scheduler.cancel,
  });
  await controller.start();
  assert.equal(heartbeats, 1);
  assert.equal(scheduler.timers.at(-1).delay, 60_000);
  // Simulate a browser throttling the scheduled timer while the tab is hidden.
  await controller.resume();
  assert.equal(heartbeats, 2);
  assert.equal(expired, 0);
  controller.stop();
  assert.equal(scheduler.timers.at(-1).cancelled, true);
});

test('a stale heartbeat response cannot log out a newer account session', async () => {
  let current = true;
  let rejectHeartbeat;
  let expired = 0;
  const controller = createHeartbeatController({
    heartbeat: () => new Promise((_, reject) => { rejectHeartbeat = reject; }),
    isCurrent: () => current,
    onExpired: () => { expired += 1; },
    schedule: () => 1,
    cancel: () => {},
  });
  const pending = controller.start();
  current = false; // State changed during an Admin/Organizer account switch.
  rejectHeartbeat(Object.assign(new Error('Session expired'), { status: 401 }));
  await pending;
  assert.equal(expired, 0);
  controller.stop();
});

test('a current session that the backend genuinely invalidated is sent to login', async () => {
  let expiredError = null;
  const controller = createHeartbeatController({
    heartbeat: async () => { throw Object.assign(new Error('Session expired'), { status: 401 }); },
    isCurrent: () => true,
    onExpired: (error) => { expiredError = error; controller.stop(); },
    schedule: () => 1,
    cancel: () => {},
  });
  await controller.start();
  assert.equal(expiredError?.status, 401);
});
