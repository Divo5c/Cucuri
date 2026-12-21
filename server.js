const atlasPreview = require.main?.filename === require.resolve("./scripts/atlas-preview.cjs")
  ? require.main.exports.atlasPreview : undefined;
const adminViewCookie = atlasPreview ? "cucuri_atlas_admin_view" : "cucuri_admin_view";
if (!atlasPreview) require("dotenv").config();

const express = require("express");
const http = require("http");
const { isIP } = require("net");
const { createHmac, randomBytes } = require("node:crypto");
const bcrypt = require("bcrypt");
const socketIo = require("socket.io");
const mongoose = require("mongoose");
const { mountJugendwort } = require("./lib/jugendwort");
const { createActivityXp, MINUTE_MS, CHAT_XP } = require("./lib/activity-xp");
const { createRateLimit, createGuestActivity } = require("./lib/public-access");
const { TOKEN_FORMAT, hashToken, processSessionHash, createSession, validSessionFilter, revokeSession } = require("./lib/session-security");
const { eraseAccount } = require("./lib/account-erasure");
const { hostedTarget, verifyFreshAdmin } = require("./lib/fresh-start");
const { createStagingGate } = require("./lib/staging-gate");
const { createCommunityControls, activeUntil, blockFilter, accountBlocked } = require("./lib/community-controls");
const { installAdminCenter } = require("./lib/admin-center");
const { createScreenShare } = require("./lib/screen-share");
const { createChatCommunity } = require("./lib/chat-community");
const { createChatSearch } = require("./lib/chat-search");
const { createNotifications } = require("./lib/notifications");
const { createClassCalendar } = require("./lib/class-calendar");
const { createGameLobbies } = require("./lib/game-lobbies");
const { createSoundboard } = require("./lib/soundboard");
const { directory: soundboardDirectory, clips: soundboardClips } = require("./lib/soundboard-catalog");
const soundboardCatalog = new Map();
for (const clip of soundboardClips) {
  if (typeof clip.id !== "string" || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(clip.id) ||
      typeof clip.file !== "string" || !/^[a-z0-9-]+\.(?:mp3|wav|ogg)$/.test(clip.file) ||
      typeof clip.name !== "string" || !clip.name.trim() || typeof clip.category !== "string" || !clip.category.trim() ||
      soundboardCatalog.has(clip.id)) throw new Error("Ungültiger Eintrag im Soundboard-Katalog.");
  soundboardCatalog.set(clip.id, clip);
}

const MEMBER_ROOM = "community:members";
const GUEST_ROOM = "community:guests";
const stunUrl = process.env.CUCURI_STUN_URL || "stun:stun.l.google.com:19302";
const turnUrls = (process.env.CUCURI_TURN_URLS || "").split(",").map((url) => url.trim()).filter(Boolean);
const turnSecret = process.env.CUCURI_TURN_SECRET;
if (!/^stuns?:\S+$/.test(stunUrl) || turnUrls.some((url) => !/^turns?:\S+$/.test(url)) ||
    (turnUrls.length > 0) !== Boolean(turnSecret)) throw new Error("Ungültige ICE-Konfiguration.");
function voiceConfiguration() {
  const iceServers = [{ urls: stunUrl }];
  if (turnUrls.length) {
    const username = `${Math.floor(Date.now() / 1000) + 3600}:cucuri-${randomBytes(12).toString("hex")}`;
    const credential = createHmac("sha1", turnSecret).update(username).digest("base64");
    iceServers.push({ urls: turnUrls, username, credential });
  }
  return { iceServers };
}
const guestEvents = new Set(["login", "loginWithToken", "register", "logout"]);
const publicHandshakes = createRateLimit(120, MINUTE_MS);
const publicPackets = createRateLimit(180, MINUTE_MS);
const passwordAttempts = createRateLimit(60, MINUTE_MS);
const sessionAttempts = createRateLimit(90, MINUTE_MS);
const apiRequests = createRateLimit(180, MINUTE_MS);
const logoutRevocations = new Map();
const erasingAccounts = new Set();
const adminId = process.env.CUCURI_ADMIN_USER_ID?.toLowerCase();
if (adminId && !/^[a-f0-9]{24}$/.test(adminId)) throw new Error("CUCURI_ADMIN_USER_ID ist ungültig.");
const isAdminId = (id) => Boolean(adminId && String(id) === adminId);

// Passwort-Hashing: bcrypt, cost factor 12. isBcryptHash() erkennt,
// ob ein gespeicherter Wert bereits ein Hash ist (für Lazy-Migration).
const BCRYPT_ROUNDS = 12;
function isBcryptHash(value) {
  return typeof value === "string" && /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(value);
}

// ===== Username-Security (Security-Grenze: Server) =====
// 3-20 Zeichen aus expliziter Whitelist (kein HTML, keine Spaces/Controls).
const USERNAME_RE = /^[A-Za-z0-9_äöüÄÖÜß-]{3,20}$/;
// Case-insensitive reserviert: tatsächlich verwendete System-/Admin-Namen
// (Divo = Admin überall, System = System-Nachrichten) + klassische
// Impersonation-Ziele. Keine riesige Liste, nur relevante Namen.
const RESERVED_USERNAMES = new Set([
  "divo", "admin", "administrator", "system", "moderator", "support", "server", "bot",
]);
function isValidUsernameFormat(name) {
  return typeof name === "string" && USERNAME_RE.test(name);
}
function isReservedUsername(name) {
  return typeof name === "string" && RESERVED_USERNAMES.has(name.toLowerCase());
}

// ===== Rate Limits (In-Memory, Single-Instance) =====
// HINWEIS: Bei mehreren Server-Instanzen (z. B. mehrere Render-Services)
// gilt dieses Limit nur pro Instanz, nicht global. Dann Redis o.ä. nötig.
const MAX_LOGIN_FAILS = 10;
const LOGIN_COOLDOWN_MS = 15 * 60 * 1000;
const MAX_REGISTER_ATTEMPTS_PER_HOUR = 60; // Versuche pro IP+Stunde (Anti-Hammering)
const MAX_REGISTER_PER_HOUR = 30; // erfolgreiche Accounts pro IP+Stunde (Anti-Bot, klassenfreundlich)
const REGISTER_WINDOW_MS = 60 * 60 * 1000;
const RATE_MAP_MAX = 5000; // Deckel gegen Memory-Wachstum
const loginFails = new Map(); // "ip|user" -> { count, until }
const registerHits = new Map(); // ip -> { attempts: [ts], created: [ts] }
const pendingRegistrations = new Map();
const loginInFlight = new Set();
const timingHash = bcrypt.hashSync(randomBytes(24).toString("base64"), BCRYPT_ROUNDS);
let nextRateSweep = 0;
function clientIp(request) {
  if (process.env.RENDER === "true") {
    const forwarded = request.headers["x-forwarded-for"];
    const closest = typeof forwarded === "string" ? forwarded.split(",").at(-1).trim() : "";
    if (isIP(closest)) return closest;
  }
  return request.socket.remoteAddress || "unknown";
}
// Abgelaufene Einträge + Überlauf entsorgen (kein Memory Leak).
function sweepRateMaps() {
  const now = Date.now();
  if (now < nextRateSweep && loginFails.size < RATE_MAP_MAX && registerHits.size < RATE_MAP_MAX) return;
  nextRateSweep = now + MINUTE_MS;
  for (const [k, v] of loginFails) {
    if (v.until <= now) loginFails.delete(k);
  }
  for (const [k, e] of registerHits) {
    const attempts = (e.attempts || []).filter((t) => now - t < REGISTER_WINDOW_MS);
    const created = (e.created || []).filter((t) => now - t < REGISTER_WINDOW_MS);
    if (attempts.length || created.length) registerHits.set(k, { attempts, created });
    else registerHits.delete(k);
  }
  for (const m of [loginFails, registerHits]) {
    let guard = 0;
    while (m.size > RATE_MAP_MAX && guard++ < RATE_MAP_MAX) {
      m.delete(m.keys().next().value); // älteste zuerst (Insertion-Order)
    }
  }
}
function loginRateKey(ip, username) {
  const u = typeof username === "string" ? username.toLowerCase().slice(0, 32) : "?";
  return `${ip}|${u}`;
}
function isLoginBlocked(ip, username) {
  sweepRateMaps();
  const e = loginFails.get(loginRateKey(ip, username));
  return Boolean(e && e.count >= MAX_LOGIN_FAILS && e.until > Date.now());
}
function recordLoginFail(ip, username) {
  sweepRateMaps();
  const k = loginRateKey(ip, username);
  const now = Date.now();
  const previous = loginFails.get(k);
  const e = previous?.until > now ? previous : { count: 0, until: now + LOGIN_COOLDOWN_MS };
  e.count += 1;
  if (e.count >= MAX_LOGIN_FAILS) e.until = now + LOGIN_COOLDOWN_MS;
  loginFails.set(k, e);
}
function resetLoginFails(ip, username) {
  loginFails.delete(loginRateKey(ip, username));
}
function registerEntry(ip) {
  const e = registerHits.get(ip) || { attempts: [], created: [] };
  const now = Date.now();
  e.attempts = e.attempts.filter((t) => now - t < REGISTER_WINDOW_MS);
  e.created = e.created.filter((t) => now - t < REGISTER_WINDOW_MS);
  return e;
}
// Nur Versuche zählen hier; erfolgreiche Accounts werden erst nach dem
// Speichern verbucht (registerCreated). Fehlversuche (z. B. Name vergeben)
// verbrennen also kein Budget mehr.
function registerAllowed(ip) {
  sweepRateMaps();
  const e = registerEntry(ip);
  if (e.attempts.length >= MAX_REGISTER_ATTEMPTS_PER_HOUR) return false;
  if (e.created.length + (pendingRegistrations.get(ip) || 0) >= MAX_REGISTER_PER_HOUR) return false;
  e.attempts.push(Date.now());
  registerHits.set(ip, e);
  return true;
}
function registerCreated(ip) {
  const e = registerEntry(ip);
  e.created.push(Date.now());
  registerHits.set(ip, e);
}

