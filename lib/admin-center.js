const path = require("node:path");
const { ObjectId } = require("mongoose").mongo;
const { activeUntil, accountBlocked, FEATURE_KEYS } = require("./community-controls");
const { createAdminAudit } = require("./admin-audit");
const { registerFuturePolls } = require("./future-polls");
const version = require("../package.json").version;

class AdminError extends Error {}
const requireValue = (condition, message = "Ungültige Eingabe.") => { if (!condition) throw new AdminError(message); };
const text = (value, limit) => typeof value === "string" && value.trim().length <= limit ? value.trim() : "";
const id = (value) => {
  requireValue(typeof value === "string" && /^[a-f0-9]{24}$/i.test(value), "Ungültiges Objekt.");
  return new ObjectId(value);
};
function duration(value, limit = 10080) {
  requireValue(Number.isInteger(value) && value >= 1 && value <= limit, "Ungültige Dauer in Minuten.");
  return new Date(Date.now() + value * 60_000);
}
const change = (label, data) => ({ label, data });

function installAdminCenter(app, ctx) {
  const { db, User, Message, VoiceRoom, controls, isAdminId, bearerAccount, isValidUsernameFormat, isReservedUsername,
    adminViewCookie, adminViewAccount } = ctx;
  const audit = createAdminAudit(db);
  const future = db.collection("jugendwort_future");
  registerFuturePolls(app, { future, bearerAccount });
  const errors = [];
  let settingsVersion = 0;
  let userTargets;

  async function account(value, protect = false) {
    const user = await User.findById(id(value), "username isBanned bannedUntil").lean();
    requireValue(user, "Konto nicht gefunden.");
    if (protect) requireValue(!isAdminId(user._id), "Das Administratorkonto ist geschützt.");
    return user;
  }
  const confirmed = (body) => requireValue(body.confirm === true, "Bestätigung erforderlich.");
  const users = {
    async "user.approve"(body) {
      confirmed(body);
      const user = await account(body.id, true);
      const result = await User.updateOne({ _id: user._id, approvalPending: true },
        { $unset: { approvalPending: "" } });
      requireValue(result.modifiedCount === 1, "Das Konto wartet nicht auf Freigabe.");
      ctx.broadcastUserList();
      return change("Konto freigegeben");
    },
    async "user.rename"(body) {
      confirmed(body);
      const user = await account(body.id, true);
      requireValue(isValidUsernameFormat(body.name) && !isReservedUsername(body.name), "Ungültiger oder reservierter Name.");
      const updated = await ctx.changeAccount(user._id, { username: body.name }, { username: user.username });
      requireValue(updated, "Konto wurde zwischenzeitlich geändert.");
      return change(user.username + " → " + body.name);
    },
    async "user.ban"(body) {
      confirmed(body);
      const user = await account(body.id, true);
      requireValue(["temporary", "permanent", "off"].includes(body.mode));
      const bannedUntil = body.mode === "temporary" ? duration(body.minutes) : null;
      const banReason = body.mode === "off" ? "" : text(body.reason, 240);
      await ctx.changeAccount(user._id, { isBanned: body.mode === "permanent", bannedUntil, banReason });
      return change(body.mode === "off" ? "Konto entsperrt" : (bannedUntil ? "Konto gesperrt bis " + bannedUntil.toISOString() : "Konto dauerhaft gesperrt"));
    },
    async "user.revoke"(body) {
      confirmed(body);
      const user = await account(body.id, true);
      await ctx.changeAccount(user._id, {});
      return change("Aktive Sitzungen beendet");
    },
    async "user.delete"(body) {
      confirmed(body);
      const user = await account(body.id, true);
      requireValue(body.name === user.username, "Der Kontoname muss exakt bestätigt werden.");
      requireValue(await ctx.removeAccount(user), "Konto wurde zwischenzeitlich geändert.");
      return change("Konto und zugehörige Chatnachrichten gelöscht");
    },
    async "user.xp"(body) {
      const user = await account(body.id);
      const { action, amount } = body;
      requireValue(["add", "remove", "set", "level"].includes(action) && Number.isInteger(amount) &&
        amount >= (action === "level" ? 1 : 0) && amount <= (action === "level" ? 6667 : 1000000));
      const value = action === "level" ? (amount - 1) * 150 : amount;
      if (action !== "add") confirmed(body);
      const progress = await ctx.updateXp(user._id, action === "level" ? "set" : action, value);
      requireValue(progress, "Konto wurde zwischenzeitlich geändert.");
      return change(user.username + " hat jetzt " + progress.xp + " XP", { xp: progress.xp, level: progress.level });
    },
  };
  const moderation = {
    async "chat.pin"(body) {
      requireValue(typeof body.pinned === "boolean" && await ctx.pinChat(String(id(body.id)), body.pinned), "Pin konnte nicht geändert werden.");
      return change(body.pinned ? "Nachricht angepinnt" : "Pin entfernt");
    },
    async "calendar.moderate"(body, actor) {
      confirmed(body);
      const eventId = await ctx.calendarModerate(body, actor);
      requireValue(eventId, "Kalenderaktion nicht verfügbar.");
      return change("Kalendertermin aktualisiert", { ok: true, id: eventId });
    },
    async "chat.delete"(body) {
      confirmed(body);
      const target = id(body.id);
      requireValue(await Message.findByIdAndDelete(target), "Nachricht nicht gefunden.");
      ctx.memberEmit("adminMessageDeleted", { id: String(target) });
      return change("Nachricht gelöscht");
    },
    async "chat.clear"(body) {
      confirmed(body);
      requireValue(body.phrase === "CHAT LÖSCHEN", "Sicherheitsbestätigung fehlt.");
      await ctx.clearChat();
      return change("Chatverlauf gelöscht");
    },
    async "chat.settings"(body) {
      requireValue(typeof body.locked === "boolean" && Number.isInteger(body.seconds) && body.seconds >= 0 && body.seconds <= 300);
      await controls.save({ chatLocked: body.locked, slowSeconds: body.seconds });
      ctx.broadcastControls();
      return change((body.locked ? "Chat gesperrt" : "Chat geöffnet") + ", Slowmode " + body.seconds + " s");
    },
    async "chat.mute"(body) {
      confirmed(body);
      const user = await account(body.id, true);
      const until = body.minutes === 0 ? null : duration(body.minutes);
      await User.updateOne({ _id: user._id }, { $set: { chatBlockedUntil: until } });
      return change(until ? "Schreibsperre bis " + until.toISOString() : "Schreibsperre aufgehoben");
    },
    async "chat.announce"(body) {
      const msg = text(body.text, 500);
      requireValue(msg, "Ankündigung fehlt oder ist zu lang.");
      await ctx.announce(msg);
      return change("Ankündigung veröffentlicht");
    },
    async "report.resolve"(body) {
      confirmed(body);
      requireValue(["reviewed", "dismissed"].includes(body.status));
      const result = await controls.reports.updateOne({ _id: id(body.id), status: "open" },
        { $set: { status: body.status, resolvedAt: new Date() } });
      requireValue(result.matchedCount, "Offene Meldung nicht gefunden.");
      return change(body.status === "reviewed" ? "Meldung bearbeitet" : "Meldung verworfen");
    },
  };
  const voice = {
    async "voice.soundboard"(body) {
      confirmed(body);
      requireValue(typeof body.enabled === "boolean" && ["room", "user"].includes(body.scope));
      const target = id(body.id);
      const Model = body.scope === "room" ? VoiceRoom : User;
      const result = await Model.updateOne({ _id: target }, { $set: { soundboardDisabled: !body.enabled } });
      requireValue(result.matchedCount, "Ziel nicht gefunden.");
      ctx.updateSoundboard(body.scope, String(target), body.enabled);
      return change(body.enabled ? "Soundboard freigegeben" : "Soundboard gesperrt");
    },
    async "voice.stopScreen"(body) {
      confirmed(body);
      requireValue(typeof body.streamId === "string" && ctx.stopScreen(String(id(body.id)), body.streamId,
        "Die Moderation hat die Bildschirmfreigabe beendet."), "Diese Freigabe läuft nicht mehr.");
      return change("Bildschirmfreigabe beendet");
    },
    async "voice.create"(body) {
      const name = text(body.name, 50);
      requireValue(name, "Raumname fehlt oder ist zu lang.");
      await VoiceRoom.create({ name, createdBy: "admin" });
      ctx.broadcastRooms();
      return change("Raum „" + name + "“ erstellt");
    },
    async "voice.rename"(body) {
      const name = text(body.name, 50);
      requireValue(name);
      requireValue((await VoiceRoom.updateOne({ _id: id(body.id) }, { $set: { name } })).matchedCount, "Raum nicht gefunden.");
      ctx.broadcastRooms();
      return change("Neuer Raumname „" + name + "“");
    },
    async "voice.lock"(body) {
      confirmed(body);
      requireValue(typeof body.locked === "boolean");
      const target = id(body.id);
      requireValue((await VoiceRoom.updateOne({ _id: target }, { $set: { locked: body.locked } })).matchedCount, "Raum nicht gefunden.");
      if (body.locked) ctx.evictVoice({ roomId: String(target) });
      ctx.broadcastRooms();
      return change(body.locked ? "Raum gesperrt und geleert" : "Raum entsperrt");
    },
    async "voice.delete"(body) {
      confirmed(body);
      const target = id(body.id);
      requireValue(await VoiceRoom.findOneAndDelete({ _id: target, isDefault: { $ne: true } }), "Raum nicht gefunden oder Standardlobby geschützt.");
      ctx.evictVoice({ roomId: String(target) });
      ctx.broadcastRooms();
      return change("Raum gelöscht");
    },
    async "voice.kick"(body) {
      confirmed(body);
      const user = await account(body.id, true);
      ctx.evictVoice({ userId: String(user._id), roomId: String(id(body.roomId)) });
      return change("Teilnahme am Raum beendet");
    },
    async "voice.exclude"(body) {
      confirmed(body);
      const user = await account(body.id, true);
      const until = body.minutes === 0 ? null : duration(body.minutes);
      await User.updateOne({ _id: user._id }, { $set: { voiceBlockedUntil: until } });
      if (until) ctx.evictVoice({ userId: String(user._id) });
      return change(until ? "Voice-Sperre bis " + until.toISOString() : "Voice-Sperre aufgehoben");
    },
  };
  const system = {
    async "system.feature"(body) {
      confirmed(body);
      requireValue(FEATURE_KEYS.includes(body.feature) && typeof body.enabled === "boolean");
      await controls.save({ ["features." + body.feature]: body.enabled });
      ctx.broadcastControls();
      return change(body.enabled ? "Funktion aktiviert" : "Funktion deaktiviert");
    },
    async "games.end"(body) {
      confirmed(body);
      requireValue(ctx.cancelGame(String(id(body.id))), "Spiellobby nicht gefunden.");
      return change("Spiel beendet");
    },
    async "system.maintenance"(body) {
      confirmed(body);
      requireValue(typeof body.enabled === "boolean");
      const endsAt = body.endsAt ? new Date(body.endsAt) : null;
      requireValue(!endsAt || (Number.isFinite(endsAt.getTime()) && endsAt.getTime() > Date.now()), "Ungültige Endzeit.");
      await controls.save({ maintenance: body.enabled, message: text(body.message, 280), endsAt: body.enabled ? endsAt : null });
      if (body.enabled) ctx.disconnectMembers();
      ctx.broadcastControls();
      return change(body.enabled ? "Wartungsmodus aktiv" : "Wartungsmodus beendet");
    },
    async "system.registration"(body) {
      confirmed(body);
      requireValue(controls.registrationModes.includes(body.mode));
      await controls.save({ registration: body.mode });
      ctx.broadcastControls();
      return change("Registrierung: " + body.mode);
    },
    async "invite.create"() {
      requireValue(controls.registrationModes.includes("invite"), "Einladungscodes sind in diesem Profil deaktiviert.");
      const data = await controls.issueInvite();
      return change("Einladung erstellt (" + data.id + ")", data);
    },
    async "invite.revoke"(body) {
      confirmed(body);
      const result = await controls.invites.updateOne({ _id: id(body.id), status: "open" }, { $set: { status: "revoked" } });
      requireValue(result.matchedCount, "Offene Einladung nicht gefunden.");
      return change("Einladung widerrufen");
    },
    async "poll.startClassVote"(body) {
      confirmed(body);
      requireValue(ctx.allowOfficialPollStart, "Der offizielle Abstimmungsstart ist im Staging gesperrt.");
      requireValue(await ctx.publishPoll(), "Die Abstimmung wurde bereits gestartet.");
      return change("Jugendwort der 8c gestartet");
    },
    async "poll.draft"(body) {
      const title = text(body.title, 80);
      const opensAt = new Date(body.opensAt);
      const closesAt = new Date(body.closesAt);
      const candidates = Array.isArray(body.candidates) ? body.candidates.map((candidate) => text(candidate, 45)) : [];
      requireValue(title && opensAt.getTime() > Date.now() && closesAt.getTime() > opensAt.getTime());
      requireValue(candidates.length >= 2 && candidates.length <= 20 && candidates.every(Boolean) &&
        new Set(candidates.map((value) => value.toLocaleLowerCase("de"))).size === candidates.length, "Zwei bis zwanzig unterschiedliche Kandidaten erforderlich.");
      const patch = { title, opensAt, closesAt, candidates };
      if (body.id) {
        confirmed(body);
        const result = await future.updateOne({ _id: id(body.id), status: "draft" }, { $set: patch });
        requireValue(result.matchedCount, "Entwurf nicht gefunden.");
        return change("Entwurf aktualisiert: " + title);
      }
      await future.insertOne({ ...patch, status: "draft" });
      return change("Entwurf erstellt: " + title);
    },
    async "poll.removeDraft"(body) {
      confirmed(body);
      requireValue((await future.deleteOne({ _id: id(body.id), status: "draft" })).deletedCount, "Entwurf nicht gefunden.");
      return change("Entwurf gelöscht");
    },
    async "poll.publish"(body) {
      confirmed(body);
      const event = await future.findOneAndUpdate({ _id: id(body.id), status: "draft", $expr: { $gt: ["$opensAt", "$$NOW"] } },
        { $set: { status: "published", publishedAt: new Date() } }, { returnDocument: "after" });
      requireValue(event, "Kein gültiger zukünftiger Entwurf.");
      const starts = new Intl.DateTimeFormat("de-DE", { dateStyle: "long", timeStyle: "short", timeZone: "Europe/Berlin" }).format(event.opensAt);
      await ctx.announce("Neue Jugendwort-Abstimmung „" + event.title + "“ · Start " + starts + " Uhr. Du findest das Event auf der Jugendwort-Seite.");
      return change("Abstimmung veröffentlicht: " + event.title);
    },
  };

  const actions = { ...users, ...moderation, ...voice, ...system };
  async function execute(actor, type, body) {
    requireValue(typeof type === "string" && Object.hasOwn(actions, type), "Unbekannte Aktion.");
    const { insertedId } = await audit.begin({ type, target: text(body.id, 80), actor: String(actor),
      reason: text(body.reason, 240) });
    try {
      const result = await actions[type](body, actor);
      await audit.finish(insertedId, "success", result.label);
      settingsVersion++;
      return result;
    } catch (error) {
      const label = error instanceof AdminError ? error.message : (error.code === 11000 ? "Eintrag ist bereits vergeben." : "Aktion fehlgeschlagen.");
      await audit.finish(insertedId, "error", label);
      if (!(error instanceof AdminError) && error.code !== 11000) {
        errors.unshift({ at: new Date(), type, code: error.name });
        errors.splice(20);
      }
      throw new AdminError(label);
    }
  }

  async function snapshot() {
    const [accounts, messages, messageCount, rooms, recent, reports, invites, drafts, poll, calendar] = await Promise.all([
      User.find({}, "username avatar xp isBanned bannedUntil banReason chatBlockedUntil voiceBlockedUntil soundboardDisabled approvalPending").sort({ username: 1 }).lean(),
      Message.find({}, "kind username msg timestamp pinnedAt editedAt").sort({ _id: -1 }).limit(100).lean(),
      Message.countDocuments(),
      VoiceRoom.find({}, "name locked isDefault soundboardDisabled").sort({ isDefault: -1, name: 1 }).lean(),
      audit.recent(),
      controls.reports.find({}, { projection: { reporter: 0 } }).sort({ at: -1 }).limit(150).toArray(),
      controls.invites.find({}, { projection: { hash: 0, claimedBy: 0 } }).sort({ createdAt: -1 }).limit(100).toArray(),
      future.find({}, { projection: { votes: 0 } }).sort({ opensAt: 1 }).limit(80).toArray(),
      ctx.poll(), ctx.calendarAdmin(),
    ]);
    const live = ctx.live();
    userTargets = new Map(accounts.map((user) => [String(user._id), user]));
    return {
      ...live, version, database: true, settings: controls.get(), registrationModes: controls.registrationModes,
      messages, messageCount, recent, reports, invites, drafts, poll, errors,
      allowOfficialPollStart: ctx.allowOfficialPollStart,
      calendar, games: ctx.gamesAdmin(),
      revision: settingsVersion, rooms: rooms.map((room) => ({ ...room, participants: live.voice[String(room._id)] || [] })),
      users: Array.from(userTargets.values(), (user) => ({
        ...user, admin: isAdminId(user._id), blocked: accountBlocked(user),
        chatExcluded: activeUntil(user.chatBlockedUntil), voiceExcluded: activeUntil(user.voiceBlockedUntil),
        online: live.online.includes(String(user._id)), xp: user.xp || 0, level: ctx.levelFromXp(user.xp),
      })),
    };
  }

  let cached;
  let fetchedAt = 0;
  let pending;
  async function view() {
    if (cached?.revision === settingsVersion && Date.now() - fetchedAt < 4000) return cached;
    pending ??= snapshot().then((data) => { fetchedAt = Date.now(); cached = data; return data; })
      .finally(() => { pending = undefined; });
    return pending;
  }

  const deny = (res) => res.status(403).json({ error: "Admin-Zugang erforderlich." });
  const verify = async (req) => {
    const account = await bearerAccount(req);
    return isAdminId(account?._id) ? account : null;
  };
  const api = (handler) => async (req, res) => {
    try {
      const actor = await verify(req);
      if (!actor) return deny(res);
      await handler(req, res, actor._id);
    } catch (error) {
      res.status(error instanceof AdminError ? 400 : 503)
        .json({ error: error instanceof AdminError ? error.message : "Admin Center gerade nicht erreichbar." });
    }
  };

  app.post("/api/admin/open", api(async (req, res) => {
    const token = req.get("Authorization").slice(7);
    res.cookie(adminViewCookie, token, { httpOnly: true, sameSite: "strict", secure: Boolean(req.secure || process.env.RENDER === "true"),
      maxAge: 300_000, path: "/" });
    res.json({ ok: true });
  }));
  app.use("/admin", async (req, res, next) => {
    res.set("Cache-Control", "no-store");
    try {
      if (!await adminViewAccount(req)) return deny(res);
      next();
    } catch {
      res.status(503).json({ error: "Admin Center gerade nicht erreichbar." });
    }
  });
  const adminDirectory = path.resolve(__dirname, "../public/admin");
  for (const [route, file] of [["/admin", "index.html"], ["/admin/admin.css", "admin.css"], ["/admin/admin.js", "admin.js"]]) {
    app.get(route, (_req, res) => res.sendFile(path.join(adminDirectory, file)));
  }
  app.get("/api/admin/state", api(async (_req, res) => res.json(await view())));
  app.get("/api/admin/audit", api(async (req, res) => {
    const args = new URL(req.originalUrl, "http://localhost").searchParams;
    res.json(await audit.search({ status: args.get("status"), kind: args.get("kind"), query: args.get("query"), before: args.get("before") }));
  }));
  app.post("/api/admin/actions", api(async (req, res, actor) => {
    requireValue(req.is("json") && req.body && typeof req.body === "object" && !Array.isArray(req.body));
    res.json(await execute(actor, req.body.type, req.body));
  }));
  return { execute, init: () => audit.index() };
}

module.exports = { installAdminCenter };
