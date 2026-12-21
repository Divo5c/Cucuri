const { createHash, randomBytes } = require("node:crypto");

const FEATURE_KEYS = ["chat", "search", "notifications", "calendar", "games", "soundboard"];
const FEATURE_DEFAULTS = Object.freeze(Object.fromEntries(FEATURE_KEYS.map((key) => [key, true])));
const EMPTY_SETTINGS = Object.freeze({ registration: "closed", maintenance: false, message: "", endsAt: null, chatLocked: false, slowSeconds: 0, features: FEATURE_DEFAULTS });
const REGISTRATION_MODES = ["open", "invite", "approval", "closed"];
const hash = (value) => createHash("sha256").update(value).digest("hex");
const activeUntil = (value) => Boolean(value && new Date(value).getTime() > Date.now());
const blockFilter = () => ({ isBanned: { $ne: true }, approvalPending: { $ne: true },
  $or: [{ bannedUntil: null }, { bannedUntil: { $lte: new Date() } }] });
const accountBlocked = (account) => account.isBanned === true || activeUntil(account.bannedUntil);

function createCommunityControls(db, { localOpenRegistration = false, hostProfile } = {}) {
  const config = db.collection("community_config");
  const invites = db.collection("community_invites");
  const reports = db.collection("community_reports");
  const intervals = new Map();
  let settings = { ...EMPTY_SETTINGS, registration: localOpenRegistration ? "open" : "closed" };
  let loading;
  let writing = Promise.resolve();
  const registrationModes = hostProfile ? ["closed", "approval"] : REGISTRATION_MODES;
  if (hostProfile === "production") registrationModes.push("open");

  function initialize() {
    loading ??= config.findOne({ _id: "settings" }).then((data) => {
      if (data) for (const key of Object.keys(EMPTY_SETTINGS)) settings[key] = data[key] ?? EMPTY_SETTINGS[key];
      if (!registrationModes.includes(settings.registration)) settings.registration = "closed";
      settings.features = { ...FEATURE_DEFAULTS, ...settings.features };
      return settings;
    }).catch((error) => { loading = undefined; throw error; });
    return loading.then(() => settings);
  }

  function serialize(write) {
    const pending = writing.then(write);
    writing = pending.catch(() => {});
    return pending;
  }

  function save(patch) {
    return serialize(async () => {
      if (patch.registration !== undefined && !registrationModes.includes(patch.registration)) {
        throw new Error("Unzulässiger Registrierungsmodus.");
      }
      await initialize();
      const updated = await config.findOneAndUpdate({ _id: "settings" }, { $set: patch },
        { upsert: true, returnDocument: "after" });
      if (patch.slowSeconds !== undefined && patch.slowSeconds !== settings.slowSeconds) intervals.clear();
      settings = Object.fromEntries(Object.keys(EMPTY_SETTINGS).map((key) => [key, updated[key] ?? EMPTY_SETTINGS[key]]));
      settings.features = { ...FEATURE_DEFAULTS, ...settings.features };
      return settings;
    });
  }

  function admitChat(id, user, admin) {
    if (activeUntil(user.chatBlockedUntil)) return "Du bist vorübergehend vom Schreiben ausgeschlossen.";
    if (!admin && settings.chatLocked) return "Der Chat ist vorübergehend gesperrt.";
    if (admin || !settings.slowSeconds) return "";
    const now = Date.now();
    if ((intervals.get(id) || 0) > now) return "Warte kurz, bevor du erneut schreibst.";
    intervals.set(id, now + settings.slowSeconds * 1000);
    if (intervals.size > 200) for (const [member, until] of intervals) if (until <= now) intervals.delete(member);
    return "";
  }

  async function issueInvite() {
    const code = randomBytes(18).toString("base64url");
    const { insertedId } = await invites.insertOne({ hash: hash(code), createdAt: new Date(), status: "open" });
    return { code, id: String(insertedId) };
  }

  async function registerWithInvite(code, createAccount) {
    if (typeof code !== "string" || !/^[A-Za-z0-9_-]{24}$/.test(code)) return false;
    return db.getClient().withSession((session) => session.withTransaction(async () => {
      const invite = await invites.findOneAndUpdate({ hash: hash(code), status: "open" },
        { $set: { status: "used", usedAt: new Date() } },
        { session, returnDocument: "after", projection: { _id: 1 } });
      if (!invite) return false;
      await createAccount(session);
      return true;
    }, { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } }));
  }

  return { initialize, get: () => settings, save, serialize, admitChat, invites, reports,
    registrationModes, issueInvite, registerWithInvite };
}

module.exports = { createCommunityControls, activeUntil, blockFilter, accountBlocked, hash, FEATURE_KEYS };
