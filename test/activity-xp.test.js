const assert = require("node:assert/strict");
const test = require("node:test");
const { createActivityXp, MINUTE_MS } = require("../lib/activity-xp");

test("Passive XP behalten ihren Buchungsschlüssel nach einem unklaren Schreibfehler", async () => {
  let time = 0;
  const processed = new Set();
  const calls = [];
  let xp = 0;
  const activity = createActivityXp({
    now: () => time,
    async award(account, amount, key) {
      calls.push({ account, amount, key });
      if (processed.has(key)) return;
      processed.add(key);
      xp += amount;
      if (calls.length === 1) throw new Error("Bestätigung ging verloren");
    },
  });
  await activity.sync(new Set(["fixture"]), new Set());
  time += MINUTE_MS;
  await assert.rejects(activity.tick(), /Bestätigung ging verloren/);
  time += MINUTE_MS;
  await activity.tick();
  assert.deepEqual(calls[0], calls[1]);
  assert.equal(xp, 1);
  await activity.sync(new Set(), new Set());
  assert.equal(xp, 2);
  time += MINUTE_MS * 10;
  await activity.tick();
  assert.equal(xp, 2);
});