const app = express();
const server = http.createServer(app);
const corsOriginEnv = process.env.CORS_ORIGIN || process.env.CORS_ALLOWED_ORIGIN;
const allowedOrigins = new Set((corsOriginEnv || "").split(",").map((value) => value.trim()).filter(Boolean));
const hosted = process.env.RENDER === "true";
const hostProfile = hosted && (process.env.CUCURI_HOST_PROFILE || "production");
let hostedDatabase;
const hashSession = hosted || process.env.CUCURI_EXPIRE_SESSIONS_ON_RESTART === "true" ? processSessionHash() : hashToken;
if (hosted) {
  if (!process.env.MONGO_URI?.trim() || !adminId || !allowedOrigins.size) {
    throw new Error("Render benötigt MONGO_URI, CUCURI_ADMIN_USER_ID und CORS_ORIGIN.");
  }
  for (const origin of allowedOrigins) {
    let url;
    try { url = new URL(origin); } catch { throw new Error("Ungültige Render-Origin."); }
    if (url.protocol !== "https:" || url.origin !== origin) throw new Error("Render-Origin muss eine exakte HTTPS-Origin sein.");
  }
  hostedDatabase = hostedTarget(process.env.MONGO_URI, process.env.CUCURI_ATLAS_HOST, hostProfile).database;
  mongoose.set("autoIndex", false);
  mongoose.set("autoCreate", false);
}
function originAllowed(request) {
  const origin = request.headers.origin;
  if (!origin || allowedOrigins.has(origin)) return true;
  if (hosted) return false;
  try {
    const url = new URL(origin);
    return url.origin === origin && url.host === request.headers.host &&
      (url.protocol === "https:" || (url.protocol === "http:" && process.env.NODE_ENV !== "production"));
  } catch {
    return false;
  }
}
const gateAttempts = hostProfile === "staging" && createRateLimit(12, MINUTE_MS);
const stagingGate = gateAttempts && createStagingGate(process.env.CUCURI_STAGING_GATE_PASSWORD,
  { originAllowed, admit: (request) => gateAttempts(clientIp(request)) });
const io = socketIo(server, {
  cors: (request, done) => done(null, { origin: originAllowed(request) }),
  allowRequest: (request, done) => done(null, originAllowed(request) &&
    (!stagingGate || Boolean(stagingGate.expiry(request))) && publicHandshakes(clientIp(request))),
  maxHttpBufferSize: 32 * 1024,
});
if (stagingGate) io.engine.use((request, _response, next) => {
  next(originAllowed(request) && stagingGate.expiry(request) ? undefined : new Error("Staging-Zugang erforderlich."));
});
const guestActivity = createGuestActivity((snapshot) => io.to(GUEST_ROOM).emit("guestActivity", snapshot));

app.disable("x-powered-by");
app.set("query parser", false);
app.use((req, res, next) => {
  const scripts = req.path === "/spiel.html" ? "script-src 'self' 'unsafe-inline'" : "script-src 'self'";
  res.set({
    "Content-Security-Policy": scripts + "; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "microphone=(self), camera=(), display-capture=(self)",
  });
  next();
});
if (stagingGate) app.use(stagingGate.middleware);
app.use("/api", (req, res, next) => {
  res.set("Cache-Control", "no-store");
  if (apiRequests(clientIp(req))) return next();
  res.set({ "Cache-Control": "no-store", "Retry-After": "60" }).status(429).json({ error: "Zu viele Anfragen. Bitte kurz warten." });
});
app.get("/api/access", async (_req, res) => {
  res.set("Cache-Control", "no-store");
  if (hosted && !databaseInitialized) return res.status(503).json({ error: "Cucuri ist noch nicht bereit." });
  try {
    const { maintenance, message, endsAt, registration, features } = await controls.initialize();
    const localDivoClaim = localDivoClaimEnabled && Boolean(await User.collection.findOne(
      { _id: new mongoose.Types.ObjectId(adminId), username: "Divo", "localDivoClaim.expiresAt": { $gt: new Date() } },
      { projection: { _id: 1 } },
    ));
    res.json({ maintenance, message, endsAt, registration, features, ...(localDivoClaim && { localDivoClaim }) });
  } catch {
    res.status(503).json({ error: "Cucuri ist gerade nicht erreichbar." });
  }
});
app.use(async (req, res, next) => {
  const route = req.path.toLowerCase();
  const memberRoute = route === "/api/jugendwort" || route.startsWith("/api/jugendwort/");
  const browserRoute = ["/", "/index.html", "/kalender", "/kalender/", "/games", "/games/", "/jugendwort", "/jugendwort/", "/jugendwort/index.html", "/spiel.html"].includes(route);
  if (!memberRoute && !browserRoute) return next();
  try {
    const settings = await controls.initialize();
    if (!settings.maintenance) return next();
    if (memberRoute) {
      if (isAdminId((await bearerAccount(req))?._id)) return next();
      return res.status(503).json({ error: "Wartungsmodus aktiv." });
    }
    if (["/", "/index.html"].includes(route) && new URL(req.originalUrl, "http://localhost").searchParams.get("access") === "admin") return next();
    if (await adminViewAccount(req)) return next();
    return res.redirect("/maintenance.html");
  } catch {
    if (browserRoute) return next();
    res.status(503).json({ error: "Cucuri ist gerade nicht erreichbar." });
  }
});
const publicFiles = new Set([
  "/", "/index.html", "/favicon.png", "/script.js", "/session.js", "/style.css", "/colors.css",
  "/spiel.html", "/impressum.html", "/datenschutz.html", "/legal.css", "/Jugendwort", "/Jugendwort/",
  "/Jugendwort/index.html", "/Jugendwort/jw-style.css", "/Jugendwort/jw-script.js",
  "/maintenance.html", "/moderation.js", "/screen-share.js", "/community-chat.js", "/community-search.js",
  "/community-notifications.js", "/class-calendar.js", "/calendar-import.js", "/calendar.css", "/community-games.js", "/games.css", "/soundboard.js", "/soundboard.css", "/community.css",
]);
app.get(/^\/kalender\/?$/, (_req, res) => res.sendFile("index.html", { root: "public" }));
app.get(/^\/games\/?$/, (_req, res) => res.sendFile("index.html", { root: "public" }));
app.get("/audio/soundboard/:sound", (req, res, next) => {
  const clip = soundboardCatalog.get(req.params.sound);
  if (!clip) return next();
  res.sendFile(clip.file, { root: soundboardDirectory, maxAge: "1h" }, (error) => {
    if (error?.status === 404) next();
    else if (error && error.code !== "ECONNABORTED") next(error);
  });
});
const servePublic = express.static("public");
app.use((req, res, next) => {
  if (!req.path.toLowerCase().startsWith("/audio/soundboard/") && (publicFiles.has(req.path) ||
      /^\/(?:fonts\/[\w-]+\.woff2|audio\/\w+\/[\w-]+\.wav|game-assets\/[a-z]+\.(?:svg|wav))$/.test(req.path))) {
    return servePublic(req, res, next);
  }
  next();
});
app.use(express.json({ limit: "8kb", inflate: false }));
let databaseInitialized = false;
app.get("/healthz", (_req, res) => {
  const ready = databaseInitialized && mongoose.connection.readyState === 1;
  res.set("Cache-Control", "no-store").status(ready ? 200 : 503).json({ ready });
});

// ===== MongoDB-Verbindung (Atlas + Mongoose) =====

const MONGO_URI = atlasPreview?.uri || process.env.MONGO_URI;
const localDivoClaimEnabled = Boolean(adminId && process.env.CUCURI_LOCAL_DIVO_CLAIM === "true" &&
  process.env.RENDER !== "true" && process.env.HOST === "127.0.0.1" &&
  /^mongodb:\/\/127\.0\.0\.1:\d+\/cucuri_staging_[a-z0-9_]+$/.test(MONGO_URI || ""));
function isLocalMongoUri(uri) {
  try {
    const url = new URL(uri);
    return url.protocol === "mongodb:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  } catch {
    return false;
  }
}

if (!MONGO_URI) {
  console.error(
    "❌ KRITISCHER FEHLER: MONGO_URI wurde nicht gefunden! Prüfe deine .env.",
  );
} else if (!atlasPreview && process.env.RENDER !== "true" && !isLocalMongoUri(MONGO_URI)) {
  console.error("MongoDB-Start gesperrt: Lokale Ausführung benötigt eine Loopback-Datenbank.");
} else {
  async function connectMongo() {
    try {
      await mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 5000, socketTimeoutMS: 10000, maxPoolSize: 20,
        ...(hosted && { dbName: hostedDatabase, tls: true, autoCreate: false, autoIndex: false }),
        ...atlasPreview?.options });
      if (hosted) {
        if (!await verifyFreshAdmin(mongoose.connection.db, hostProfile, adminId)) {
          throw new Error("Fresh-Start-Administrator nicht verifiziert.");
        }
        for (const model of [User, Message, VoiceRoom]) {
          await model.createCollection().catch((error) => { if (error.code !== 48) throw error; });
          await model.createIndexes();
        }
      }
      await Promise.all([
        controls.initialize(), User.init(), Message.init(), adminCenter.init(), notifications.init(), calendar.init(),
        controls.invites.createIndex({ hash: 1 }, { unique: true }),
        controls.reports.createIndex({ messageId: 1, reporter: 1 }, { unique: true }),
        youthPoll.finalizeIfDue(), initDefaultVoiceRooms(),
      ]);
      databaseInitialized = true;
      console.log("✅ Erfolgreich mit MongoDB verbunden!");
      setInterval(finishYouthPoll, 15_000).unref();
      startCalendarReminders();
    } catch (err) {
      console.error("❌ MongoDB Verbindungsfehler:", err.name);
      setTimeout(connectMongo, 5000).unref();
    }
  }
  console.log("⏳ Verbinde mit MongoDB...");
  void connectMongo();
}

// ===== Schemas und Modelle =====

const userSchema = new mongoose.Schema({
  username: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  approvalPending: Boolean,
  isBanned: { type: Boolean, default: false },
  bannedUntil: Date,
  banReason: String,
  chatBlockedUntil: Date,
  voiceBlockedUntil: Date,
  soundboardDisabled: { type: Boolean, default: false },
  soundboardFavorites: { type: [String], default: [] },
  soundboardPreferencesVersion: { type: Number, default: 0 },
  blockedUsers: { type: [mongoose.Schema.Types.ObjectId], select: false, default: undefined },
  authToken: { type: String, select: false }, // Altbestand wird nur noch entfernt
  authTokenHash: { type: String, index: { sparse: true }, select: false },
  authExpiresAt: Date,
  bio: { type: String, default: "" },
  color: { type: String, default: null },
  avatar: { type: String, default: null },
  xp: { type: Number, default: 0 },
  xpLastChatAt: Date,
  xpLastPassiveAward: { type: String, select: false },
  xpNotices: {
    type: [{ _id: mongoose.Schema.Types.ObjectId, kind: String, subject: String, level: Number, timestamp: String }],
    default: undefined,
    select: false,
  },
  showUserLevels: { type: Boolean, default: false },
});
userSchema.index({ "xpNotices._id": 1 }, { sparse: true });
const User = mongoose.models.User || mongoose.model("User", userSchema);

