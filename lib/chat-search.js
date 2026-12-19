const { ObjectId } = require("mongoose").mongo;
const { validDay, shiftDay, berlinTime } = require("./berlin-calendar");
const { isId } = require("./chat-community");
const { memberAction, perMinute } = require("./community-rpc");
const objectBeginning = (date) => ObjectId.createFromTime(Math.floor(date / 1000));

function createChatSearch({ Message, User, chat, controls, sameMember }) {
  const options = { controls, sameMember, feature: "search", limit: perMinute(35) };
  const authorOptions = { ...options, limit: perMinute(24) };
  const pageSize = 12;
  const historySize = 100;
  async function accessible(socket, docs) {
    if (!docs.length) return [];
    const names = [...new Set(docs.map((doc) => doc.username))];
    const ids = [...new Set(docs.flatMap((doc) => doc.authorId ? [String(doc.authorId)] : []))];
    const banned = await User.find({ $and: [
      { $or: [{ username: { $in: names } }, { _id: { $in: ids } }] },
      { $or: [{ isBanned: true }, { bannedUntil: { $gt: new Date() } }] },
    ] }, "username").lean();
    const bannedNames = new Set(banned.map(({ username }) => username));
    const bannedIds = new Set(banned.map(({ _id }) => String(_id)));
    return docs.filter((doc) => chat.allows(socket, doc) && !bannedNames.has(doc.username) && !bannedIds.has(String(doc.authorId)));
  }
  async function find(socket, { term = "", author = "", from = "", to = "", order = "new", cursor }) {
    if (typeof term !== "string" || term.length > 80 || typeof author !== "string" ||
      (author && !/^[\p{L}\p{N}_-]{3,20}$/u.test(author)) || !["new", "old"].includes(order) ||
      (from !== "" && !validDay(from)) || (to !== "" && !validDay(to)) ||
      (from && to && from > to) || (cursor != null && !isId(cursor))) return { error: "Ungültige Suchfilter." };
    const tokens = term.normalize("NFC").match(/[\p{L}\p{N}]+/gu) || [];
    if (tokens.length > 8 || (!tokens.length && term.trim())) return { error: "Gib bis zu acht Suchbegriffe ein." };
    if (!(tokens.length || author || from || to)) return { rows: [], total: 0 };
    const constraints = [];
    const boundary = await Message.findOne({}, "_id").sort({ _id: -1 }).skip(historySize - 1).maxTimeMS(1000).lean();
    if (boundary) constraints.push({ _id: { $gte: boundary._id } });
    if (from) constraints.push({ _id: { $gte: objectBeginning(berlinTime(from)) } });
    if (to) constraints.push({ _id: { $lt: objectBeginning(berlinTime(shiftDay(to, 1))) } });
    const filter = { kind: { $exists: false } };
    if (constraints.length) filter.$and = constraints;
    if (tokens.length) filter.$text = { $search: tokens.join(" "), $language: "none" };
    if (author) {
      const account = await User.findOne({ username: author }).collation({ locale: "de", strength: 2 }).lean();
      const name = account?.username || author;
      filter.$or = account ? [{ authorId: account._id }, { username: name, authorId: null }] : [{ username: name }];
    }
    const docs = await Message.find(filter).select("username msg avatar +authorId").sort({ _id: order === "new" ? -1 : 1 })
      .limit(historySize).maxTimeMS(1000).lean();
    const visible = await accessible(socket, docs);
    const after = cursor?.toLowerCase();
    const remaining = after ? visible.filter(({ _id }) => order === "new" ? String(_id) < after : String(_id) > after) : visible;
    const page = remaining.slice(0, pageSize);
    return {
      rows: page.map((doc) => ({ id: String(doc._id), username: doc.username, text: doc.msg, avatar: doc.avatar, at: doc._id.getTimestamp() })),
      total: visible.length,
      cursor: remaining.length > pageSize ? String(page.at(-1)._id) : null,
    };
  }
  async function authors(socket, { prefix = "" }) {
    if (typeof prefix !== "string" || !/^[\p{L}\p{N}_-]{0,20}$/u.test(prefix)) return { names: [] };
    const docs = await Message.find().select("username kind +authorId").sort({ _id: -1 }).limit(historySize).maxTimeMS(1000).lean();
    const visible = await accessible(socket, docs.filter((doc) => !doc.kind && typeof doc.username === "string"));
    const names = [...new Set(visible.map(({ username }) => username))].filter((name) =>
      name.toLocaleLowerCase("de-DE").startsWith(prefix.toLocaleLowerCase("de-DE")));
    return { names: names.sort((left, right) => left.localeCompare(right, "de-DE")).slice(0, 8) };
  }
  return { attach(socket) {
    memberAction(socket, options, "chatSearch", (input) => find(socket, input));
    memberAction(socket, authorOptions, "chatSearchAuthors", (input) => authors(socket, input));
  } };
}
module.exports = { createChatSearch };
