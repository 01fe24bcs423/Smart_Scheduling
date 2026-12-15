export function createHeartbeatController({
  heartbeat,
  isCurrent,
  onExpired,
  intervalMs = 60_000,
  schedule = (callback, delay) => window.setTimeout(callback, delay),
  cancel = (timer) => window.clearTimeout(timer),
}) {
  let stopped = true;
  let inFlight = false;
  let timer = null;

  async function pulse() {
    if (stopped || inFlight || !isCurrent()) return;
    if (timer !== null) {
      cancel(timer);
      timer = null;
    }
    inFlight = true;
    try {
      await heartbeat();
    } catch (error) {
      if (error?.status === 401 && isCurrent()) onExpired(error);
    } finally {
      inFlight = false;
      if (!stopped && isCurrent()) timer = schedule(pulse, intervalMs);
    }
  }

  return {
    start() {
      if (stopped) stopped = false;
      return pulse();
    },
    resume() {
      return pulse();
    },
    stop() {
      stopped = true;
      if (timer !== null) cancel(timer);
      timer = null;
    },
  };
}