async function bearerAccount(req) {
  if (!databaseInitialized || mongoose.connection.readyState !== 1) return null;
  const match = /^Bearer ([a-f0-9]{64})$/i.exec(req.get("Authorization") || "");
  if (!match) return null;
  const hash = hashSession(match[1]);
  if (logoutRevocations.has(hash)) return null;
  const account = await User.findOne(validSessionFilter(hash), "_id").lean();
  return logoutRevocations.has(hash) || erasingAccounts.has(String(account?._id)) ? null : account;
}
async function adminViewAccount(req) {
  const field = (req.get("Cookie") || "").split(";").map((part) => part.trim())
    .find((part) => part.startsWith(adminViewCookie + "="));
  const token = field?.slice(adminViewCookie.length + 1);
  if (!TOKEN_FORMAT.test(token || "")) return null;
  const account = await bearerAccount({ get: () => "Bearer " + token });
  return isAdminId(account?._id) ? account : null;
}

const messageSchema = new mongoose.Schema({
  kind: { type: String, enum: ["levelUp", "announcement"] },
  subject: String,
  level: Number,
  username: String,
  msg: String,
  timestamp: String,
  avatar: { type: String, default: null },
  color: { type: String, default: null },
  authorId: { type: mongoose.Schema.Types.ObjectId, select: false, index: { sparse: true } },
  replyTo: { type: mongoose.Schema.Types.ObjectId, select: false },
  mentions: { type: [mongoose.Schema.Types.ObjectId], select: false, default: undefined },
  reactions: { type: [{ _id: false, user: mongoose.Schema.Types.ObjectId, emoji: String }], select: false, default: undefined },
  reactionRevision: Number,
  editedAt: Date,
  pinnedAt: Date,
});
messageSchema.index({ msg: "text" }, { name: "community_chat_text", default_language: "none" });
messageSchema.index({ username: 1, _id: -1 }, { name: "community_chat_author" });
const Message =
  mongoose.models.Message || mongoose.model("Message", messageSchema);

const voiceRoomSchema = new mongoose.Schema({
  soundboardDisabled: { type: Boolean, default: false },
  name: { type: String, required: true },
  createdBy: String,
  createdAt: { type: Date, default: Date.now },
  isDefault: { type: Boolean, default: false },
  locked: { type: Boolean, default: false },
});
const VoiceRoom =
  mongoose.models.VoiceRoom || mongoose.model("VoiceRoom", voiceRoomSchema);
const controls = createCommunityControls(mongoose.connection, {
  localOpenRegistration: !hosted && isLocalMongoUri(MONGO_URI) && process.env.CUCURI_LOCAL_OPEN_REGISTRATION === "true",
  hostProfile,
});

// ===== Profil-Whitelists (Avatar + Farbe) =====
const ALLOWED_AVATARS = ["😀", "😎", "🤖", "👾", "🐱", "🦊", "🐼", "🚀", "⭐", "🎮", "🎧", "💜"];
const ALLOWED_COLORS = ["#79dce8", "#ffd166", "#ff8fa3", "#95d5b2", "#b8a9ff", "#ffa36b", "#7dd3fc", "#f472b6"];

// ===== Ränge (Metall) + XP/Level (server-autoritativ) =====
// 150 XP = 1 Level. Rang hängt am Level: Bronze ab 1, Silber ab 5, Gold ab 10,
// Platin ab 15, Diamant ab 20.
// Divo (Admin) hat einen eigenen Rang ÜBER Diamant — unabhängig von XP.
const RANKS = [
  { id: "bronze", name: "Bronze", minLevel: 1, color: "#e8a06b" },
  { id: "silber", name: "Silber", minLevel: 5, color: "#c9d1d9" },
  { id: "gold", name: "Gold", minLevel: 10, color: "#ffd166" },
  { id: "platin", name: "Platin", minLevel: 15, color: "#7dd3fc" },
  { id: "diamant", name: "Diamant", minLevel: 20, color: "#b9f2ff" },
];
const DIVO_RANK = { id: "divo", name: "Divo", color: "#ff5d6c" }; // höchster Rang
const XP_PER_LEVEL = 150;
function levelFromXp(xp) {
  return Math.max(1, Math.floor(Math.max(0, xp || 0) / XP_PER_LEVEL) + 1);
}
function rankIndexFromLevel(level) {
  let idx = 0;
  RANKS.forEach((r, i) => { if (level >= r.minLevel) idx = i; });
  return idx;
}
function rankFromLevel(level) { return RANKS[rankIndexFromLevel(level)]; }
function progressionPayload(xp, userId) {
  const level = levelFromXp(xp);
  if (isAdminId(userId)) {
    const syntheticAdmin = atlasPreview || hostProfile === "staging";
    return {
      xp: Math.max(0, xp || 0),
      level,
      rankId: syntheticAdmin ? "atlas-test-admin" : DIVO_RANK.id,
      rankName: atlasPreview ? "Atlas-Testadmin" : syntheticAdmin ? "Staging-Testadmin" : DIVO_RANK.name,
      rankColor: DIVO_RANK.color,
      nextLevelXp: level * XP_PER_LEVEL,
      nextRank: null,
    };
  }
  const rank = rankFromLevel(level);
  const nextRank = RANKS[rankIndexFromLevel(level) + 1] || null;
  return {
    xp: Math.max(0, xp || 0),
    level,
    rankId: rank.id,
    rankName: rank.name,
    rankColor: rank.color,
    nextLevelXp: level * XP_PER_LEVEL,
    nextRank: nextRank ? { id: nextRank.id, name: nextRank.name, minLevel: nextRank.minLevel } : null,
  };
}

// ===== XP-Verwaltung und Live-Updates =====
const xpWrites = new Map();

function updateXp(id, action, amount, { chatAt, passiveKey } = {}) {
  const key = String(id);
  const previous = xpWrites.get(key) || Promise.resolve();
  const pending = previous.catch(() => {}).then(() => saveXp(id, action, amount, passiveKey, chatAt));
  xpWrites.set(key, pending);
  const cleanup = () => { if (xpWrites.get(key) === pending) xpWrites.delete(key); };
  pending.then(cleanup, cleanup);
  return pending;
}

async function saveXp(id, action, amount, passiveKey, chatAt) {
  const change = action === "remove" ? -amount : amount;
  const next = action === "set" ? amount : { $max: [0, { $add: [{ $ifNull: ["$xp", 0] }, change] }] };
  const filter = { _id: id };
  const fields = { xp: next };
  if (passiveKey || chatAt) filter.$and = [blockFilter()];
  if (passiveKey) {
    filter.xpLastPassiveAward = { $ne: passiveKey };
    fields.xpLastPassiveAward = passiveKey;
  }
  if (chatAt) {
    filter.$or = [{ xpLastChatAt: null }, { xpLastChatAt: { $lte: new Date(chatAt.getTime() - MINUTE_MS) } }];
    fields.xpLastChatAt = chatAt;
  }
  const levelIndex = (xp) => ({ $floor: { $divide: [{ $max: [0, xp] }, XP_PER_LEVEL] } });
  const levelBefore = levelIndex({ $ifNull: ["$xp", 0] });
  const levelAfter = levelIndex(next);
  const notice = {
    _id: new mongoose.Types.ObjectId(),
    kind: "levelUp",
    subject: "$username",
    level: { $add: [levelAfter, 1] },
    timestamp: chatTime(),
  };
  fields.xpNotices = {
    $cond: [
      { $gt: [levelAfter, levelBefore] },
      { $concatArrays: [{ $ifNull: ["$xpNotices", []] }, [notice]] },
      { $ifNull: ["$xpNotices", "$$REMOVE"] },
    ],
  };
  const previous = await User.findOneAndUpdate(
    filter,
    [{ $set: fields }],
    { projection: "xp username", returnDocument: "before", updatePipeline: true },
  ).lean();
  if (!previous) return null;

  const oldXp = previous.xp || 0;
  const xp = action === "set" ? amount : Math.max(0, oldXp + change);
  const data = progressionPayload(xp, id);
  const oldLevel = levelFromXp(oldXp);
  const leveledUp = data.level > oldLevel;
  const sockets = accountSockets(id);
  const soundSocket = leveledUp ? sockets.at(-1) : null;
  for (const socket of sockets) {
    socket.emit("xpUpdate", { ...data, leveledUp, playLevelUp: socket === soundSocket });
  }
  if (leveledUp) void publishLevelNotices();
  if (data.level !== oldLevel) {
    broadcastUserList();
    for (const roomId of new Set(sockets.map((socket) => socket.data.voiceRoomId).filter(Boolean))) {
      broadcastVoicePresence(roomId);
    }
  }
  return data;
}


// ===== In-Memory Sessions / Voice-Tracking =====

const sessions = new Map(); // socket.id -> username
const voiceRoomsUsers = new Map(); // roomId -> Set(socket.id)
const sessionWrites = new Map();

function withSessionWrite(userId, write) {
  const key = String(userId);
  const pending = (sessionWrites.get(key) || Promise.resolve()).catch(() => {}).then(write);
  sessionWrites.set(key, pending);
  const cleanup = () => { if (sessionWrites.get(key) === pending) sessionWrites.delete(key); };
  pending.then(cleanup, cleanup);
  return pending;
}

function sameMember(socket, member) {
  return Boolean(member && socket.connected && socket.data.member === member && !erasingAccounts.has(member.userId));
}

function memberReply(socket) {
  const member = socket.data.member;
  return (event, ...args) => {
    if (sameMember(socket, member) && member.expiresAt.getTime() > Date.now()) socket.emit(event, ...args);
  };
}

function returnToGuest(socket, notify = true) {
  socket.data.authAttempt++;
  clearTimeout(socket.data.sessionExpiryTimer);
  delete socket.data.sessionExpiryTimer;
  socket.leave(MEMBER_ROOM);
  sessions.delete(socket.id);
  delete socket.data.member;
  delete socket.data.userId;
  delete socket.data.blocks;
  delete socket.data.blockedIds;
  leaveVoiceRoom(socket);
  if (notify && socket.connected) {
    socket.join(GUEST_ROOM);
    socket.emit("guestSession");
    socket.emit("guestActivity", guestActivity.snapshot());
  }
  syncActivityXp();
}

async function adminAuthorized(socket) {
  const member = socket.data.member;
  if (!member || !isAdminId(member.userId) || logoutRevocations.has(member.hash)) return false;
  try {
    const active = await User.exists({ _id: member.userId, ...validSessionFilter(member.hash) });
    return Boolean(active && sameMember(socket, member) && !logoutRevocations.has(member.hash));
  } catch {
    return false;
  }
}

