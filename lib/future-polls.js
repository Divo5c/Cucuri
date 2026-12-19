const { ObjectId } = require("mongoose").mongo;
const { archive, finalResult } = require("./jugendwort");

function registerFuturePolls(app, { future, bearerAccount }) {
  const fileId = (value) => /^[a-f0-9]{24}$/i.test(value) ? new ObjectId(value) : null;
  const pollFilter = (value) => ({ _id: fileId(value), status: "published" });
  const closed = { $gte: ["$$NOW", "$closesAt"] };
  const beforeStart = { $lt: ["$$NOW", "$opensAt"] };
  const listProjection = { title: 1, opensAt: 1, closesAt: 1 };
  const toChoices = (names) => names.map((name, index) => ({ id: "c" + index, name }));
  const current = async (req, userId) => String((await bearerAccount(req))?._id) === userId;
  const denied = (res) => res.status(401).json({ error: "Bitte bei Cucuri einloggen." });

  function authorized(handler) {
    return async (req, res) => {
      res.set("Cache-Control", "no-store");
      try {
        const account = await bearerAccount(req);
        if (!account) return denied(res);
        await handler(req, res, String(account._id));
      } catch {
        res.status(503).json({ error: "Die Abstimmung ist gerade nicht erreichbar." });
      }
    };
  }
  async function getPoll(key, userId, ballot) {
    const projection = { ...listProjection, candidates: 1, serverNow: "$$NOW", beforeStart, closed };
    if (ballot) {
      projection.selection = { $ifNull: ["$votes." + userId, null] };
      projection.choices = {
        $cond: [closed, { $map: { input: { $objectToArray: { $ifNull: ["$votes", {}] } }, as: "vote", in: "$$vote.v" } }, "$$REMOVE"],
      };
    }
    const [value] = await future.aggregate([{ $match: pollFilter(key) }, { $project: projection }]).toArray();
    if (!value) return null;
    const { _id, choices, candidates, ...state } = value;
    if (ballot) return Array.isArray(choices) ? { ...state, result: finalResult(choices, toChoices(candidates)) } : state;
    return { ...state, id: String(_id), candidates: toChoices(candidates), archive };
  }

  app.get("/api/jugendwort/events", authorized(async (req, res, userId) => {
    const events = await future.find({ status: "published" }, { projection: listProjection }).sort({ opensAt: 1 }).limit(80).toArray();
    if (!await current(req, userId)) return denied(res);
    res.json(events);
  }));
  app.get("/api/jugendwort/events/:id", authorized(async (req, res, userId) => {
    const event = await getPoll(req.params.id, userId, false);
    if (!await current(req, userId)) return denied(res);
    res.status(event ? 200 : 404).json(event || { error: "Abstimmung nicht gefunden." });
  }));
  app.get("/api/jugendwort/events/:id/ballot", authorized(async (req, res, userId) => {
    const state = await getPoll(req.params.id, userId, true);
    if (!await current(req, userId)) return denied(res);
    res.status(state ? 200 : 404).json(state || { error: "Abstimmung nicht gefunden." });
  }));
  app.put("/api/jugendwort/events/:id/ballot", authorized(async (req, res, userId) => {
    const { candidateId } = req.body || {};
    if (!req.is("json") || Object.keys(req.body || {}).length !== 1 || typeof candidateId !== "string" ||
        !/^c(?:[0-9]|1[0-9])$/.test(candidateId)) return res.status(400).json({ error: "Ungültige Auswahl." });
    const index = Number(candidateId.slice(1));
    if (!await current(req, userId)) return denied(res);
    const updated = await future.updateOne({ ...pollFilter(req.params.id),
      $expr: { $and: [{ $gte: ["$$NOW", "$opensAt"] }, { $lt: ["$$NOW", "$closesAt"] }, { $lt: [index, { $size: "$candidates" }] }] },
    }, { $set: { ["votes." + userId]: candidateId } });
    if (!updated.matchedCount) return res.status(409).json({ error: "Abstimmung geschlossen oder Auswahl ungültig." });
    res.json({ selection: candidateId });
  }));
}

module.exports = { registerFuturePolls };
