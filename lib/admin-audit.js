const { ObjectId } = require("mongoose").mongo;
const RETENTION_SECONDS = 90 * 24 * 60 * 60;

function createAdminAudit(db) {
  const records = db.collection("admin_audit");
  return {
    index: () => records.createIndex({ at: 1 }, { expireAfterSeconds: RETENTION_SECONDS }),
    begin: (event) => records.insertOne({ ...event, at: new Date(), status: "pending" }),
    finish: (id, status, change) => records.updateOne({ _id: id }, { $set: { status, change } }),
    recent: (limit = 100) => records.find({}, { projection: { _id: 0 } }).sort({ at: -1 }).limit(limit).toArray(),
    async search({ status, kind, query, before }) {
      const filter = {};
      if (["pending", "success", "error"].includes(status)) filter.status = status;
      if (["user", "chat", "voice", "poll", "system", "invite", "report", "calendar", "games"].includes(kind)) filter.type = { $regex: "^" + kind + "\\." };
      if (query) {
        const literal = query.slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        filter.$or = ["type", "target", "change", "reason"].map((key) => ({ [key]: { $regex: literal, $options: "i" } }));
      }
      if (/^[a-f0-9]{24}$/i.test(before || "")) filter._id = { $lt: new ObjectId(before) };
      const items = await records.find(filter).sort({ _id: -1 }).limit(51).toArray();
      const page = items.slice(0, 50);
      return { items: page, next: items.length > 50 ? String(page.at(-1)._id) : null };
    },
  };
}

module.exports = { createAdminAudit, RETENTION_SECONDS };