async function persistRevocation(hash, entry) {
  if (entry.pending) return false;
  entry.pending = true;
  try {
    await withSessionWrite(entry.userId, () => User.updateOne({ _id: entry.userId, authTokenHash: hash }, revokeSession));
    logoutRevocations.delete(hash);
    return true;
  } catch (err) {
    console.error("Sitzungswiderruf wird wiederholt:", err.name);
    return false;
  } finally {
    entry.pending = false;
  }
}

let validatingSessions = false;
async function validateMemberSessions() {
  if (validatingSessions) return;
  validatingSessions = true;
  try {
    const now = new Date();
    for (const [hash, entry] of logoutRevocations) {
      if (entry.expiresAt <= now) logoutRevocations.delete(hash);
      else void persistRevocation(hash, entry);
    }
    await recheckMemberSessions(now);
  } finally {
    validatingSessions = false;
  }
}

async function recheckMemberSessions(now) {
  const active = [...io.sockets.sockets.values()].flatMap((socket) =>
    socket.data.member ? [{ socket, member: socket.data.member }] : []);
  if (!active.length) return;
  let valid = new Map();
  try {
    const accounts = await User.find({ _id: { $in: [...new Set(active.map(({ member }) => member.userId))] },
      ...blockFilter(), authExpiresAt: { $gt: now } }).select("+authTokenHash authExpiresAt").lean();
    valid = new Map(accounts.map((account) => [String(account._id), account.authTokenHash]));
  } catch (err) {
    console.error("Sitzungen konnten nicht verifiziert werden:", err.name);
  }
  let changed = false;
  for (const { socket, member } of active) {
    if (sameMember(socket, member) && (valid.get(member.userId) !== member.hash || logoutRevocations.has(member.hash))) {
      returnToGuest(socket);
      changed = true;
    }
  }
  if (changed) broadcastUserList();
}

setInterval(validateMemberSessions, 15_000).unref();

function accountSockets(id) {
  const key = String(id);
  return [...io.sockets.sockets.values()].filter((socket) => socket.data.userId === key);
}

function activityAccount(socketId) {
  const socket = io.sockets.sockets.get(socketId);
  return socket?.connected && socket.data.member ? socket.data.userId : undefined;
}

const activityXp = createActivityXp({
  now: () => performance.now(),
  award: (id, xp, passiveKey) => updateXp(id, "add", xp, { passiveKey }),
});

function reportActivityError(err) { console.error("Aktivitäts-XP konnten nicht gespeichert werden:", err.name); }

function syncActivityXp() {
  const online = new Set(Array.from(sessions.keys(), activityAccount).filter(Boolean));
  const voice = new Set();
  for (const members of voiceRoomsUsers.values()) {
    const accounts = new Set(Array.from(members, activityAccount).filter(Boolean));
    if (accounts.size >= 2) for (const id of accounts) voice.add(id);
  }
  activityXp.sync(online, voice).catch(reportActivityError);
}

setInterval(() => activityXp.tick().catch(reportActivityError), 5000).unref();

function chatTime() {
  return new Date().toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" });
}

async function trimChatHistory() {
  const boundary = await Message.findOne({}, "_id").sort({ _id: -1 }).skip(99).lean();
  if (boundary) await Message.deleteMany({ _id: { $lt: boundary._id } });
}

let publishingNotices = false;
let noticeWrites = Promise.resolve();
function withNoticeWrites(write) {
  const pending = noticeWrites.then(write);
  noticeWrites = pending.catch(() => {});
  return pending;
}

async function publishLevelNotices() {
  if (publishingNotices || mongoose.connection.readyState !== 1) return;
  publishingNotices = true;
  try {
    await withNoticeWrites(async () => {
      const accounts = await User.find({ "xpNotices._id": { $exists: true } }, "xpNotices").limit(100).lean();
      for (const account of accounts) {
        for (const notice of account.xpNotices) {
          const { _id, ...data } = notice;
          const result = await Message.updateOne({ _id }, { $setOnInsert: data }, { upsert: true });
          if (result.upsertedCount) io.to(MEMBER_ROOM).emit("chatNotice", notice);
          void notifications.notify(String(account._id), "levelUp", String(_id));
          await User.updateOne({ _id: account._id }, { $pull: { xpNotices: { _id } } });
        }
      }
      if (accounts.length) await trimChatHistory();
    });
  } catch (err) {
    console.error("Levelaufstieg wird erneut zugestellt:", err.name);
  } finally {
    publishingNotices = false;
  }
}
setInterval(publishLevelNotices, 5000).unref();
// ===== Anti-Spam: 8x gleiche Nachricht -> 2 Min. Chat- + Voice-Sperre =====
const tempBans = new Map(); // username -> Ablauf (ms)
const recentMsgs = new Map(); // username -> [{ text, ts }]
const SPAM_WINDOW_MS = 120000;
const SPAM_COUNT = 8;
const SPAM_BAN_MS = 2 * 60 * 1000;
setInterval(() => {
  const now = Date.now();
  for (const [username, entries] of recentMsgs) {
    if (entries.at(-1).ts + SPAM_WINDOW_MS <= now) recentMsgs.delete(username);
  }
  for (const [username, until] of tempBans) if (until <= now) tempBans.delete(username);
}, 60_000).unref();

function isSpam(username, text) {
  const now = Date.now();
  const norm = String(text || "")
    .trim()
    .toLowerCase();
  let arr = recentMsgs.get(username) || [];
  arr = arr.filter((e) => now - e.ts < SPAM_WINDOW_MS);
  arr.push({ text: norm, ts: now });
  recentMsgs.set(username, arr);
  return arr.filter((e) => e.text === norm).length >= SPAM_COUNT ||
    arr.filter((e) => now - e.ts < 10_000).length > 20;
}

function kickUserFromVoice(username) {
  for (const [sid, name] of sessions) {
    if (name !== username) continue;
    const sock = io.sockets.sockets.get(sid);
    if (!sock) continue;
    leaveVoiceRoom(sock);
    sock.emit("voiceKicked", {
      message: "Wegen Spam für 2 Minuten aus dem Voice entfernt.",
    });
  }
}

function publicUser(doc, username) {
  const u = doc || {};
  const prog = progressionPayload(u.xp || 0, u._id);
  return {
    username,
    color: u.color || null,
    avatar: u.avatar || null,
    isAdmin: isAdminId(u._id),
    banned: accountBlocked(u),
    tempBanned: (tempBans.get(username) || 0) > Date.now(),
    xp: prog.xp,
    level: prog.level,
    rankId: prog.rankId,
    rankName: prog.rankName,
    rankColor: prog.rankColor,
  };
}

async function broadcastUserList() {
  try {
    const allUsers = await User.find({ approvalPending: { $ne: true } }, "username color avatar isBanned bannedUntil xp").lean();

    const onlineSet = new Set(sessions.values());
    const usersByName = new Map(allUsers.map((user) => [user.username, user]));
    const onlineArray = Array.from(onlineSet).map((name) => publicUser(usersByName.get(name), name));
    const offlineArray = allUsers
      .filter((u) => !onlineSet.has(u.username))
      .map((u) => publicUser(u, u.username));

    io.to(MEMBER_ROOM).emit("updateUserList", { online: onlineArray, offline: offlineArray });
  } catch (err) {
    console.error("Fehler beim Laden der User-Liste:", err.name);
  }
}

async function initDefaultVoiceRooms() {
  await VoiceRoom.updateOne(
    { isDefault: true },
    { $setOnInsert: { name: "Lobby", createdBy: "system", isDefault: true } },
    { upsert: true },
  );
}

async function voiceMembers(roomId) {
  const memberIds = Array.from(voiceRoomsUsers.get(roomId) || []);
  const names = memberIds.map(
    (socketId) => io.sockets.sockets.get(socketId)?.data.voiceUsername || "Unbekannt",
  );
  let profiles = [];
  try {
    profiles = await User.find(
      { username: { $in: names } },
      "username color avatar isBanned xp",
    ).lean();
  } catch (err) {
    console.error("Fehler beim Laden der Voice-Profile:", err.name);
  }
  return memberIds.map((socketId, i) => {
    const username = names[i];
    const p = profiles.find((x) => x.username === username);
    const prog = progressionPayload(p?.xp || 0, p?._id);
    return {
      socketId,
      username,
      color: p?.color || null,
      avatar: p?.avatar || null,
      isAdmin: isAdminId(p?._id),
      banned: p?.isBanned === true,
      tempBanned: (tempBans.get(username) || 0) > Date.now(),
      xp: prog.xp,
      level: prog.level,
      rankId: prog.rankId,
      rankName: prog.rankName,
      rankColor: prog.rankColor,
    };
  });
}

async function broadcastVoicePresence(roomId) {
  try {
    io.to(MEMBER_ROOM).emit("voicePresence", { roomId, members: await voiceMembers(roomId) });
  } catch (err) {
    console.error("Fehler bei voicePresence:", err.name);
  }
}

function leaveVoiceRoom(socket) {
  socket.data.voiceJoinVersion = (socket.data.voiceJoinVersion || 0) + 1;
  const roomId = socket.data.voiceRoomId;
  if (!roomId) return;
  const members = voiceRoomsUsers.get(roomId);
  members?.delete(socket.id);
  screenShare.leave(socket, roomId);
  socket.leave(`voice-${roomId}`);
  socket.to(`voice-${roomId}`).emit("userLeftVoice", { socketId: socket.id });

  if (!members?.size) voiceRoomsUsers.delete(roomId);
  delete socket.data.voiceRoomId;
  delete socket.data.voiceUsername;
  delete socket.data.voiceMuted;
  delete socket.data.voiceSoundboard;
  syncActivityXp();
  broadcastVoicePresence(roomId);
}

function sendVoiceSignal(socket, targetId, event, data) {
  const roomId = socket.data.voiceRoomId;
  if (!socket.data.member || !roomId || typeof targetId !== "string" || targetId === socket.id) return;
  const members = voiceRoomsUsers.get(roomId);
  const target = io.sockets.sockets.get(targetId);
  if (!members?.has(socket.id) || !members.has(targetId) || !target?.data.member ||
      target.data.voiceRoomId !== roomId || target.data.member.expiresAt.getTime() <= Date.now()) return;
  target.emit(event, { fromId: socket.id, ...data });
}

function voiceDescription(value, type) {
  if (value?.type !== type || typeof value.sdp !== "string" || !value.sdp || Buffer.byteLength(value.sdp) > 24 * 1024) return;
  return { type, sdp: value.sdp };
}

