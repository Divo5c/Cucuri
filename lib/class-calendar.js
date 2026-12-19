const { ObjectId } = require("mongoose").mongo;
const { validDay, shiftDay, berlinDay } = require("./berlin-calendar");
const { isId } = require("./chat-community");
const { memberAction, perMinute } = require("./community-rpc");
const { parseEvent, reminderSchedule, REMINDERS } = require("./calendar-event");
const { createSchoolImport } = require("./school-import");

function output(event, viewer) {
  const { _id, owner, title, day, end, time = "", endTime = "", allDay = !time, category, subject, details, location,
    sourceType, uncertainEnd, status, author } = event;
  return { id: String(_id), own: viewer === owner, title, day, end: end || day, time, endTime, allDay,
    category, subject, details, location, sourceType, uncertainEnd, status, author, visibility: status === "private" ? "private" : "class" };
}
const classVisibility = { status: "confirmed" };
const remindable = (owner) => ({ $or: [classVisibility, { owner, status: "private" }] });

function createClassCalendar({ db, io, controls, sameMember, isAdminId, notify, accountSockets, administration }) {
  const events = db.collection("class_calendar");
  const reminders = db.collection("class_calendar_reminders");
  const options = { controls, sameMember, feature: "calendar", limit: perMinute(80) };
  const importOptions = { ...options, limit: perMinute(12) };
  const enabled = () => controls.get().features.calendar !== false;
  const visibility = (member) => ({ $or: [classVisibility, { owner: member, status: { $in: ["pending", "rejected", "private"] } },
    ...(isAdminId(member) ? [{ status: "pending" }] : [])] });
  const changed = (owner) => {
    if (!owner) io.to("community:members").emit("calendarChanged");
    else for (const socket of accountSockets(owner)) socket.emit("calendarChanged");
  };
  const transaction = (work) => db.getClient().withSession((session) => session.withTransaction(() => work(session)));
  let busy = false;

  async function recalculate(event, session) {
    const saved = await reminders.find({ event: event._id }, { session }).toArray();
    const writes = saved.flatMap((item) => {
      const schedule = reminderSchedule(event, item.offset);
      if (!schedule) return [{ deleteOne: { filter: { _id: item._id } } }];
      return [{ updateOne: { filter: { _id: item._id }, update: { $set: { ...schedule,
        sent: +item.due === +schedule.due && item.sent === true } } } }];
    });
    if (writes.length) await reminders.bulkWrite(writes, { session });
  }
  const schoolImport = createSchoolImport({ db, events, changed, recalculate });

  async function deliverReminders(now = new Date()) {
    if (!enabled() || busy) return;
    busy = true;
    try {
      const due = await reminders.find({ sent: false, due: { $lte: now }, expiresAt: { $gt: now } })
        .sort({ due: 1 }).limit(80).toArray();
      const targets = await events.find({ _id: { $in: due.map((row) => row.event) }, status: { $in: ["confirmed", "private"] } }).toArray();
      const valid = new Map(targets.map((row) => [String(row._id), row]));
      const privateOwners = new Set();
      for (const reminder of due) {
        const event = valid.get(String(reminder.event));
        const schedule = event && reminderSchedule(event, reminder.offset);
        const filter = { _id: reminder._id, due: reminder.due, offset: reminder.offset };
        if (!event || !schedule || (event.status === "private" && event.owner !== reminder.owner)) {
          await reminders.deleteOne(filter);
          continue;
        }
        // Old reminders may have a precomputed due time; the immutable delivery key remains compatible.
        if (event.day !== reminder.day || (typeof reminder.offset === "string" && +schedule.due !== +reminder.due)) {
          await reminders.updateOne(filter, { $set: { ...schedule, sent: false } });
          continue;
        }
        const key = typeof reminder.offset === "number" ? reminder.day + ":" + reminder.offset :
          schedule.due.toISOString() + ":" + reminder.offset;
        if (event.status === "private" || await notify(reminder.owner, "calendarReminder", String(event._id), null, key)) {
          const result = await reminders.updateOne(filter, { $set: { sent: true } });
          if (event.status === "private" && result.modifiedCount) privateOwners.add(reminder.owner);
        }
      }
      for (const owner of privateOwners) changed(owner);
    } finally { busy = false; }
  }

  async function moderate({ id, action, ...input }, actor) {
    if (!enabled() || !isAdminId(actor) || !["approve", "reject", "edit", "remove", "publish"].includes(action)) return false;
    if (action === "publish") {
      const fields = parseEvent(input);
      if (!fields || fields.visibility !== "class") return false;
      const saved = await events.insertOne({ ...fields, owner: actor, status: "confirmed", created: new Date() });
      changed();
      return String(saved.insertedId);
    }
    if (!isId(id)) return false;
    const filter = { _id: new ObjectId(id), status: { $in: ["confirmed", "pending", "rejected"] } };
    if (["approve", "reject"].includes(action)) filter.status = "pending";
    const event = await transaction(async (session) => {
      if (action === "remove") {
        const removed = await events.findOneAndDelete(filter, { session });
        if (removed) await reminders.deleteMany({ event: removed._id }, { session });
        return removed;
      }
      const fields = action === "edit" ? parseEvent(input) : { status: action === "approve" ? "confirmed" : "rejected" };
      if (!fields || fields.visibility === "private") return null;
      const saved = await events.findOneAndUpdate(filter, { $set: { ...fields, updatedAt: new Date() } }, { returnDocument: "after", session });
      if (saved && action === "edit" && saved.status === "confirmed") await recalculate(saved, session);
      return saved;
    });
    if (!event) return false;
    if (action === "approve") void notify(event.owner, "calendarConfirmed", id);
    changed();
    return id;
  }

  async function save(socket, member, { id, action = "save", ...input }) {
    if ((id != null && !isId(id)) || !["save", "withdraw"].includes(action)) return;
    const owner = member.userId;
    if (action === "withdraw") {
      if (!id) return;
      const deleted = await transaction(async (session) => {
        if (!sameMember(socket, member)) return null;
        const event = await events.findOneAndDelete({ _id: new ObjectId(id), owner, status: { $in: ["pending", "private", "rejected"] } }, { session });
        if (event) await reminders.deleteMany({ event: event._id }, { session });
        return event;
      });
      if (!deleted) return;
      changed(deleted.status === "private" ? owner : null);
      return { ok: true };
    }
    const fields = parseEvent(input);
    if (!fields) return { error: "Prüfe Titel, Kategorie, Datum und Uhrzeit." };
    if (id) {
      const event = await transaction(async (session) => {
        if (!sameMember(socket, member)) return null;
        const status = fields.visibility === "private" ? "private" : "pending";
        const saved = await events.findOneAndUpdate({ _id: new ObjectId(id), owner, status }, { $set: fields }, { returnDocument: "after", session });
        if (saved && status === "private") await recalculate(saved, session);
        return saved;
      });
      if (!event) return;
      changed(event.status === "private" ? owner : null);
      return { ok: true, id };
    }
    const status = fields.visibility === "private" ? "private" : "pending";
    const result = await controls.serialize(async () => {
      if (!sameMember(socket, member) || !enabled()) return null;
      const max = status === "private" ? 300 : 10;
      if (await events.countDocuments({ owner, status }, { limit: max }) >= max) return null;
      return events.insertOne({ ...fields, owner, status, ...(status === "pending" && { author: member.username }), created: new Date() });
    });
    if (!result) return { error: status === "private" ? "Das Limit privater Termine ist erreicht." : "Du hast bereits zehn offene Vorschläge." };
    changed(status === "private" ? owner : null);
    return { ok: true, id: String(result.insertedId) };
  }

  function attach(socket) {
    const admin = (member) => isAdminId(member.userId) && sameMember(socket, member) && enabled();
    memberAction(socket, options, "calendarList", async ({ from, to, target }, member) => {
      const owner = member.userId;
      if (target != null) {
        if (!isId(target)) return;
        const event = await events.findOne({ _id: new ObjectId(target), ...visibility(owner) });
        if (!event) return;
        const reminder = await reminders.findOne({ owner, event: event._id });
        return { event: output(event, owner), reminder: reminder?.offset ?? null, due: event.status === "private" && reminder?.sent === true };
      }
      if (!validDay(from) || !validDay(to) || from > to || to > shiftDay(from, 65)) return { error: "Ungültiger Kalenderzeitraum." };
      const range = { day: { $lte: to }, end: { $gte: from }, ...visibility(owner) };
      const rows = await events.find(range).sort({ day: 1, time: 1, _id: 1 }).limit(181).maxTimeMS(1500).toArray();
      const truncated = rows.length > 180;
      if (truncated) rows.pop();
      const saved = await reminders.find({ owner, event: { $in: rows.map((row) => row._id) } }).toArray();
      const privateIds = new Set(rows.filter((row) => row.status === "private").map(({ _id }) => String(_id)));
      return { today: berlinDay.format(new Date()), entries: rows.map((row) => output(row, owner)), truncated,
        reminders: Object.fromEntries(saved.map((row) => [String(row.event), row.offset])),
        due: saved.filter((row) => row.sent && privateIds.has(String(row.event))).map((row) => String(row.event)) };
    });
    memberAction(socket, options, "calendarSave", (input, member) => save(socket, member, input));
    memberAction(socket, options, "calendarAdminAction", async (input, member) => {
      if (!admin(member) || input.confirm !== true) return;
      try { return (await administration(member.userId, input)).data; }
      catch (error) { return { error: error.message || "Kalenderaktion nicht verfügbar." }; }
    });
    memberAction(socket, options, "calendarReminder", async ({ id, offset }, member) => {
      if (!isId(id) || ![null, 0, 1, ...REMINDERS].includes(offset)) return;
      const owner = member.userId;
      const filter = { event: new ObjectId(id), owner };
      const result = await transaction(async (session) => {
        if (!sameMember(socket, member)) return null;
        const target = await events.findOne({ _id: filter.event, ...remindable(owner) }, { session });
        if (!target) return null;
        if (offset === null) await reminders.deleteOne(filter, { session });
        else {
          const schedule = reminderSchedule(target, offset);
          if (!schedule || schedule.expiresAt <= new Date()) return { error: "Der Termin liegt bereits zurück." };
          const original = await reminders.findOne(filter, { session });
          await reminders.updateOne(filter, { $set: { ...schedule, offset, sent: original?.offset === offset &&
            +original.due === +schedule.due && original.sent === true } }, { upsert: true, session });
        }
        return { ok: true };
      });
      if (!result?.ok) return result;
      changed(owner);
      void deliverReminders().catch((error) => console.error("Kalendererinnerungen:", error.name));
      return result;
    });
    memberAction(socket, importOptions, "calendarImportPreview", ({ text }, member) => admin(member) ? schoolImport.preview(text, member.userId) : null);
    memberAction(socket, importOptions, "calendarImportConfirm", (input, member) =>
      admin(member) ? schoolImport.confirmImport(input, member, () => admin(member)) : null);
    memberAction(socket, importOptions, "calendarImportHistory", (_, member) => admin(member) ? schoolImport.history() : null);
  }
  return { attach, moderate, deliverReminders,
    async removeAccount(id, options) {
      await reminders.deleteMany({ owner: id }, options);
      await events.deleteMany({ owner: id, status: { $ne: "confirmed" } }, options);
      await events.updateMany({ owner: id, status: "confirmed" }, { $unset: { owner: "", author: "" } }, options);
    },
    admin: () => enabled() ? events.find({ $or: [{ status: "pending" }, { status: "confirmed", end: { $gte: shiftDay(berlinDay.format(new Date()), -30) } }] })
      .project({ owner: 0, sourceKeys: 0 }).sort({ status: -1, day: 1 }).limit(100).toArray() : [],
    visibleNotifications: async (ids) => enabled() ? new Map((await events.find({
      _id: { $in: ids.map((id) => new ObjectId(id)) }, status: "confirmed",
    }, { projection: { title: 1, day: 1, time: 1 } }).toArray())
      .map(({ _id, title, day, time }) => [String(_id), { title, day, time }])) : new Map(),
    init: () => Promise.all([
      events.createIndex({ status: 1, day: 1, end: 1 }), events.createIndex({ owner: 1, status: 1, day: 1 }),
      events.createIndex({ sourceKeys: 1 }, { unique: true, sparse: true }), schoolImport.init(),
      reminders.createIndex({ event: 1, owner: 1 }, { unique: true }),
      reminders.createIndex({ sent: 1, due: 1 }), reminders.createIndex({ owner: 1, event: 1 }),
      reminders.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    ]),
  };
}
module.exports = { createClassCalendar, parseEvent };
