const { randomUUID } = require("node:crypto");

const MINUTE_MS = 60_000;
const CHAT_XP = 3;

// Die App übergibt serverseitig ermittelte Account-IDs. Ein Account hat pro
// Aktivität genau einen Zeitanker, auch wenn mehrere Sockets beteiligt sind.
function createActivityXp({ now, award }) {
  const onlineSince = new Map();
  const voiceSince = new Map();
  const pending = new Map();

  function collect(timers, time, rate, totals) {
    for (const [id, since] of timers) {
      const minutes = Math.floor((time - since) / MINUTE_MS);
      if (minutes <= 0) continue;
      timers.set(id, since + minutes * MINUTE_MS);
      totals.set(id, (totals.get(id) || 0) + minutes * rate);
    }
  }

  function settle(time) {
    const totals = new Map();
    collect(onlineSince, time, 1, totals);
    collect(voiceSince, time, 2, totals);
    for (const [id, xp] of totals) {
      if (!pending.has(id)) pending.set(id, { queued: 0 });
      pending.get(id).queued += xp;
    }
    return Promise.all(Array.from(pending, async ([id, entry]) => {
      if (entry.inFlight) return;
      if (!entry.batch) {
        entry.batch = { xp: entry.queued, key: randomUUID() };
        entry.queued = 0;
      }
      entry.inFlight = true;
      try {
        await award(id, entry.batch.xp, entry.batch.key);
        entry.batch = null;
        if (!entry.queued) pending.delete(id);
      } finally {
        entry.inFlight = false;
      }
    }));
  }

  function reconcile(timers, ids, time) {
    for (const id of timers.keys()) if (!ids.has(id)) timers.delete(id);
    for (const id of ids) if (!timers.has(id)) timers.set(id, time);
  }

  return {
    tick: () => settle(now()),
    sync(online, voice) {
      const time = now();
      const settled = settle(time);
      reconcile(onlineSince, online, time);
      reconcile(voiceSince, voice, time);
      return settled;
    },
  };
}

module.exports = { createActivityXp, MINUTE_MS, CHAT_XP };