function voiceCandidate(value) {
  if (typeof value?.candidate !== "string" || Buffer.byteLength(value.candidate) > 2048) return;
  const result = { candidate: value.candidate };
  for (const key of ["sdpMid", "usernameFragment"]) {
    if (value[key] === null || (typeof value[key] === "string" && value[key].length <= 256)) result[key] = value[key];
  }
  if (value.sdpMLineIndex === null || (Number.isInteger(value.sdpMLineIndex) &&
      value.sdpMLineIndex >= 0 && value.sdpMLineIndex < 256)) result.sdpMLineIndex = value.sdpMLineIndex;
  return result;
}

const screenShare = createScreenShare({
  sockets: io.sockets.sockets, roomMembers: voiceRoomsUsers,
  available: (socket) => {
    const member = socket.data.member;
    return socket.connected && member && member.expiresAt.getTime() > Date.now() &&
      !logoutRevocations.has(member.hash) && mongoose.connection.readyState === 1 &&
      (!controls.get().maintenance || isAdminId(member.userId));
  },
  description: voiceDescription, candidate: voiceCandidate,
  report: (fields) => controls.reports.updateOne({ messageId: fields.messageId, reporter: fields.reporter },
    { $setOnInsert: { ...fields, kind: "screen", status: "open", at: new Date() } }, { upsert: true }),
});

// ===== Jugendwort der 8c =====
const youthPoll = mountJugendwort(app, {
  bearerAccount,
  events: mongoose.connection.collection("jugendwort_events"),
});

let voiceModerationVersion = 0;
const memberEmit = (event, data) => io.to(MEMBER_ROOM).emit(event, data);
const notifications = createNotifications({ db: mongoose.connection, User, accountSockets, controls, sameMember,
  respondInvite: (...args) => games.respondInvite(...args),
  async visible(socket, rows) {
    const active = rows.filter(({ source }) => !source || !socket.data.blockedIds?.has(source));
    const [targetRows, sources, calendarIds] = await Promise.all([
      Message.find({ _id: { $in: active.filter(({ kind }) => !kind.startsWith("calendar") && kind !== "gameInvite").map(({ target }) => target) } })
        .select(chat.projection).lean(),
      User.find({ _id: { $in: active.flatMap(({ source }) => source ? [source] : []) }, ...blockFilter() }, "username +blockedUsers").lean(),
      calendar.visibleNotifications(active.filter(({ kind }) => kind.startsWith("calendar")).map(({ target }) => target)),
    ]);
    const ids = new Map(targetRows.map((row) => [String(row._id), row]));
    const allowed = new Map(sources.filter((user) => !user.blockedUsers?.some((id) => String(id) === socket.data.userId))
      .map((user) => [String(user._id), user.username]));
    const refs = await chat.references(targetRows);
    const safe = new Map();
    for (const { _id, kind, target, source, distinct, inviteDecision } of active) {
      if (source && !allowed.has(source)) continue;
      const id = String(_id);
      if (kind.startsWith("calendar")) {
        if (calendarIds.has(target)) safe.set(id, calendarIds.get(target));
        continue;
      }
      if (kind === "gameInvite") {
        if (inviteDecision) safe.set(id, { invite: inviteDecision === "accept" ? "accepted" : "declined" });
        else {
          const invite = games.invitePreview(target, socket.data.userId, socket.data.blockedIds, distinct);
          if (invite) safe.set(id, invite.invite === "expired" ? invite : { ...invite, actor: allowed.get(source) });
        }
        continue;
      }
      const row = ids.get(target);
      if (!chat.allows(socket, row)) continue;
      if (kind === "reply" && controls.get().features.chat && String(refs.get(String(row.replyTo))?.authorId) === socket.data.userId ||
          kind === "mention" && controls.get().features.chat && row.mentions?.some((id) => String(id) === socket.data.userId)) {
        safe.set(id, { actor: allowed.get(source), excerpt: row.msg?.slice(0, 130) });
      } else if (kind === "announcement" && row.kind === kind) {
        safe.set(id, { excerpt: row.msg?.slice(0, 130) });
      } else if (kind === "levelUp" && row.kind === kind) {
        safe.set(id, { level: row.level });
      }
    }
    return safe;
  },
});
const chat = createChatCommunity({
  Message, User, controls, io, sameMember, isAdminId, adminAuthorized, notify: notifications.notify,
  moderateDelete: (actor, id) => adminCenter.execute(actor, "chat.delete", { id, confirm: true }),
});
const chatSearch = createChatSearch({ Message, User, chat, controls, sameMember });
const calendar = createClassCalendar({ db: mongoose.connection, io, controls, sameMember, isAdminId,
  notify: notifications.notify, accountSockets, administration: (actor, input) => adminCenter.execute(actor, "calendar.moderate", input) });
const games = createGameLobbies({ User, io, controls, sameMember, accountSockets, notify: notifications.notify });
const soundboard = createSoundboard({ io, User, controls, sameMember, voiceRoomsUsers, validSessionFilter, catalog: soundboardCatalog });
let calendarTimer;
function startCalendarReminders() {
  const sweep = () => calendar.deliverReminders().catch((error) => console.error("Kalendererinnerungen:", error.name));
  if (!calendarTimer) calendarTimer = setInterval(sweep, 60_000).unref();
  void sweep();
}
function broadcastControls() {
  const { maintenance, registration, chatLocked, slowSeconds, features } = controls.get();
  io.emit("communityAccess", { maintenance, registration });
  memberEmit("chatSettings", { chatLocked, slowSeconds });
  memberEmit("communityFeatures", features);
}
function broadcastRooms() {
  VoiceRoom.find({}, "name locked isDefault").sort({ isDefault: -1, createdAt: 1 }).lean()
    .then((rooms) => memberEmit("voiceRoomsChanged", rooms))
    .catch((error) => console.error("Voice-Raumliste:", error.name));
}
function evictVoice({ userId, roomId }) {
  voiceModerationVersion++;
  for (const socket of io.sockets.sockets.values()) {
    if (!socket.data.voiceRoomId || (roomId && socket.data.voiceRoomId !== roomId) ||
        (userId && socket.data.userId !== userId)) continue;
    leaveVoiceRoom(socket);
    socket.emit("voiceKicked", { message: "Die Voice-Teilnahme wurde durch die Moderation beendet." });
  }
}
const adminCenter = installAdminCenter(app, {
  db: mongoose.connection, User, Message, VoiceRoom, controls, bearerAccount, isAdminId, adminViewCookie, adminViewAccount,
  isValidUsernameFormat, isReservedUsername, updateXp, levelFromXp, memberEmit, broadcastControls,
  broadcastUserList,
  broadcastRooms, evictVoice, stopScreen: screenShare.stop, pinChat: chat.setPin, poll: youthPoll.adminOverview,
  publishPoll: youthPoll.publish, allowOfficialPollStart: hostProfile !== "staging",
  updateSoundboard(scope, id, enabled) {
    voiceModerationVersion++;
    soundboard.moderate(scope, id, enabled);
  },
  calendarModerate: calendar.moderate, calendarAdmin: calendar.admin,
  gamesAdmin: games.admin, cancelGame: games.cancel,
  live() {
    const online = new Set();
    const voice = {};
    for (const socket of io.sockets.sockets.values()) {
      if (!socket.data.member) continue;
      online.add(socket.data.userId);
      if (socket.data.voiceRoomId) {
        const participants = voice[socket.data.voiceRoomId] ??= [];
        if (!participants.some((entry) => entry.id === socket.data.userId)) {
          participants.push({ id: socket.data.userId, username: sessions.get(socket.id) });
        }
      }
    }
    return { online: [...online], voice, screens: screenShare.live(), connections: io.sockets.sockets.size,
      uptime: Math.floor(process.uptime()), memory: process.memoryUsage().rss };
  },
  async changeAccount(userId, patch, filter = {}) {
    const updated = await withSessionWrite(userId, async () => {
      const result = await User.updateOne({ _id: userId, ...filter }, { $set: patch, ...revokeSession });
      if (result.matchedCount) {
        games.removeMember(String(userId));
        for (const socket of accountSockets(userId)) returnToGuest(socket);
      }
      return result.matchedCount;
    });
    broadcastUserList();
    return updated;
  },
  async removeAccount(user) {
    return withNoticeWrites(() => withSessionWrite(user._id, async () => {
      const id = String(user._id);
      let removed;
      erasingAccounts.add(id);
      try {
        removed = await eraseAccount({
          db: mongoose.connection, user, users: User.collection, messages: Message.collection, calendar, notifications,
        });
      } finally {
        erasingAccounts.delete(id);
      }
      if (!removed) return false;
      games.removeMember(String(user._id));
      for (const socket of accountSockets(user._id)) returnToGuest(socket);
      for (const id of removed) memberEmit("adminMessageDeleted", { id: String(id) });
      broadcastUserList();
      return true;
    }));
  },
  async clearChat() {
    await withNoticeWrites(async () => {
      await User.updateMany({ "xpNotices._id": { $exists: true } }, { $unset: { xpNotices: "" } });
      await Message.deleteMany({});
      io.to(MEMBER_ROOM).emit("loadHistory", [], null, true);
    });
  },
  async announce(msg) {
    const notice = await Message.create({ kind: "announcement", msg, timestamp: chatTime() });
    memberEmit("chatNotice", notice.toObject());
    void notifications.announce(String(notice._id));
    await trimChatHistory();
  },
  disconnectMembers() {
    for (const socket of io.sockets.sockets.values()) {
      if (socket.data.member && !isAdminId(socket.data.userId)) returnToGuest(socket);
    }
    broadcastUserList();
  },
});

function finishYouthPoll() {
  return youthPoll.finalizeIfDue().catch((err) => console.error("Jugendwort-Abschluss fehlgeschlagen:", err.name));
}

// ===== Socket.IO Chat + Admin + Voice =====

