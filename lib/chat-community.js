const { ObjectId } = require("mongoose").mongo;
const { activeUntil, blockFilter, accountBlocked } = require("./community-controls");
const { createRateLimit } = require("./public-access");

const REACTIONS = ["👍", "❤️", "😂", "🎉", "😮", "💡", "🙌", "✨", "🔥", "✅", "👀", "🤝"];
const isId = (id) => typeof id === "string" && /^[a-f0-9]{24}$/i.test(id);
const trimText = (value, limit) => typeof value === "string" && value.trim().length <= limit ? value.trim() : "";
const projection = "+authorId +reactions +mentions +replyTo";

// Choose the first supported emoji in stored order for each legacy voter.
const normalizedVotes = {
  $reduce: {
    input: { $ifNull: ["$reactions", []] },
    initialValue: [],
    in: {
      $cond: [
        { $and: [
          { $eq: [{ $type: "$$this.user" }, "objectId"] },
          { $in: ["$$this.emoji", REACTIONS] },
          { $not: [{ $in: ["$$this.user", "$$value.user"] }] },
        ] },
        { $concatArrays: ["$$value", ["$$this"]] },
        "$$value",
      ],
    },
  },
};

function createChatCommunity({ Message, User, controls, io, sameMember, isAdminId, adminAuthorized, moderateDelete, notify = () => {} }) {
  const actions = createRateLimit(30, 60_000);
  const mentions = createRateLimit(4, 60_000);
  const contexts = createRateLimit(12, 60_000);
  const pinReads = createRateLimit(30, 60_000);
  const enabled = () => controls.get().features.chat !== false;
  const allows = (socket, entry) => Boolean(entry && (entry.kind ||
    (entry.authorId ? !socket.data.blockedIds?.has(String(entry.authorId)) : !socket.data.blocks?.has(entry.username))));

  async function references(rows) {
    const ids = [...new Set(rows.flatMap((row) => row.replyTo ? [String(row.replyTo)] : []))];
    if (!ids.length) return new Map();
    const originals = await Message.find({ _id: { $in: ids }, kind: { $exists: false } }).select(projection).lean();
    return new Map(originals.map((row) => [String(row._id), row]));
  }
  function packet(socket, row, originals) {
    const { authorId, reactions, mentions: _mentions, replyTo, pinnedAt: _pinnedAt, __v, ...safe } = row;
    if (!enabled()) return safe;
    if (replyTo) {
      const original = originals.get(String(replyTo));
      safe.reply = allows(socket, original) ?
        { id: String(original._id), username: original.username, text: original.msg.slice(0, 100) } :
        { unavailable: true };
    }
    safe.pinned = Boolean(_pinnedAt);
    if (!row.kind) {
      safe.own = authorId ? String(authorId) === socket.data.userId : false;
      const votesByUser = new Map();
      for (const vote of reactions || []) {
        const key = String(vote.user);
        if (vote.user && REACTIONS.includes(vote.emoji) && !votesByUser.has(key)) votesByUser.set(key, vote.emoji);
      }
      safe.reactions = REACTIONS.flatMap((emoji) => {
        const count = [...votesByUser.values()].filter((value) => value === emoji).length;
        return count ? [{ emoji, count, own: votesByUser.get(socket.data.userId) === emoji }] : [];
      });
    }
    return safe;
  }
  async function body(socket, value) {
    if (typeof value !== "string" && !enabled()) return { error: "Chat-Erweiterungen sind derzeit deaktiviert." };
    const msg = trimText(typeof value === "string" ? value : value?.text, 200);
    if (!msg) return { error: "Die Nachricht braucht 1 bis 200 Zeichen." };
    const result = { msg };
    if (!enabled()) return result;
    if (value?.replyTo != null) {
      if (!isId(value.replyTo)) return { error: "Antwortziel ungültig." };
      const original = await Message.findOne({ _id: value.replyTo, kind: { $exists: false } }).select("+authorId").lean();
      if (!allows(socket, original)) return { error: "Diese Nachricht ist nicht mehr verfügbar." };
      result.replyTo = original._id;
      result.replyRecipient = original.authorId;
    }
    const names = [...new Set(Array.from(msg.matchAll(/(?:^|\s)@([\p{L}\p{N}_-]{3,20})(?![\p{L}\p{N}_-])/gu), ([, name]) =>
      name.toLowerCase()).filter((name) => !["everyone", "here"].includes(name)))];
    if (names.length > 3) return { error: "Pro Nachricht sind bis zu drei Erwähnungen möglich." };
    if (names.length) {
      if (!mentions(socket.data.userId)) return { error: "Warte kurz, bevor du weitere Personen erwähnst." };
      const users = await User.find({ ...blockFilter(), username: { $in: names } }, "username blockedUsers")
        .collation({ locale: "de", strength: 2 }).lean();
      result.mentions = users.filter((user) => String(user._id) !== socket.data.userId &&
        !socket.data.blockedIds?.has(String(user._id)) && !user.blockedUsers?.some((id) => String(id) === socket.data.userId))
        .slice(0, 3).map((user) => user._id);
    }
    return result;
  }
  function publish(event, row, originals = new Map()) {
    for (const recipient of io.sockets.sockets.values()) {
      if (!recipient.data.member || recipient.data.member.expiresAt.getTime() <= Date.now() || !allows(recipient, row)) continue;
      recipient.emit(event, packet(recipient, row, originals));
    }
  }
  async function setPin(id, pinned) {
    if (!enabled() || !isId(id) || typeof pinned !== "boolean") return false;
    const row = await Message.findByIdAndUpdate(id, pinned ? { $set: { pinnedAt: new Date() } } :
      { $unset: { pinnedAt: "" } }, { returnDocument: "after" }).select(projection).lean();
    if (!row) return false;
    publish("chatEntryChanged", row, await references([row]));
    io.to("community:members").emit("chatPinsChanged");
    return true;
  }
  function attach(socket, context) {
    const handle = (event, limit, handler) => socket.on(event, async (payload, ack) => {
      if (typeof ack !== "function") return;
      const member = socket.data.member;
      if (!member || (!enabled() && !(event === "chatTarget" && controls.get().features.search)) ||
        !limit(member.userId)) return ack({ error: "Aktion gerade nicht verfügbar." });
      try {
        const result = await handler(payload || {}, member);
        if (sameMember(socket, member)) ack(result || { error: "Nachricht nicht verfügbar." });
      } catch {
        if (sameMember(socket, member)) ack({ error: "Der Chat konnte die Aktion gerade nicht ausführen." });
      }
    });
    handle("chatTarget", contexts, async ({ id, search }, member) => {
      if (!isId(id)) return;
      const row = await Message.findById(id).select(projection).lean();
      if (!allows(socket, row) || !sameMember(socket, member)) return;
      if (search === true) {
        if (!controls.get().features.search || row.kind) return;
        const banned = await User.exists({ ...(row.authorId ? { _id: row.authorId } : { username: row.username }),
          $or: [{ isBanned: true }, { bannedUntil: { $gt: new Date() } }] });
        if (banned || !sameMember(socket, member)) return;
      }
      const page = await context(member, 100);
      if (search === true && !page?.messages.some((entry) => String(entry._id) === String(row._id) && !entry.senderBanned)) return;
      return page;
    });
    handle("chatPins", pinReads, async () => {
      const rows = await Message.find({ pinnedAt: { $exists: true } }).select(projection).sort({ pinnedAt: -1 }).limit(100).lean();
      return { rows: rows.filter((row) => allows(socket, row)).map((row) => ({
        id: String(row._id),
        username: row.username || (row.kind === "announcement" ? "Offizielle Ankündigung" : "Systemmeldung"),
        text: row.msg || (row.kind === "levelUp" ? `${row.subject} hat Level ${row.level} erreicht!` : ""),
      })) };
    });
    handle("chatNames", contexts, async ({ prefix }) => {
      if (typeof prefix !== "string" || !/^[\p{L}\p{N}_-]{1,20}$/u.test(prefix)) return { names: [] };
      const rows = await User.find({ ...blockFilter(), username: { $regex: "^" + prefix, $options: "i" } }, "username blockedUsers")
        .limit(30).lean();
      return { names: rows.filter((user) => String(user._id) !== socket.data.userId &&
        !socket.data.blockedIds?.has(String(user._id)) && !user.blockedUsers?.some((id) => String(id) === socket.data.userId))
        .slice(0, 6).map((user) => user.username) };
    });
    handle("chatMutate", actions, async ({ id, action, text, emoji, active, pinned }, member) => {
      if (!isId(id) || !["edit", "delete", "react", "pin", "moderateDelete"].includes(action)) return;
      if (action === "pin" || action === "moderateDelete") {
        if (!await adminAuthorized(socket) || !sameMember(socket, member)) {
          return { error: action === "pin" ? "Nur die Moderation darf Pins verwalten." : "Die Moderationslöschung ist nicht erlaubt." };
        }
        if (action === "moderateDelete") {
          await moderateDelete(member.userId, id);
          return { ok: true };
        }
        if (typeof pinned !== "boolean") return { error: "Ungültige Pin-Aktion." };
        return await setPin(id, pinned) ? { ok: true } : { error: "Die Nachricht konnte nicht angepinnt oder gelöst werden." };
      }
      const own = new ObjectId(member.userId);
      const account = await User.findById(own, "isBanned bannedUntil chatBlockedUntil").lean();
      if (!account || accountBlocked(account) || !sameMember(socket, member)) return;
      if (action !== "delete" && (activeUntil(account.chatBlockedUntil) || (controls.get().chatLocked && !isAdminId(own)))) return;
      if (action === "delete") {
        const target = await Message.findOneAndDelete({ _id: id, authorId: own, kind: { $exists: false } });
        if (!target) return;
        io.to("community:members").emit("adminMessageDeleted", { id });
        return { ok: true };
      }
      let updated;
      if (action === "edit") {
        const parsed = await body(socket, text);
        if (parsed.error || !sameMember(socket, member)) return { error: parsed.error || "Die Sitzung ist abgelaufen." };
        updated = await Message.findOneAndUpdate({ _id: id, authorId: own, kind: { $exists: false } },
          { $set: { msg: parsed.msg, mentions: parsed.mentions || [], editedAt: new Date() } },
          { returnDocument: "after" }).select(projection).lean();
      } else {
        if (!REACTIONS.includes(emoji) || typeof active !== "boolean") return;
        const target = await Message.findOne({ _id: id, kind: { $exists: false } }).select("+authorId").lean();
        if (!allows(socket, target) || !sameMember(socket, member)) return;
        const vote = { user: own, emoji };
        const remove = active ? { $eq: ["$$vote.user", own] } :
          { $and: [{ $eq: ["$$vote.user", own] }, { $eq: ["$$vote.emoji", emoji] }] };
        const without = { $filter: { input: normalizedVotes, as: "vote", cond: { $not: [remove] } } };
        updated = await Message.findOneAndUpdate({ _id: id, kind: { $exists: false },
          ...(active && { $expr: { $lt: [{ $size: without }, 300] } }) },
        [{ $set: {
          reactions: active ? { $concatArrays: [without, { $literal: [vote] }] } : without,
          reactionRevision: { $add: [{ $ifNull: ["$reactionRevision", 0] }, 1] },
        } }],
        { returnDocument: "after", updatePipeline: true }).select(projection).lean();
      }
      if (!updated) return { error: "Nachricht oder Reaktion ist nicht verfügbar." };
      publish("chatEntryChanged", updated, await references([updated]));
      if (action === "edit") deliverNotifications(socket, updated);
      return { ok: true };
    });
  }
  function deliverNotifications(sender, row, recipient) {
    const target = String(row._id);
    const source = sender.data.userId;
    if (recipient && String(recipient) !== source) notify(String(recipient), "reply", target, source);
    for (const mentioned of row.mentions || []) notify(String(mentioned), "mention", target, source);
  }
  return { attach, allows, packet, projection, references, body, publish, setPin, deliverNotifications };
}

module.exports = { createChatCommunity, isId, trimText };
