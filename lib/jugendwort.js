const EVENT_ID = "jugendwort-8c-cucuri-2";
const CANDIDATES = [
  ["skyrr", "Skyrr"], ["trei", "Trei"], ["schrobl", "Schrobl"], ["coauntry", "Coauntry"],
  ["hierherueber", "Hierherüber"], ["lan", "Lan"], ["use", "Use"], ["in-deckung", "In deckung"],
  ["saerie", "Särie"], ["dreirig", "Dreirig"],
].map(([id, name]) => ({ id, name }));
const ARCHIVE = { id: "jugendwort-7c", name: "Trei", votes: 6 };

function finalResult(choices, candidates = CANDIDATES) {
  const counts = new Map(candidates.map(({ id }) => [id, 0]));
  let total = 0;
  for (const id of choices) {
    if (!counts.has(id)) continue;
    counts.set(id, counts.get(id) + 1);
    total++;
  }
  const standings = candidates.map(({ id, name }) => {
    const votes = counts.get(id);
    return { id, name, votes, percent: total ? Math.round(votes * 1000 / total) / 10 : 0 };
  }).sort((a, b) => b.votes - a.votes);
  return { total, standings, winners: total ? standings.filter(({ votes }) => votes === standings[0].votes).map(({ id }) => id) : [] };
}

function mountJugendwort(app, { bearerAccount, events, databaseNow = () => "$$NOW" }) {
  const event = { _id: EVENT_ID };
  let initialization;

  function initialize() {
    initialization ??= events.updateOne(event, { $setOnInsert: { votes: {} } }, { upsert: true })
      .catch((err) => {
        if (err.code === 11000) return; // Eine andere Instanz hat denselben Event-Datensatz erstellt.
        initialization = undefined;
        throw err;
      });
    return initialization;
  }

  async function publish() {
    await initialize();
    const now = databaseNow();
    return events.findOneAndUpdate({ ...event, opensAt: { $exists: false } },
      [{ $set: { opensAt: now, closesAt: { $dateAdd: { startDate: now, unit: "hour", amount: 168 } } } }],
      { returnDocument: "after", projection: { opensAt: 1, closesAt: 1 } });
  }

  async function finalizeIfDue() {
    await initialize();
    const now = databaseNow();
    // Auswertung und Sperre erfolgen im selben Dokument wie die Stimmabgabe.
    await events.updateOne({ ...event, opensAt: { $type: "date" }, closesAt: { $type: "date" },
      finalizedAt: { $exists: false }, $expr: { $gte: [now, "$closesAt"] } },
      [{ $set: { finalizedAt: now } }]);
  }

  async function readState(userId) {
    await finalizeIfDue();
    const now = databaseNow();
    const closed = { $ne: [{ $type: "$finalizedAt" }, "missing"] };
    const projection = { _id: 0, serverNow: now, opensAt: 1, closesAt: 1, closed,
      published: { $eq: [{ $type: "$opensAt" }, "date"] } };
    if (userId) {
      projection.selection = { $ifNull: [`$votes.${userId}`, null] };
      projection.choices = {
        $cond: [closed, { $map: { input: { $objectToArray: "$votes" }, as: "vote", in: "$$vote.v" } }, "$$REMOVE"],
      };
    }
    const [state] = await events.aggregate([{ $match: event }, { $project: projection }]).toArray();
    const result = Array.isArray(state.choices) ? finalResult(state.choices) : undefined;
    delete state.choices;
    return result ? { ...state, result } : state;
  }

  function handle(fn) {
    return async (req, res) => {
      res.set("Cache-Control", "no-store");
      try { await fn(req, res); }
      catch (err) {
        console.error("Jugendwort-Anfrage fehlgeschlagen:", err.name);
        res.status(503).json({ error: "Die Abstimmung ist gerade nicht erreichbar." });
      }
    };
  }

  app.get("/api/jugendwort", handle(async (req, res) => {
    const account = await bearerAccount(req);
    if (!account) return res.status(401).json({ error: "Bitte bei Cucuri einloggen." });
    const state = await readState();
    if (String((await bearerAccount(req))?._id) !== String(account._id)) return res.status(401).json({ error: "Bitte bei Cucuri einloggen." });
    res.json({ id: EVENT_ID, className: "8c", schoolYear: "2026/27", candidates: CANDIDATES, archive: ARCHIVE, ...state });
  }));

  app.get("/api/jugendwort/ballot", handle(async (req, res) => {
    const account = await bearerAccount(req);
    if (!account) return res.status(401).json({ error: "Bitte bei Cucuri einloggen." });
    const state = await readState(String(account._id));
    if (String((await bearerAccount(req))?._id) !== String(account._id)) return res.status(401).json({ error: "Bitte bei Cucuri einloggen." });
    res.json(state);
  }));

  app.put("/api/jugendwort/ballot", handle(async (req, res) => {
    const account = await bearerAccount(req);
    if (!account) return res.status(401).json({ error: "Bitte bei Cucuri einloggen." });
    const userId = String(account._id);
    const { candidateId } = req.body || {};
    if (!req.is("json") || Object.keys(req.body || {}).length !== 1 || !CANDIDATES.some(({ id }) => id === candidateId)) {
      return res.status(400).json({ error: "Bitte ein gültiges Jugendwort auswählen." });
    }
    await initialize();
    const currentAccount = await bearerAccount(req);
    if (String(currentAccount?._id) !== userId) return res.status(401).json({ error: "Bitte bei Cucuri einloggen." });
    const now = databaseNow();
    const update = await events.updateOne({ ...event, opensAt: { $type: "date" }, closesAt: { $type: "date" },
      finalizedAt: { $exists: false }, $expr: { $and: [{ $gte: [now, "$opensAt"] }, { $lt: [now, "$closesAt"] }] },
    }, { $set: { [`votes.${userId}`]: candidateId } });
    if (!update.matchedCount) {
      await finalizeIfDue();
      return res.status(409).json({ error: "Die Abstimmung ist derzeit nicht geöffnet." });
    }
    res.json({ selection: candidateId });
  }));

  async function adminOverview() {
    const state = await readState("000000000000000000000000");
    const { selection, ...summary } = state;
    return { ...summary, id: EVENT_ID, title: "Jugendwort der 8c", archive: ARCHIVE, candidates: CANDIDATES };
  }
  return { finalizeIfDue, adminOverview, publish };
}

module.exports = { EVENT_ID, mountJugendwort, finalResult, archive: ARCHIVE };