io.on("connection", (socket) => {
  if (stagingGate) {
    const until = stagingGate.expiry(socket.request);
    if (!until) return socket.disconnect(true);
    const timer = setTimeout(() => socket.disconnect(true), Math.max(0, until - Date.now())).unref();
    socket.once("disconnect", () => clearTimeout(timer));
  }
  socket.data.authAttempt = 0;
  socket.join(GUEST_ROOM);
  socket.emit("guestActivity", guestActivity.snapshot());
  const memberPackets = createRateLimit(300, MINUTE_MS);
  socket.use(([event], next) => {
    const member = socket.data.member;
    if (member) {
      if (event === "logout") return next();
      if (erasingAccounts.has(member.userId)) return;
      if (member.expiresAt.getTime() <= Date.now() || logoutRevocations.has(member.hash) || mongoose.connection.readyState !== 1 ||
          (controls.get().maintenance && !isAdminId(member.userId))) {
        returnToGuest(socket);
        broadcastUserList();
        return;
      }
      if (memberPackets(socket.id) && !guestEvents.has(event)) next();
      return;
    }
    if (!publicPackets(clientIp(socket.request))) return;
    if (guestEvents.has(event)) next();
    else socket.emit("authRequired");
  });
  screenShare.attach(socket);
  chat.attach(socket, memberHistoryPage);
  chatSearch.attach(socket);
  notifications.attach(socket);
  calendar.attach(socket);
  games.attach(socket);
  soundboard.attach(socket);

  // ===== REGISTER =====
  socket.on("register", async (data) => {
    if (!databaseInitialized || mongoose.connection.readyState !== 1) {
      return socket.emit(
        "registerError",
        "Verbindung zur Datenbank wird aufgebaut... Bitte kurz warten.",
      );
    }

    const { username, password, invitation } = data || {};
    const attempt = socket.data.authAttempt;
    if (typeof password !== "string" || password.length < 8 || Buffer.byteLength(password) > 72)
      return socket.emit("registerError", "Passwort: mindestens 8 Zeichen, höchstens 72 UTF-8-Bytes.");
    // Format-Regeln sind öffentlich → spezifische Meldung ist ok.
    if (!isValidUsernameFormat(username))
      return socket.emit(
        "registerError",
        "Username: 3–20 Zeichen (Buchstaben, Zahlen, _, -, äöüß).",
      );
    // Reserviert-Prüfung VOR dem Rate-Limit (billig, kein DB-Zugriff).
    // Gleiche neutrale Antwort wie bei vergebenen Namen → kein Orakel.
    const claimDivo = localDivoClaimEnabled && username === "Divo";
    if (isReservedUsername(username) && !claimDivo)
      return socket.emit(
        "registerError",
        "Dieser Username ist leider nicht verfügbar.",
      );
    // Rate-Limit gegen Bot-Registrierungen (pro IP, pro Stunde).
    // Fehlversuche zählen nicht als erstellte Accounts (siehe registerCreated).
    const ip = clientIp(socket.request);
    if ((pendingRegistrations.get(ip) || 0) >= 2 || !registerAllowed(ip))
      return socket.emit(
        "registerError",
        "Zu viele Registrierungen. Bitte später erneut versuchen.",
      );

    pendingRegistrations.set(ip, (pendingRegistrations.get(ip) || 0) + 1);
    try {
      // Vergebene Namen: dieselbe neutrale Antwort wie reservierte,
      // damit keine Username-Existenz verraten wird.
      await User.init();
      const { registration, maintenance } = await controls.initialize();
      if (maintenance || registration === "closed") return socket.emit("registerError", "Die Registrierung ist gerade geschlossen.");
      if (claimDivo) {
        const unavailable = () => socket.emit("registerError", "Für Divo ist ein gültiger lokaler Einmalcode erforderlich.");
        if (typeof invitation !== "string" || !/^[A-Za-z0-9_-]{24}$/.test(invitation)) return unavailable();
        const filter = { _id: new mongoose.Types.ObjectId(adminId), username: "Divo",
          "localDivoClaim.hash": hashToken(invitation) };
        if (!await User.collection.findOne({ ...filter, "localDivoClaim.expiresAt": { $gt: new Date() } }, { projection: { _id: 1 } })) return unavailable();
        const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
        const claimed = await controls.serialize(async () => {
          if (controls.get().maintenance || controls.get().registration !== registration) return false;
          return withSessionWrite(adminId, async () => {
            const result = await User.collection.updateOne({ ...filter, "localDivoClaim.expiresAt": { $gt: new Date() } },
              { $set: { password: passwordHash }, $unset: { ...revokeSession.$unset, localDivoClaim: "" } });
            if (!result.modifiedCount) return false;
            for (const active of accountSockets(adminId)) returnToGuest(active);
            return true;
          });
        });
        if (!claimed) return unavailable();
        registerCreated(ip);
        socket.emit("registerSuccess");
        socket.emit("communityAccess", { maintenance, registration, localDivoClaim: false });
        broadcastUserList();
        return;
      }
      if (await User.exists({ username }))
        return socket.emit(
          "registerError",
          "Dieser Username ist leider nicht verfügbar.",
        );

      const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
      let member;
      const error = await controls.serialize(async () => {
        if (controls.get().maintenance || controls.get().registration !== registration) {
          return "Die Registrierungseinstellungen wurden geändert.";
        }
        if (registration === "invite") {
          const created = await controls.registerWithInvite(invitation, (session) =>
            User.create([{ username, password: passwordHash }], { session }));
          if (!created) return "Eine gültige, unbenutzte Einladung ist erforderlich.";
        } else if (registration === "open" && socket.connected && !socket.data.member && socket.data.authAttempt === attempt) {
          const { token, hash, expiresAt } = createSession(false, undefined, hashSession);
          const account = new User({ username, password: passwordHash, authTokenHash: hash, authExpiresAt: expiresAt });
          await withSessionWrite(account._id, async () => {
            await account.save();
            member = activateMember(account, token, hash, expiresAt, attempt, false);
          });
        } else {
          await User.create({ username, password: passwordHash, ...(registration === "approval" && { approvalPending: true }) });
        }
        return null;
      });
      if (error) return socket.emit("registerError", error);
      registerCreated(ip);

      socket.emit("registerSuccess", registration === "approval" ? { pending: true } : undefined);
      if (member) void loadMemberHistory(member);
      else broadcastUserList();
    } catch (err) {
      // Race: zwei gleichzeitige Registrierungen → Unique-Index schlägt zu.
      // Gleiche neutrale Antwort, keine DB-Details, kein Stacktrace.
      if (err && err.code === 11000)
        return socket.emit(
          "registerError",
          "Dieser Username ist leider nicht verfügbar.",
        );
      if (err?.code === 20) return socket.emit("registerError", "Die Registrierung per Einladung ist auf dieser Datenbank nicht verfügbar.");
      console.error("Register Fehler:", err.name);
      socket.emit("registerError", "Registrierung fehlgeschlagen.");
    } finally {
      const remaining = pendingRegistrations.get(ip) - 1;
      if (remaining) pendingRegistrations.set(ip, remaining);
      else pendingRegistrations.delete(ip);
    }
  });

  // Gemeinsamer Login-Abschluss (Passwort- und Token-Login).
  // loginSuccess geht SOFORT raus; alles danach darf einen bereits
  // erfolgreichen Login niemals in einen loginError verwandeln
  // (sonst würde ein später DB-Schluckauf den User fälschlich ausloggen).
  function activateMember(user, token, hash, expiresAt, attempt, remembered) {
    const username = user.username;
    const userId = String(user._id);
    if (controls.get().maintenance && !isAdminId(userId)) {
      if (socket.connected && socket.data.authAttempt === attempt) socket.emit("loginError", "Cucuri ist im Wartungsmodus.");
      return null;
    }
    for (const active of accountSockets(userId)) {
      if (active.data.member.hash !== hash) returnToGuest(active);
    }
    if (!socket.connected || socket.data.authAttempt !== attempt) return null;
    const member = { userId, hash, expiresAt, username };
    socket.data.member = member;
    socket.data.userId = userId;
    socket.data.blockedIds = new Set((user.blockedUsers || []).map(String));
    socket.data.sessionExpiryTimer = setTimeout(() => {
      if (!sameMember(socket, member)) return;
      returnToGuest(socket);
      broadcastUserList();
    }, Math.max(0, expiresAt.getTime() - Date.now())).unref();
    sessions.set(socket.id, username);
    socket.leave(GUEST_ROOM);
    socket.join(MEMBER_ROOM);
    socket.emit("loginSuccess", { username, token, isAdmin: isAdminId(userId), showUserLevels: user.showUserLevels === true,
      ...(remembered !== undefined && { remembered }) });
    soundboard.initialize(socket, user);
    const { chatLocked, slowSeconds } = controls.get();
    socket.emit("chatSettings", { chatLocked, slowSeconds });
    socket.emit("communityFeatures", controls.get().features);
    socket.emit("blockedUsers", []);
    socket.emit("xpUpdate", progressionPayload(user.xp || 0, userId));
    syncActivityXp();
    return member;
  }

  async function memberHistoryPage(member, size = 50, before) {
    const entries = await Message.find(before ? { _id: { $lt: before } } : {})
      .select(chat.projection).sort({ _id: -1 }).limit(size + 1).lean();
    const older = entries.length > size ? String(entries[size - 1]._id) : null;
    const history = entries.slice(0, size).reverse();
    const names = [...new Set(history.filter((m) => !m.kind).map((m) => m.username))];
    const [banned, admin, originals] = await Promise.all([
      User.find({ username: { $in: names }, $or: [{ isBanned: true }, { bannedUntil: { $gt: new Date() } }] }, "username").lean(),
      adminId ? User.findById(adminId, "username").lean() : null,
      chat.references(history),
    ]);
    if (!sameMember(socket, member)) return;
    const bannedNames = new Set(banned.map(({ username }) => username));
    const messages = history.filter((row) => chat.allows(socket, row)).map((row) => chat.packet(socket, row, originals))
      .map((m) => m.kind ? m : {
        ...m, isAdmin: admin?.username === m.username,
        senderBanned: bannedNames.has(m.username) || (tempBans.get(m.username) || 0) > Date.now(),
      });
    return { messages, older };
  }
  async function loadMemberHistory(member) {
    if (!sameMember(socket, member)) return;
    try {
      const me = await User.findById(member.userId, "blockedUsers").lean();
      const hidden = await User.find({ _id: { $in: me?.blockedUsers || [] } }, "username").lean();
      if (!sameMember(socket, member)) return;
      socket.data.blocks = new Set(hidden.map(({ username }) => username));
      socket.data.blockedIds = new Set((me?.blockedUsers || []).map(String));
      socket.emit("blockedUsers", [...socket.data.blocks]);
      const page = await memberHistoryPage(member);
      if (page) memberReply(socket)("loadHistory", page.messages, page.older);

      broadcastUserList();
    } catch (err) {
      console.error("Login-Folgefehler (Login bleibt gültig):", err.name);
    }
  }
  socket.on("loadOlderHistory", async (payload, ack) => {
    const member = socket.data.member;
    const { before } = payload || {};
    if (!member || typeof ack !== "function" || typeof before !== "string" ||
      !mongoose.isObjectIdOrHexString(before)) return;
    try {
      const page = await memberHistoryPage(member, 50, before);
      if (page && member.expiresAt.getTime() > Date.now()) ack(page);
    } catch (error) {
      if (sameMember(socket, member)) ack({ error: "Ältere Nachrichten konnten nicht geladen werden." });
    }
  });

  // ===== LOGIN =====
  socket.on("login", async (data) => {
    if (!databaseInitialized || mongoose.connection.readyState !== 1) {
      return socket.emit(
        "loginError",
        "Verbindung zur Datenbank wird aufgebaut... Bitte kurz warten.",
      );
    }

    const attempt = ++socket.data.authAttempt;
    const failed = (message) => {
      if (socket.data.authAttempt === attempt && !socket.data.member) socket.emit("loginError", message);
    };
    const { username, password, remember } = data || {};
    if (!isValidUsernameFormat(username) || typeof password !== "string" || !password || Buffer.byteLength(password) > 72)
      return failed("Falsche Daten oder Account existiert nicht!");
    // Rate-Limit VOR bcrypt.compare (CPU-Schutz): 10 Fehlversuche pro
    // IP+Username → 15 Min Cooldown. Erfolgreicher Login setzt zurück.
    const loginIp = clientIp(socket.request);
    const loginKey = loginRateKey(loginIp, username);
    if (!passwordAttempts(loginIp) || loginInFlight.has(loginKey) || isLoginBlocked(loginIp, username))
      return failed("Zu viele Versuche. Bitte in 15 Minuten erneut versuchen.");
    loginInFlight.add(loginKey);
    try {
      // Nur benötigte Felder laden (kleineres Payload als Voll-Dokument).
      const user = await User.findOne({ username }, "username password isBanned bannedUntil xp showUserLevels approvalPending");
      if (!user) {
        await bcrypt.compare(password, timingHash);
        recordLoginFail(loginIp, username);
        return failed("Falsche Daten oder Account existiert nicht!");
      }
      let passwordOk = false;
      let passwordHash = user.password;
      if (isBcryptHash(user.password)) {
        passwordOk = await bcrypt.compare(password, user.password);
      } else {
        // Lazy-Migration: alter Klartext-Account. Nur bei korrektem
        // Passwort auf bcrypt-Hash upgraden, sonst nichts ändern.
        if (password === user.password) {
          passwordOk = true;
          passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
        } else await bcrypt.compare(password, timingHash);
      }
      if (!passwordOk) {
        recordLoginFail(loginIp, username);
        return failed("Falsche Daten oder Account existiert nicht!");
      }
      resetLoginFails(loginIp, username);
      if (user.approvalPending) return failed("Dein Konto wartet auf die manuelle Freigabe.");
      if (accountBlocked(user))
        return failed("Du wurdest gebannt.");

      const { token, hash, expiresAt } = createSession(remember, undefined, hashSession);
      const member = await withSessionWrite(user._id, async () => {
        if (!socket.connected || socket.data.authAttempt !== attempt) return null;
        if ((await controls.initialize()).maintenance && !isAdminId(user._id)) {
          failed("Cucuri ist im Wartungsmodus.");
          return null;
        }
        const account = await User.findOneAndUpdate(
          { _id: user._id, username, password: user.password, ...blockFilter() },
          { $set: { authTokenHash: hash, authExpiresAt: expiresAt, password: passwordHash }, $unset: { authToken: "" } },
          { returnDocument: "after", projection: "username xp showUserLevels blockedUsers soundboardFavorites soundboardPreferencesVersion" },
        ).lean();
        if (!account) { failed("Konto ist nicht verfügbar."); return null; }
        return activateMember(account, token, hash, expiresAt, attempt);
      });
      if (member) await loadMemberHistory(member);
    } catch (err) {
      console.error("Login Fehler:", err.name);
      failed("Datenbank-Fehler beim Login.");
    } finally {
      loginInFlight.delete(loginKey);
    }
  });

  // ===== TOKEN-LOGIN ("Dieses Gerät merken") =====
  socket.on("loginWithToken", async (data) => {
    if (!databaseInitialized || mongoose.connection.readyState !== 1) {
      return socket.emit(
        "loginError",
        "Verbindung zur Datenbank wird aufgebaut... Bitte kurz warten.",
      );
    }

    const attempt = ++socket.data.authAttempt;
    const failed = () => {
      if (socket.data.authAttempt === attempt && !socket.data.member) {
        socket.emit("loginError", "Sitzung abgelaufen. Bitte erneut einloggen.");
      }
    };
    const { username, token } = data || {};
    if (!isValidUsernameFormat(username) || typeof token !== "string" || !TOKEN_FORMAT.test(token) ||
        !sessionAttempts(clientIp(socket.request))) return failed();
    const hash = hashSession(token);
    if (logoutRevocations.has(hash)) return failed();

    try {
      const user = await User.findOne({ username, ...validSessionFilter(hash) }, "_id").lean();
      if (!user) return failed();
      const member = await withSessionWrite(user._id, async () => {
        if (logoutRevocations.has(hash) || socket.data.authAttempt !== attempt || !socket.connected) return null;
        const account = await User.findOne({ _id: user._id, ...validSessionFilter(hash) },
          "username xp showUserLevels blockedUsers authExpiresAt soundboardFavorites soundboardPreferencesVersion").lean();
        if (!account || logoutRevocations.has(hash)) { failed(); return null; }
        if ((await controls.initialize()).maintenance && !isAdminId(account._id)) {
          failed();
          return null;
        }
        return activateMember(account, token, hash, account.authExpiresAt, attempt);
      });
      if (member) await loadMemberHistory(member);
    } catch (err) {
      console.error("Token-Login Fehler:", err.name);
      failed();
    }
  });

  // ===== LOGOUT =====
  socket.on("logout", async (ack) => {
    const member = socket.data.member;
    if (member) logoutRevocations.set(member.hash, member);
    if (member) games.removeMember(member.userId);
    returnToGuest(socket);
    if (!member) {
      if (typeof ack === "function") ack({ revoked: false });
      return;
    }
    for (const active of accountSockets(member.userId)) {
      if (active.data.member.hash === member.hash) returnToGuest(active);
    }
    const revoked = await persistRevocation(member.hash, member);
    if (typeof ack === "function") ack({ revoked });
    broadcastUserList();
  });

  // ===== PROFILE =====
  socket.on("getProfile", async (data) => {
    const reply = memberReply(socket);
    const { username } = data || {};
    if (!isValidUsernameFormat(username)) return reply("profileData", { ok: false, message: "Profil nicht gefunden." });
    try {
      const user = await User.findOne({ username, approvalPending: { $ne: true } }, "username bio color avatar isBanned bannedUntil xp");
      if (!user)
        return reply("profileData", { ok: false, message: "Profil nicht gefunden." });
      const isOwn = String(user._id) === socket.data.userId;
      const prog = progressionPayload(user.xp || 0, user._id);
      reply("profileData", {
        ok: true,
        username: user.username,
        bio: user.bio || "",
        color: user.color || null,
        avatar: user.avatar || null,
        isOwn,
        isAdmin: isAdminId(user._id),
        banned: accountBlocked(user),
        tempBanned: (tempBans.get(user.username) || 0) > Date.now(),
        xp: prog.xp,
        level: prog.level,
        rankId: prog.rankId,
        rankName: prog.rankName,
        rankColor: prog.rankColor,
        nextLevelXp: prog.nextLevelXp,
        nextRank: prog.nextRank,
      });
    } catch (err) {
      console.error("getProfile Fehler:", err.name);
      reply("profileData", { ok: false, message: "Fehler beim Laden." });
    }
  });

  socket.on("saveProfile", async (data) => {
    const reply = memberReply(socket);
    const member = socket.data.member;
    if (!member)
      return reply("profileSaved", { ok: false, message: "Nicht eingeloggt." });

    let { bio, color, avatar } = data || {};
    bio = typeof bio === "string" ? bio.trim().slice(0, 160) : "";
    if (color && !ALLOWED_COLORS.includes(color))
      return reply("profileSaved", { ok: false, message: "Ungültige Farbe." });
    if (avatar && !ALLOWED_AVATARS.includes(avatar))
      return reply("profileSaved", { ok: false, message: "Ungültiger Avatar." });

    try {
      const result = await User.updateOne(
        { _id: member.userId, ...validSessionFilter(member.hash) },
        { $set: { bio, color: color || null, avatar: avatar || null } },
      );
      reply("profileSaved", result.matchedCount ? { ok: true } : { ok: false, message: "Sitzung abgelaufen." });
    } catch (err) {
      console.error("saveProfile Fehler:", err.name);
      reply("profileSaved", { ok: false, message: "Fehler beim Speichern." });
    }
  });

  socket.on("setLevelVisibility", async (enabled) => {
    const reply = memberReply(socket);
    const id = socket.data.userId;
    if (!id || typeof enabled !== "boolean") return;
    try {
      const result = await User.updateOne({ _id: id, ...validSessionFilter(socket.data.member.hash) }, { $set: { showUserLevels: enabled } });
      if (result.matchedCount) {
        for (const active of accountSockets(id)) active.emit("levelVisibility", enabled);
      }
    } catch (err) {
      console.error("Levelanzeige konnte nicht gespeichert werden:", err.name);
      reply("levelVisibilityError");
    }
  });

  socket.on("reportMessage", async (data) => {
    const reply = memberReply(socket);
    const member = socket.data.member;
    if (!member) return;
    const { messageId, reason } = data || {};
    if (typeof messageId !== "string" || !mongoose.isObjectIdOrHexString(messageId) ||
        typeof reason !== "string" || !reason.trim() || reason.length > 240) return reply("moderationFeedback", "Ungültige Meldung.");
    try {
      const message = await Message.findOne({ _id: messageId, kind: { $exists: false } }, "username").lean();
      if (!message || !sameMember(socket, member) || socket.data.blocks?.has(message.username)) {
        return reply("moderationFeedback", "Nachricht nicht verfügbar.");
      }
      await controls.reports.updateOne({ messageId, reporter: member.userId },
        { $setOnInsert: { messageId, reporter: member.userId, username: message.username, reason: reason.trim(), status: "open", at: new Date() } },
        { upsert: true });
      reply("moderationFeedback", "Meldung an die Moderation gesendet.");
    } catch (error) {
      reply("moderationFeedback", error.code === 11000 ? "Nachricht wurde bereits gemeldet." : "Meldung konnte nicht gespeichert werden.");
    }
  });

  socket.on("setUserBlocked", async (data) => {
    const reply = memberReply(socket);
    const member = socket.data.member;
    const { username, blocked } = data || {};
    if (!member || !isValidUsernameFormat(username) || typeof blocked !== "boolean") return;
    try {
      const target = await User.findOne({ username }, "_id").lean();
      if (!target || String(target._id) === member.userId || !sameMember(socket, member)) return;
      const settings = await User.findOneAndUpdate({ _id: member.userId, ...validSessionFilter(member.hash) },
        { [blocked ? "$addToSet" : "$pull"]: { blockedUsers: target._id } }, { returnDocument: "after", projection: { blockedUsers: 1 } }).lean();
      if (!settings) return;
      const hidden = await User.find({ _id: { $in: settings.blockedUsers || [] } }, "username").lean();
      games.updateBlocks(member.userId, settings.blockedUsers || []);
      for (const active of accountSockets(member.userId)) {
        active.data.blocks = new Set(hidden.map((user) => user.username));
        active.data.blockedIds = new Set((settings.blockedUsers || []).map(String));
        screenShare.refresh(active);
        active.emit("blockedUsers", [...active.data.blocks]);
      }
      reply("moderationFeedback", blocked ? "Profil und Voice lokal stummgeschaltet." : "Blockierung aufgehoben.");
    } catch {
      reply("moderationFeedback", "Blockierung konnte nicht gespeichert werden.");
    }
  });

  // ===== CHAT MESSAGE =====
  socket.on("chatMessage", async (payload) => {
    const member = socket.data.member;
    if (!member) return;
    const { userId } = member;

    try {
      const user = await User.findOne({ _id: userId, ...validSessionFilter(member.hash) }, "username avatar color chatBlockedUntil").lean();
      if (!user || !sameMember(socket, member)) return;
      const username = user.username;
      if ((tempBans.get(username) || 0) > Date.now()) return; // temporär stummgeschaltet

      const timestamp = chatTime();
      const denied = controls.admitChat(userId, user, isAdminId(userId));
      if (denied) return socket.emit("moderationFeedback", denied);
      const { msg, replyTo, replyRecipient, mentions, error } = await chat.body(socket, payload);
      if (!sameMember(socket, member)) return;
      if (error) return socket.emit("moderationFeedback", error);

      if (isSpam(username, msg)) {
        tempBans.set(username, Date.now() + SPAM_BAN_MS);
        recentMsgs.delete(username);
        kickUserFromVoice(username);
        io.to(MEMBER_ROOM).emit("chatNotice", {
          kind: "moderation",
          subject: username,
          timestamp,
          sentAt: Date.now(),
        });
        broadcastUserList(); // Lobby sofort rot markieren
        return;
      }

      const messageData = {
        username,
        msg,
        timestamp,
        avatar: user.avatar || null,
        color: user.color || null,
        isAdmin: isAdminId(userId),
      };

      const newMsg = new Message({ ...messageData, authorId: userId, replyTo, mentions });
      await newMsg.save();
      guestActivity.mark();
      const row = { ...newMsg.toObject(), isAdmin: messageData.isAdmin };
      chat.publish("chatMessage", row, await chat.references([row]));
      chat.deliverNotifications(socket, row, replyRecipient);

      updateXp(userId, "add", CHAT_XP, { chatAt: new Date(Date.now()) }).catch(reportActivityError);
      await trimChatHistory();
    } catch (err) {
      console.error("Fehler beim Speichern der Nachricht:", err.name);
    }
  });

  // Frühere Socket-Clients nutzen dieselben Berechtigungen und denselben Audit-Pfad.
  const legacyAdminActions = {
    adminDeleteUser: ["user.delete", "adminActionResult"],
    adminXp: ["user.xp", "adminXpResult"],
    adminToggleBan: ["user.ban", "adminActionResult"],
    adminRenameUser: ["user.rename", "adminActionResult"],
    adminClearChat: ["chat.clear", "adminActionResult"],
    adminDeleteMessage: ["chat.delete", "adminActionResult"],
  };
  for (const [event, [action, response]] of Object.entries(legacyAdminActions)) {
    socket.on(event, async (input) => {
      const reply = memberReply(socket);
      if (!await adminAuthorized(socket)) return reply(response, { ok: false, message: "Kein Admin." });
      const actor = socket.data.member;
      const body = { ...input };
      try {
        if (action.startsWith("user.")) {
          const username = body.username || body.target || body.oldName;
          if (!isValidUsernameFormat(username)) throw new Error("Ungültiger Benutzername.");
          const target = await User.findOne({ username }, "isBanned bannedUntil").lean();
          if (!target) throw new Error("Konto nicht gefunden.");
          body.id = String(target._id);
          if (event === "adminRenameUser") body.name = body.newName;
          if (event === "adminToggleBan") body.mode = accountBlocked(target) ? "off" : "permanent";
        }
        if (!sameMember(socket, actor)) return;
        const result = await adminCenter.execute(actor.userId, action, body);
        reply(response, { ok: true, message: result.label, ...result.data });
      } catch {
        reply(response, { ok: false, message: "Aktion abgelehnt." });
      }
    });
  }

  // ===== VOICE SIGNALING (WebRTC) =====
  socket.on("getVoiceRooms", async () => {
    const reply = memberReply(socket);
    try {
      const rooms = await VoiceRoom.find().sort({ isDefault: -1, createdAt: 1 }).lean();
      if (socket.data.member) reply("voiceConfig", voiceConfiguration());
      reply("voiceRoomsList", rooms);
    } catch (err) {
      console.error("getVoiceRooms Fehler:", err.name);
      reply("voiceRoomsList", []);
    }
  });

  socket.on("joinVoiceRoom", async (data) => {
    const reply = memberReply(socket);
    const { roomId } = data || {};
    const member = socket.data.member;
    const username = sessions.get(socket.id);
    const userId = socket.data.userId;
    if (typeof roomId !== "string" || !mongoose.isObjectIdOrHexString(roomId) || !username || !userId) return;
    const version = (socket.data.voiceJoinVersion || 0) + 1;
    const moderationVersion = voiceModerationVersion;
    socket.data.voiceJoinVersion = version;

    const bannedUntil = tempBans.get(username) || 0;
    if (bannedUntil > Date.now()) {
      const secs = Math.ceil((bannedUntil - Date.now()) / 1000);
      return reply(
        "voiceError",
        `Wegen Spam noch ${secs} Sekunden für Voice gesperrt.`,
      );
    }

    let room, allowed;
    try {
      allowed = await User.findOne({ _id: userId, ...validSessionFilter(member.hash) }, "voiceBlockedUntil soundboardDisabled").lean();
      if (!allowed)
        return reply(
          "voiceError",
          "Du wurdest gebannt und kannst Voice nicht nutzen.",
        );
      if (activeUntil(allowed.voiceBlockedUntil)) return reply("voiceError", "Voice ist für dich vorübergehend gesperrt.");
      room = await VoiceRoom.findById(roomId).lean();
    } catch (err) {
      console.error("Voice-Raum konnte nicht geprüft werden:", err.name);
      return reply("voiceError", "Der Voice-Raum ist gerade nicht verfügbar.");
    }
    if (!sameMember(socket, member) || socket.data.voiceJoinVersion !== version ||
        (tempBans.get(username) || 0) > Date.now()) return;
    if (!room) return reply("voiceError", "Der Voice-Raum wurde nicht gefunden.");
    if (room.locked || moderationVersion !== voiceModerationVersion) return reply("voiceError", "Raum ist gesperrt oder wurde geändert.");

    if (socket.data.voiceRoomId === roomId) {
      reply("voicePeers", []);
      soundboard.state(socket);
      return;
    }
    leaveVoiceRoom(socket);

    socket.data.voiceRoomId = roomId;
    socket.data.voiceUsername = username;
    socket.data.voiceSoundboard = { roomDisabled: room.soundboardDisabled, userDisabled: allowed.soundboardDisabled,
      voiceBlockedUntil: allowed.voiceBlockedUntil, version: socket.data.voiceJoinVersion };

    if (!voiceRoomsUsers.has(roomId)) {
      voiceRoomsUsers.set(roomId, new Set());
    }
    const set = voiceRoomsUsers.get(roomId);

    const existingPeers = Array.from(set);

    set.add(socket.id);
    socket.join(`voice-${roomId}`);
    syncActivityXp();

    reply("voicePeers", existingPeers);
    soundboard.state(socket);
    screenShare.state(socket);

    socket.to(`voice-${roomId}`).emit("userJoinedVoice", {
      socketId: socket.id,
      username,
    });
    broadcastVoicePresence(roomId);
  });

  socket.on("leaveVoiceRoom", () => leaveVoiceRoom(socket));

  socket.on("offer", (data) => {
    const { targetId, offer } = data || {};
    const description = voiceDescription(offer, "offer");
    if (description) sendVoiceSignal(socket, targetId, "offer", { offer: description });
  });

  socket.on("answer", (data) => {
    const { targetId, answer } = data || {};
    const description = voiceDescription(answer, "answer");
    if (description) sendVoiceSignal(socket, targetId, "answer", { answer: description });
  });

  socket.on("iceCandidate", (data) => {
    const { targetId, candidate } = data || {};
    const validated = voiceCandidate(candidate);
    if (validated) sendVoiceSignal(socket, targetId, "iceCandidate", { candidate: validated });
  });

  socket.on("voiceMuteState", (data) => {
    const { muted } = data || {};
    const roomId = socket.data.voiceRoomId;
    if (!roomId || typeof muted !== "boolean") return;
    socket.data.voiceMuted = muted;
    socket
      .to(`voice-${roomId}`)
      .emit("voiceMuteState", { socketId: socket.id, muted });
  });

  socket.on("disconnect", () => {
    const wasMember = sessions.has(socket.id);
    returnToGuest(socket, false);
    if (wasMember) broadcastUserList();
  });
});

app.use((err, _req, res, next) => {
  if (res.headersSent) return next(err);
  if ([400, 413, 415].includes(err.status)) {
    return res.status(err.status).json({ error: "Ungültige Anfrage." });
  }
  console.error("HTTP-Anfrage fehlgeschlagen:", err.name);
  res.status(500).json({ error: "Die Anfrage ist fehlgeschlagen." });
});

// ===== Serverstart =====

// Port: 1. Kommandozeilen-Argument (node server.js 3001), 2. ENV PORT, 3. Default 3000
const PORT = atlasPreview ? 3002 : Number(process.argv[2]) || Number(process.env.PORT) || 3000;
const HOST = atlasPreview ? "127.0.0.1" : process.env.HOST || (process.env.RENDER === "true" ? "0.0.0.0" : "127.0.0.1");
server.listen(PORT, HOST, () => console.log(`Server läuft auf Port ${PORT}`));
