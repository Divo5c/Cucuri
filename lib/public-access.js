function createRateLimit(limit, windowMs) {
  const entries = new Map();
  let nextSweep = 0;
  return function allow(key) {
    const now = Date.now();
    if (now >= nextSweep) {
      for (const [id, entry] of entries) if (now >= entry.until) entries.delete(id);
      nextSweep = now + windowMs;
    }
    let entry = entries.get(key);
    if (!entry || now >= entry.until) {
      if (!entry && entries.size >= 5000) return false;
      entry = { count: 0, until: now + windowMs };
      entries.set(key, entry);
    }
    if (entry.count >= limit) return false;
    entry.count++;
    return true;
  };
}

const ACTIVITY_WINDOW_MS = 15_000;
const ACTIVITY_WINDOWS = 8;

function createGuestActivity(publish) {
  const windows = [];
  let busy = false;
  let slots = 0;
  function flush() {
    windows.push(busy);
    if (windows.length > ACTIVITY_WINDOWS) windows.shift();
    busy = false;
    const next = windows.filter(Boolean).length;
    if (slots === next) return;
    slots = next;
    publish({ slots });
  }
  setInterval(flush, ACTIVITY_WINDOW_MS).unref();
  return { mark: () => { busy = true; }, snapshot: () => ({ slots }) };
}

module.exports = { createRateLimit, createGuestActivity };
