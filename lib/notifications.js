const { ObjectId } = require("mongoose").mongo;
const { memberAction, perMinute } = require("./community-rpc");
const { blockFilter } = require("./community-controls");
const { isId } = require("./chat-community");

const KINDS = ["reply", "mention", "gameInvite", "calendarReminder", "calendarConfirmed", "announcement", "levelUp"];
const settingGroups = {
  reply: ["reply"], mention: ["mention"], gameInvite: ["gameInvite"],
  calendar: ["calendarReminder", "calendarConfirmed"], announcement: ["announcement"], system: ["levelUp"],
};
const defaults = { sound: false, quiet: false, categories: Object.fromEntries(KINDS.map((kind) => [kind, true])) };
const retention = 30 * 86_400_000;

function createNotifications({ db, User, accountSockets, controls, sameMember, visible, respondInvite }) {
  const inbox = db.collection("community_notifications");
  const preferences = db.collection("community_notification_preferences");
  const options = { controls, sameMember, feature: "notifications", limit: perMinute(80) };
  const emit = (id, newEntry = false) => {
    if (controls.get().features.notifications === false) return;
    for (const socket of accountSockets(id)) socket.emit("notificationsChanged", { newEntry });
  };
  async function settings(recipient) {
    const stored = await preferences.findOne({ _id: recipient });
    return { sound: stored?.sound === true, quiet: stored?.quiet === true, categories: { ...defaults.categories, ...stored?.categories } };
  }
  async function notify(recipient, kind, target, source = null, distinct = "") {
    if (!isId(recipient) || source === recipient || !KINDS.includes(kind) || !isId(target) ||
      controls.get().features.notifications === false) return true;
    try {
      const owner = await User.findOne({ _id: recipient, ...blockFilter() }, "blockedUsers").lean();
      if (!owner || (source && owner.blockedUsers?.some((id) => String(id) === source))) return true;
      if (!(await settings(recipient)).categories[kind]) return true;
      const key = { recipient, kind, target, distinct };
      const now = new Date();
      const result = await inbox.updateOne(key, { $setOnInsert: { ...key, source, at: now, expiresAt: new Date(+now + retention),
        read: false, removed: false } }, { upsert: true });
      if (result.upsertedCount) emit(recipient, true);
      return true;
    } catch (error) {
      if (error.code !== 11000) console.error("Benachrichtigung konnte nicht gespeichert werden:", error.name);
      return error.code === 11000;
    }
  }
  async function announce(target) {
    if (controls.get().features.notifications === false) return;
    try {
      for await (const user of User.find(blockFilter(), "_id").lean().cursor({ batchSize: 30 })) {
        await notify(String(user._id), "announcement", target);
      }
    } catch (error) { console.error("Ankündigungsbenachrichtigung:", error.name); }
  }
  async function visibleRows(socket, member) {
    const rows = await inbox.find({ recipient: member.userId, removed: false, expiresAt: { $gt: new Date() } })
      .sort({ _id: -1 }).limit(200).toArray();
    const available = await visible(socket, rows);
    return rows.flatMap(({ _id, kind, target, at, read, distinct }) => {
      const id = String(_id);
      return available.has(id) ? [{ id, kind, target, at, read, distinct, details: available.get(id) }] : [];
    });
  }
  function attach(socket) {
    memberAction(socket, options, "notificationList", async ({ cursor, unreadOnly = false, limit = 20, summary = false }, member) => {
      if ((cursor != null && !isId(cursor)) || typeof unreadOnly !== "boolean" || typeof summary !== "boolean" ||
          !Number.isInteger(limit) || limit < 1 || limit > 200) return { error: "Ungültige Seite." };
      const [rows, prefs] = await Promise.all([visibleRows(socket, member), settings(member.userId)]);
      const unread = rows.filter((row) => !row.read).length;
      if (summary) return { unread, prefs };
      const after = cursor?.toLowerCase();
      const current = rows.filter((row) => (!after || row.id < after) && (!unreadOnly || !row.read));
      const page = current.slice(0, limit);
      return { rows: page, cursor: current.length > limit ? page.at(-1).id : null, unread, prefs };
    });
    memberAction(socket, options, "notificationChange", async ({ id, action }, member) => {
      const recipient = member.userId;
      if (!["read", "all", "remove"].includes(action) || (action !== "all" && !isId(id))) return;
      if (!sameMember(socket, member)) return;
      if (action === "all") await inbox.updateMany({ recipient, read: false }, { $set: { read: true } });
      else await inbox.updateOne({ _id: new ObjectId(id), recipient }, { $set: { [action === "remove" ? "removed" : "read"]: true } });
      emit(recipient);
      return { ok: true };
    });
    memberAction(socket, options, "notificationSettings", async ({ sound, quiet, categories, group, enabled }, member) => {
      let updates;
      if (group === undefined) {
        if (typeof sound !== "boolean" || typeof quiet !== "boolean" || !categories || typeof categories !== "object" ||
          !KINDS.every((kind) => typeof categories[kind] === "boolean")) return;
        updates = { sound, quiet, categories: Object.fromEntries(KINDS.map((kind) => [kind, categories[kind]])) };
      } else {
        if (typeof enabled !== "boolean") return;
        if (group === "sound" || group === "quiet") updates = { [group]: enabled };
        else if (Object.hasOwn(settingGroups, group)) {
          updates = Object.fromEntries(settingGroups[group].map((kind) => ["categories." + kind, enabled]));
        } else return;
      }
      if (!sameMember(socket, member)) return;
      await preferences.updateOne({ _id: member.userId }, { $set: updates }, { upsert: true });
      emit(member.userId);
      return { ok: true };
    });
    memberAction(socket, options, "notificationInvite", async ({ id, action }, member) => {
      if (!isId(id) || !["accept", "decline"].includes(action)) return;
      const filter = { _id: new ObjectId(id), recipient: member.userId, kind: "gameInvite",
        removed: false, expiresAt: { $gt: new Date() } };
      const row = await inbox.findOne(filter);
      const details = row && (await visible(socket, [row])).get(String(row._id));
      if (!sameMember(socket, member)) return;
      if (!details || !["active", "full"].includes(details.invite)) return { error: "Diese Einladung ist nicht mehr verfügbar." };
      const result = await respondInvite(socket, member, row.target, action, row.distinct);
      if (result.error) return result;
      // Lobby membership already changed. Surface a successful action even if inbox bookkeeping fails.
      try {
        await inbox.updateOne(filter, { $set: { read: true, inviteDecision: action } });
      } catch (error) {
        console.error("Einladungsstatus konnte nicht gespeichert werden:", error.name);
      }
      emit(member.userId);
      return { ok: true };
    });
  }
  return {
    attach, notify, announce,
    async removeAccount(id, options) {
      await inbox.deleteMany({ $or: [{ recipient: id }, { source: id }] }, options);
      await preferences.deleteOne({ _id: id }, options);
    },
    init: () => Promise.all([
      inbox.createIndex({ recipient: 1, kind: 1, target: 1, distinct: 1 }, { unique: true }),
      inbox.createIndex({ recipient: 1, removed: 1, _id: -1 }),
      inbox.createIndex({ source: 1 }, { sparse: true }),
      inbox.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    ]),
  };
}
module.exports = { createNotifications };
