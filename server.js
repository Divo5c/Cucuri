require("dotenv").config();

const express = require("express");
const http = require("http");
const crypto = require("crypto");
const bcrypt = require("bcrypt");
const socketIo = require("socket.io");
const mongoose = require("mongoose");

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
function clientIp(socket) {
  // Hinter Render steht ein Reverse-Proxy: handshake.address wäre sonst für
  // ALLE User dieselbe Proxy-IP (ein globales Limit!). Render setzt
  // x-forwarded-for mit der echten Client-IP (ganz links).
  try {
    const h = socket && socket.handshake;
    const xff = h && h.headers && h.headers["x-forwarded-for"];
    if (typeof xff === "string" && xff.length) {
      const first = xff.split(",")[0].trim().slice(0, 64);
      if (/^[0-9a-fA-F.:]+$/.test(first)) return first;
    }
    return (h && h.address) || "unknown";
  } catch {
    return "unknown";
  }
}
// Abgelaufene Einträge + Überlauf entsorgen (kein Memory Leak).
function sweepRateMaps() {
  const now = Date.now();
  for (const [k, v] of loginFails) {
    // Nur abgelaufene Cooldowns löschen — Zähler ohne Cooldown (until=0)
    // müssen erhalten bleiben, sonst erreicht niemand je das Limit.
    if (v.until !== 0 && v.until <= now) loginFails.delete(k);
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
  return !!e && e.until > Date.now();
}
function recordLoginFail(ip, username) {
  sweepRateMaps();
  const k = loginRateKey(ip, username);
  const e = loginFails.get(k) || { count: 0, until: 0 };
  e.count += 1;
  if (e.count >= MAX_LOGIN_FAILS) e.until = Date.now() + LOGIN_COOLDOWN_MS;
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
  if (e.created.length >= MAX_REGISTER_PER_HOUR) return false;
  e.attempts.push(Date.now());
  registerHits.set(ip, e);
  return true;
}
function registerCreated(ip) {
  const e = registerEntry(ip);
  e.created.push(Date.now());
  registerHits.set(ip, e);
}

// Welt für alle eingeloggten User offen (gebannte User können sich ohnehin
// nicht einloggen; worldJoin prüft den Bann zusätzlich noch einmal).
const PUBLIC_WORLD_ENABLED = true;
function isAdminUser(username) { return username === "Divo"; }
function isWorldAllowed(username) {
  // Test-Bypass strikt hinter Env abgesichert, Standard false.
  if (process.env.ALLOW_TEST_BYPASS === "true" && username && username.startsWith("Tmp")) return true;
  return PUBLIC_WORLD_ENABLED || isAdminUser(username);
}

const app = express();
const server = http.createServer(app);
// Production: keine Wildcard-Origin. Render-Domain via ENV CORS_ORIGIN konfigurierbar, lokal weiterhin "*" für Dev.
const corsOriginEnv = process.env.CORS_ORIGIN || process.env.CORS_ALLOWED_ORIGIN;
let corsOrigin;
if (corsOriginEnv) {
  const list = corsOriginEnv.split(",").map((s) => s.trim()).filter(Boolean);
  corsOrigin = list.length === 1 ? list[0] : list;
} else if (process.env.NODE_ENV === "production") {
  corsOrigin = true; // reflect request origin (same-origin), keine Wildcard
} else {
  corsOrigin = "*"; // Development: localhost
}
const io = socketIo(server, {
  cors: { origin: corsOrigin },
});

// Static
app.use(express.static("public"));
app.use(express.json());

// ===== MongoDB-Verbindung (Atlas + Mongoose) =====

const MONGO_URI = process.env.MONGO_URI;

if (!MONGO_URI) {
  console.error(
    "❌ KRITISCHER FEHLER: MONGO_URI wurde nicht gefunden! Prüfe deine .env.",
  );
} else {
  console.log("⏳ Verbinde mit MongoDB Atlas...");
  mongoose
    .connect(MONGO_URI)
    .then(async () => {
      console.log("✅ Erfolgreich mit MongoDB verbunden!");
      await initDefaultVoiceRooms();
      await refreshCityStatusCache();
    })
    .catch((err) => {
      console.error("❌ MongoDB Verbindungsfehler:", err.message);
    });
}

// ===== Schemas und Modelle =====

const userSchema = new mongoose.Schema({
  username: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  isBanned: { type: Boolean, default: false },
  jugendwortChoice: { type: String, default: null },
  authToken: { type: String, default: null }, // "Dieses Gerät merken"
  bio: { type: String, default: "" },
  color: { type: String, default: null },
  avatar: { type: String, default: null },
  coins: { type: Number, default: 100 },
  xp: { type: Number, default: 0 },
  hunger: { type: Number, default: 100 },
  hungerUpdatedAt: { type: Date, default: Date.now },
  bitten: { type: Boolean, default: false }, // Zombie-Biss: grün bis wieder gegessen
  inventory: { type: [{ _id: false, id: String, qty: Number }], default: [] },
  lastWorldPos: { type: { _id: false, x: Number, y: Number, room: String, zone: String, floor: Number }, default: undefined },
});
const User = mongoose.models.User || mongoose.model("User", userSchema);

const messageSchema = new mongoose.Schema({
  username: String,
  msg: String,
  timestamp: String,
  avatar: { type: String, default: null },
  color: { type: String, default: null },
});
const Message =
  mongoose.models.Message || mongoose.model("Message", messageSchema);

const voiceRoomSchema = new mongoose.Schema({
  name: { type: String, required: true },
  createdBy: String,
  createdAt: { type: Date, default: Date.now },
  isDefault: { type: Boolean, default: false },
});
const VoiceRoom =
  mongoose.models.VoiceRoom || mongoose.model("VoiceRoom", voiceRoomSchema);

// ===== City-State (persistente Social-World, MongoDB) =====
const cityStateSchema = new mongoose.Schema({
  projectId: { type: String, required: true, unique: true },
  total: { type: Number, default: 0 },
  status: { type: String, default: "open" }, // open | completed
  contributions: { type: [{ _id: false, user: String, amount: Number }], default: [] },
  updatedAt: { type: Date, default: Date.now },
});
const CityState =
  mongoose.models.CityState || mongoose.model("CityState", cityStateSchema);

// ===== Profil-Whitelists (Avatar + Farbe) =====
const ALLOWED_AVATARS = ["😀", "😎", "🤖", "👾", "🐱", "🦊", "🐼", "🚀", "⭐", "🎮", "🎧", "💜"];
const ALLOWED_COLORS = ["#79dce8", "#ffd166", "#ff8fa3", "#95d5b2", "#b8a9ff", "#ffa36b", "#7dd3fc", "#f472b6"];

// ===== Economy: Shops, Items, Jobs, City-Projekte (server-autoritativ) =====
const SHOPS = {
  market: {
    name: "Mini-Markt",
    items: [
      { id: "snack", name: "Snack", price: 20 },
      { id: "tool", name: "Werkzeug", price: 40 },
      { id: "flower", name: "Deko-Blume", price: 60 },
    ],
  },
  fridge: {
    name: "Kühlschrank",
    items: [
      { id: "water", name: "Wasser", price: 10 },
      { id: "coffee", name: "Kaffee", price: 15 },
    ],
  },
  cafe: {
    name: "Café",
    items: [
      { id: "cake", name: "Kuchen", price: 25 },
      { id: "cocoa", name: "Kakao", price: 20 },
    ],
  },
};
const ITEM_CATALOG = {};
for (const shop of Object.values(SHOPS)) {
  for (const item of shop.items) ITEM_CATALOG[item.id] = { name: item.name, price: item.price };
}

// ===== Ränge (Metall) + XP/Level (server-autoritativ) =====
// 150 XP = 1 Level. Rang hängt am Level: Bronze ab 1, Silber ab 5, Gold ab 10,
// Platin ab 15, Diamant ab 20. Höhere Ränge schalten bessere Jobs frei.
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
function progressionPayload(xp, username) {
  const level = levelFromXp(xp);
  if (username === "Divo") {
    return {
      xp: Math.max(0, xp || 0),
      level,
      rankId: DIVO_RANK.id,
      rankName: DIVO_RANK.name,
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

// ===== Welt-Zonen/Räume (Spiegel der Client-Karte, für worldMove-Validierung) =====
// Zone = Karten-Ebene (Stadt draußen + ein Innenraum pro Gebäude), Room = Voice-Gruppe.
const WORLD_ZONES = ["city", "cityhall", "post", "gaming", "chill", "shop", "cafe", "villa"];
const WORLD_ROOMS = ["city", "cityhall", "post", "gaming", "chill", "shop", "cafe", "villa_living", "villa_studio"];

// ===== Jobs: datengetrieben, mit Rang-Gates + XP. Ziele = Punktpositionen =====
// (Zone/Room/Koordinaten entsprechen der Client-Karte in public/script.js).
const JOB_SPOTS = {
  city_center:   { room: "city", zone: "city", x: 820, y: 610, label: "Brunnen" },
  city_hall:     { room: "city", zone: "city", x: 240, y: 465, label: "Rathaus-Treppe" },
  post_out:      { room: "city", zone: "city", x: 590, y: 465, label: "Post-Eingang" },
  market_out:    { room: "city", zone: "city", x: 220, y: 548, label: "Markt-Eingang" },
  park_north:    { room: "city", zone: "city", x: 1450, y: 640, label: "Parkbäume" },
  park_pond:     { room: "city", zone: "city", x: 1500, y: 730, label: "Parkteich" },
  park_south:    { room: "city", zone: "city", x: 1520, y: 900, label: "Parkwiese" },
  post_counter:  { room: "post", zone: "post", x: 900, y: 230, label: "Post-Theke" },
  market_counter:{ room: "shop", zone: "shop", x: 790, y: 640, label: "Markt-Theke" },
  gaming_tv:     { room: "gaming", zone: "gaming", x: 1300, y: 210, label: "Gaming-TVs" },
  gaming_arcade: { room: "gaming", zone: "gaming", x: 1220, y: 360, label: "Arcade-Ecke" },
  cafe_counter:  { room: "cafe", zone: "cafe", x: 1240, y: 655, label: "Café-Tresen" },
  cafe_table:    { room: "cafe", zone: "cafe", x: 1150, y: 810, label: "Café-Tisch" },
  studio_desk:   { room: "villa_studio", zone: "villa", x: 1060, y: 220, label: "Mischpult" },
  studio_speaker:{ room: "villa_studio", zone: "villa", x: 990, y: 410, label: "Studio-Boxen" },
};
const JOBS = [
  {
    id: "delivery", name: "Paketbote", minRank: 0,
    desc: "Trage Pakete durch die Stadt — zur Post-Theke, zum Markt oder zu Zielen draußen.",
    reward: 40, xp: 30, minSeconds: 10,
    spots: ["post_counter", "market_counter", "city_center", "city_hall", "post_out", "market_out"],
  },
  {
    id: "gardener", name: "Stadtgärtner", minRank: 1,
    desc: "Versorge den Park: Teich, Bäume und Wiese brauchen Pflege.",
    reward: 55, xp: 40, minSeconds: 12,
    spots: ["park_pond", "park_north", "park_south", "city_center"],
  },
  {
    id: "technician", name: "Techniker", minRank: 2,
    desc: "Repariere TVs in der Gaming-Halle und das Mischpult im Studio.",
    reward: 75, xp: 55, minSeconds: 14,
    spots: ["gaming_tv", "gaming_arcade", "studio_desk"],
  },
  {
    id: "barista", name: "Barista", minRank: 2, needsBuilding: "cafe",
    desc: "Serviere Kuchen und Kakao im Café (erst verfügbar, wenn die Stadt es gebaut hat).",
    reward: 80, xp: 60, minSeconds: 14,
    spots: ["cafe_counter", "cafe_table"],
  },
  {
    id: "dj", name: "DJ", minRank: 3,
    desc: "Lege im Villa-Studio auf — nur Profis kommen an die Boxen.",
    reward: 100, xp: 80, minSeconds: 16,
    spots: ["studio_desk", "studio_speaker"],
  },
];
// Bauprojekte: Café im Süden der Stadt, Spenden über das Rathaus.
const CITY_PROJECTS = [
  {
    id: "cafe",
    name: "Café",
    desc: "Gemütliches Café an der Hauptstraße — bei 500 Coins fertig gebaut.",
    cost: 500,
  },
];
// Laufende Jobs pro Username (kein Doppel-Job, keine Doppel-Auszahlung)
const activeJobs = new Map(); // username -> { jobId, spotId, reward, xp, startedAt, ...spot }

function isValidAmount(n) {
  return Number.isInteger(n) && n > 0 && n <= 1000000;
}
async function getBalance(username) {
  const u = await User.findOne({ username }, "coins").lean();
  return u ? u.coins || 0 : 0;
}
async function earnCoins(username, amount, reason) {
  if (!isValidAmount(amount)) throw new Error("Ungültiger Betrag.");
  const u = await User.findOneAndUpdate(
    { username },
    { $inc: { coins: amount } },
    { new: true, projection: { coins: 1 } },
  ).lean();
  if (!u) throw new Error("User nicht gefunden.");
  return u.coins || 0;
}
async function spendCoins(username, amount, reason) {
  if (!isValidAmount(amount)) return { ok: false, message: "Ungültiger Betrag." };
  const u = await User.findOneAndUpdate(
    { username, coins: { $gte: amount } },
    { $inc: { coins: -amount } },
    { new: true, projection: { coins: 1 } },
  ).lean();
  if (!u) return { ok: false, message: "Nicht genug Coins." };
  return { ok: true, balance: u.coins || 0 };
}
async function addInventory(username, itemId, qty) {
  const user = await User.findOne({ username });
  if (!user) throw new Error("User nicht gefunden.");
  if (!Array.isArray(user.inventory)) user.inventory = [];
  const line = user.inventory.find((l) => l.id === itemId);
  if (line) line.qty = (line.qty || 0) + qty;
  else user.inventory.push({ id: itemId, qty });
  await user.save();
}
async function economyPayload(username) {
  const u = await User.findOne({ username }, "coins inventory").lean();
  if (!u) return null;
  return {
    balance: u.coins || 0,
    inventory: (u.inventory || []).map((l) => ({
      id: l.id,
      name: (ITEM_CATALOG[l.id] || {}).name || l.id,
      qty: l.qty || 0,
    })),
  };
}
async function emitEconomy(socket, username) {
  try {
    const data = await economyPayload(username);
    if (data) socket.emit("economyData", data);
  } catch (err) {
    console.error("economyData Fehler:", err.message);
  }
}

// ===== XP / Level / Rang: vergeben, live an alle Sockets + Welt-Nametags =====
async function awardXp(username, amount) {
  if (!Number.isFinite(amount) || amount === 0) return null;
  const prevDoc = await User.findOne({ username }, "xp").lean();
  const prevLevel = levelFromXp(prevDoc?.xp || 0);
  const u = await User.findOneAndUpdate(
    { username },
    { $inc: { xp: amount } },
    { new: true, projection: "xp" },
  ).lean();
  if (!u) return null;
  return pushProgression(username, u.xp || 0, prevLevel);
}
async function setXp(username, amount) {
  const value = Math.max(0, Math.min(1000000, Math.floor(amount)));
  const prevDoc = await User.findOne({ username }, "xp").lean();
  const prevLevel = levelFromXp(prevDoc?.xp || 0);
  const u = await User.findOneAndUpdate(
    { username },
    { $set: { xp: value } },
    { new: true, projection: "xp" },
  ).lean();
  if (!u) return null;
  return pushProgression(username, u.xp || 0, prevLevel);
}
function pushProgression(username, xp, prevLevel) {
  const data = progressionPayload(xp, username);
  const leveledUp = data.level > prevLevel;
  for (const [sid, uname] of sessions) {
    if (uname !== username) continue;
    const s = io.sockets.sockets.get(sid);
    if (!s) continue;
    s.data.prog = data;
    s.emit("xpUpdate", { ...data, leveledUp });
  }
  // Welt-Nametags aktuell halten (Rang sichtbar für alle)
  let changed = false;
  for (const rec of worldUsers.values()) {
    if (rec.username !== username) continue;
    rec.level = data.level;
    rec.rankName = data.rankName;
    rec.rankColor = data.rankColor;
    changed = true;
  }
  if (changed) broadcastWorld();
  return { ...data, leveledUp };
}
function cityLevel(completedCount) {
  return 1 + completedCount;
}
async function cityPayload(username) {
  const states = await CityState.find({}).lean();
  const byId = {};
  for (const s of states) byId[s.projectId] = s;
  const projects = CITY_PROJECTS.map((p) => {
    const st = byId[p.id] || { total: 0, status: "open", contributions: [] };
    const mine = (st.contributions || []).filter((c) => c.user === username).reduce((s, c) => s + (c.amount || 0), 0);
    return { id: p.id, name: p.name, desc: p.desc, cost: p.cost, total: st.total || 0, status: st.status || "open", mine };
  });
  const completed = projects.filter((p) => p.status === "completed").map((p) => p.id);
  const next = projects.find((p) => p.status !== "completed");
  return {
    level: cityLevel(completed.length),
    goal: next ? `${next.name} bauen (${next.total} / ${next.cost} 🪙)` : "Mehr Projekte bald",
    projects,
    buildings: completed,
  };
}
async function broadcastCity() {
  try {
    const sockets = await io.fetchSockets();
    for (const s of sockets) {
      const name = sessions.get(s.id);
      if (!name) continue;
      try {
        s.emit("cityData", await cityPayload(name));
      } catch (err) {
        console.error("cityData Broadcast Fehler:", err.message);
      }
    }
  } catch (err) {
    console.error("broadcastCity Fehler:", err.message);
  }
}
function saveWorldPos(socket) {
  try {
    const username = sessions.get(socket.id);
    const rec = worldUsers.get(socket.id);
    if (!username || !rec) return;
    const pos = { x: Math.round(rec.x), y: Math.round(rec.y), room: rec.room, zone: rec.zone || "city", floor: rec.floor || 0 };
    User.updateOne({ username }, { $set: { lastWorldPos: pos } }).catch((err) =>
      console.error("lastWorldPos Fehler:", err.message),
    );
  } catch (err) {
    console.error("saveWorldPos Fehler:", err.message);
  }
}

// ===== In-Memory Sessions / Voice-Tracking =====

const sessions = new Map(); // socket.id -> username
const voiceRoomsUsers = new Map(); // roomId -> Set(socket.id)
const WORLD_W = 1600, WORLD_H = 1000;
const worldUsers = new Map(); // socket.id -> {username,x,y,room,zone,floor,seat,avatar,color,banned,tempBanned,level,rankName,rankColor}
let lastWorldBroadcast = 0;

function broadcastWorld() {
  try {
    io.emit("worldPresence", {
      users: Array.from(worldUsers.entries()).map(([socketId, u]) => ({ socketId, ...u })),
    });
  } catch (err) {
    console.error("Fehler bei worldPresence:", err.message);
  }
}

function broadcastWorldThrottled() {
  const now = Date.now();
  if (now - lastWorldBroadcast < 150) return;
  lastWorldBroadcast = now;
  broadcastWorld();
}

function leaveWorld(socket) {
  saveWorldPos(socket);
  if (worldUsers.delete(socket.id)) broadcastWorld();
}

// ===== Hunger (server-autoritativ, lazy Decay) =====
// 100 → 0 in ~45 Minuten. Bei 0 läuft man deutlich langsamer. Essen (Inventar)
// füllt den Balken; nach einem Zombie-Biss ist er auf 0 und man bleibt grün,
// bis man sich wieder auf über 50 aufgefüllt hat.
const HUNGER_RATE_PER_SEC = 100 / (45 * 60);
const EDIBLE = { snack: 30, water: 15, coffee: 20, cake: 40, cocoa: 25 };
const hungerCache = new Map(); // username -> { v, at } (RAM, Persistenz bei wichtigen Momenten)
function decayedHunger(doc) {
  if (!doc) return 100;
  const base = typeof doc.hunger === "number" ? doc.hunger : 100;
  const at = doc.hungerUpdatedAt ? new Date(doc.hungerUpdatedAt).getTime() : Date.now();
  return Math.max(0, Math.min(100, base - ((Date.now() - at) / 1000) * HUNGER_RATE_PER_SEC));
}
function persistHunger(username, value) {
  hungerCache.set(username, { v: value, at: Date.now() });
  User.updateOne({ username }, { $set: { hunger: value, hungerUpdatedAt: new Date() } })
    .catch((err) => console.error("persistHunger Fehler:", err.message));
}
function emitHunger(username) {
  const c = hungerCache.get(username);
  if (!c) return;
  for (const [sid, uname] of sessions) {
    if (uname !== username) continue;
    const s = io.sockets.sockets.get(sid);
    if (s) s.emit("hungerUpdate", { hunger: Math.round(c.v) });
  }
}
// Regelmäßiger Hunger-Tick:online User langsam abfallen lassen (20s Takt,
// DB-Persistenz alle ~2.5 min — Restart verliert also maximal wenig).
setInterval(() => {
  const touched = new Map();
  for (const [sid, uname] of sessions) {
    const c = hungerCache.get(uname) || { v: 100, at: Date.now() };
    const v = Math.max(0, c.v - (Date.now() - c.at) / 1000 * HUNGER_RATE_PER_SEC);
    hungerCache.set(uname, { v, at: Date.now() });
    touched.set(uname, v);
  }
  for (const [uname, v] of touched) {
    emitHunger(uname);
    if (Math.random() < 0.125) {
      User.updateOne({ username: uname }, { $set: { hunger: v, hungerUpdatedAt: new Date() } })
        .catch((err) => console.error("hungerTick Fehler:", err.message));
    }
  }
}, 20000);

// ===== Boden-Items: droppen + aufheben =====
const groundDrops = new Map(); // dropId -> { id, itemId, qty, x, y, zone, room, by, at }
const DROP_LIFETIME_MS = 5 * 60000;
function groundPayload() {
  return Array.from(groundDrops.values()).map((d) => ({
    id: d.id, itemId: d.itemId, qty: d.qty, x: d.x, y: d.y, zone: d.zone, room: d.room,
  }));
}
function broadcastGround() {
  io.emit("groundUpdate", { drops: groundPayload() });
}
async function removeInventory(username, itemId, qty) {
  const user = await User.findOne({ username });
  if (!user) throw new Error("User nicht gefunden.");
  const line = (user.inventory || []).find((l) => l.id === itemId);
  if (!line || (line.qty || 0) < qty) throw new Error("Nicht genug im Inventar.");
  line.qty -= qty;
  if (line.qty <= 0) user.inventory = user.inventory.filter((l) => l.id !== itemId);
  await user.save();
}
setInterval(() => {
  const now = Date.now();
  let changed = false;
  for (const [id, d] of groundDrops) {
    if (now - d.at > DROP_LIFETIME_MS) { groundDrops.delete(id); changed = true; }
  }
  if (changed) broadcastGround();
}, 30000);

// ===== Stromausfall + Zombie: seltene Zufalls-Events (server-autoritativ) =====
// Algorithmus: alle 30s ein Würfelwurf, NUR wenn Leute in der Welt sind —
// Blackout p ≈ 3%/Tick, Zombie p ≈ 2.2%/Tick, plus 10 min Abklingzeit nach
// jedem Event und 6 min Auto-Ende (falls niemand repariert). Erwartung: ca.
// alle 15-30 aktiven Minuten ein Event, nie beides direkt nacheinander.
// Für Tests per ENV überschreibbar: BLACKOUT_CHANCE / ZOMBIE_CHANCE (0..1).
const WORLD_EVENT_TICK_MS = 30000;
const BLACKOUT_CHANCE = Math.min(1, Math.max(0, Number(process.env.BLACKOUT_CHANCE ?? 0.03)));
const ZOMBIE_CHANCE = Math.min(1, Math.max(0, Number(process.env.ZOMBIE_CHANCE ?? 0.022)));
const BLACKOUT_AUTO_END_MS = 6 * 60000;
const BLACKOUT_COOLDOWN_MS = 10 * 60000;
const ZOMBIE_COOLDOWN_MS = 10 * 60000;
const ZOMBIE_LIFETIME_MS = 90000;
const ZOMBIE_SPEED = 115; // Spieler sind mit 175 unterwegs — man kann entkommen
const POWER_BOX = { x: 1500, y: 952 };
let blackout = { active: false, startedAt: 0 };
let lastBlackoutEnd = 0;
let zombie = null; // { x, y, tx, ty, spawnedAt, biteAt }
let lastZombieEnd = 0;

function systemChat(msg, color) {
  io.emit("chatMessage", {
    username: "System",
    msg,
    timestamp: new Date().toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" }),
    color: color || "#8ef58e",
    avatar: "⚡",
  });
}

function startBlackout() {
  blackout = { active: true, startedAt: Date.now() };
  io.emit("blackoutUpdate", { active: true });
  systemChat("⚡ STROMAUSFALL! Die Stadt ist dunkel — jemand muss den Stromkasten im Park reparieren!", "#ffd166");
}

function endBlackout(fixedBy) {
  blackout = { active: false, startedAt: 0 };
  lastBlackoutEnd = Date.now();
  io.emit("blackoutUpdate", { active: false, fixedBy: fixedBy || null });
}

function spawnZombie() {
  const edges = [[40, 40], [1560, 40], [40, 960], [1560, 960], [820, 40], [820, 960]];
  let best = edges[0], bestD = -1;
  for (const e of edges) {
    let d = Infinity;
    for (const u of worldUsers.values()) {
      if (u.zone !== "city") continue;
      d = Math.min(d, Math.hypot(u.x - e[0], u.y - e[1]));
    }
    if (d > bestD) { bestD = d; best = e; }
  }
  zombie = { x: best[0], y: best[1], tx: best[0], ty: best[1], spawnedAt: Date.now(), biteAt: 0 };
  io.emit("zombieUpdate", { zombie: { x: zombie.x, y: zombie.y } });
  systemChat("🧟 Ein Zombie ist in der Stadt! Draußen seid ihr nicht sicher — ab in die Häuser!", "#8ef58e");
}

async function bitePlayer(username, rec) {
  zombie.biteAt = Date.now();
  try {
    await User.updateOne({ username }, { $set: { bitten: true, hunger: 0, hungerUpdatedAt: new Date() } });
  } catch (err) {
    console.error("bitePlayer Fehler:", err.message);
  }
  hungerCache.set(username, { v: 0, at: Date.now() });
  rec.zombie = true;
  for (const [sid, uname] of sessions) {
    if (uname !== username) continue;
    const s = io.sockets.sockets.get(sid);
    if (s) s.emit("zombieBitten", { message: "🧟 Der Zombie hat dich gebissen! Dein Hunger ist auf 0 — iss etwas, um dich zu erholen." });
  }
  systemChat(`🧟 ${username} wurde vom Zombie gebissen! (grün + leerer Hunger, bis etwas gegessen wird)`);
  zombie = null; // Nach dem Biss verschwindet der Zombie wieder
  lastZombieEnd = Date.now();
  io.emit("zombieUpdate", { zombie: null });
  broadcastWorld();
}

setInterval(() => {
  const now = Date.now();
  if (blackout.active && now - blackout.startedAt > BLACKOUT_AUTO_END_MS) endBlackout(null);
  if (zombie && now - zombie.spawnedAt > ZOMBIE_LIFETIME_MS) {
    zombie = null;
    lastZombieEnd = now;
    io.emit("zombieUpdate", { zombie: null });
    systemChat("🧟 Der Zombie ist wieder verschwunden …");
  }
  if (worldUsers.size === 0) return;
  if (!blackout.active && now - lastBlackoutEnd > BLACKOUT_COOLDOWN_MS && Math.random() < BLACKOUT_CHANCE) startBlackout();
  if (!zombie && now - lastZombieEnd > ZOMBIE_COOLDOWN_MS && Math.random() < ZOMBIE_CHANCE) spawnZombie();
}, WORLD_EVENT_TICK_MS);

// Zombie-Tick (200 ms): jagt den nächsten Spieler DRAUSSEN — Häuser sind sicher.
setInterval(() => {
  if (!zombie) return;
  let target = null, bd = Infinity;
  for (const u of worldUsers.values()) {
    if (u.zone !== "city" || u.banned || u.tempBanned) continue;
    const d = Math.hypot(u.x - zombie.x, u.y - zombie.y);
    if (d < bd) { bd = d; target = u; }
  }
  if (target) {
    const dx = target.x - zombie.x, dy = target.y - zombie.y;
    const dist = Math.max(1, Math.hypot(dx, dy));
    const step = Math.min(ZOMBIE_SPEED * 0.2, dist);
    zombie.tx = zombie.x;
    zombie.ty = zombie.y;
    zombie.x += (dx / dist) * step;
    zombie.y += (dy / dist) * step;
    zombie.x = Math.max(20, Math.min(WORLD_W - 20, zombie.x));
    zombie.y = Math.max(20, Math.min(WORLD_H - 20, zombie.y));
    if (dist < 26 && Date.now() - (zombie.biteAt || 0) > 5000) {
      bitePlayer(target.username, target).catch((err) => console.error("bitePlayer:", err.message));
    }
  }
  io.emit("zombieUpdate", { zombie: { x: Math.round(zombie.x), y: Math.round(zombie.y) } });
}, 200);

// ===== Anti-Spam: 8x gleiche Nachricht -> 2 Min. Chat- + Voice-Sperre =====
const tempBans = new Map(); // username -> Ablauf (ms)
const recentMsgs = new Map(); // username -> [{ text, ts }]
const SPAM_WINDOW_MS = 120000;
const SPAM_COUNT = 8;
const SPAM_BAN_MS = 2 * 60 * 1000;

function isSpam(username, text) {
  const now = Date.now();
  const norm = String(text || "")
    .trim()
    .toLowerCase();
  let arr = recentMsgs.get(username) || [];
  arr = arr.filter((e) => now - e.ts < SPAM_WINDOW_MS);
  arr.push({ text: norm, ts: now });
  recentMsgs.set(username, arr);
  return arr.filter((e) => e.text === norm).length >= SPAM_COUNT;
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
  const prog = progressionPayload(u.xp || 0, username);
  return {
    username,
    color: u.color || null,
    avatar: u.avatar || null,
    isAdmin: username === "Divo",
    banned: u.isBanned === true,
    tempBanned: (tempBans.get(username) || 0) > Date.now(),
    zombie: u.bitten === true,
    xp: prog.xp,
    level: prog.level,
    rankId: prog.rankId,
    rankName: prog.rankName,
    rankColor: prog.rankColor,
  };
}

async function broadcastUserList() {
  try {
    const allUsers = await User.find({}, "username color avatar isBanned xp").lean();

    const onlineSet = new Set(sessions.values());
    const onlineArray = Array.from(onlineSet).map((u) =>
      publicUser(
        allUsers.find((x) => x.username === u),
        u,
      ),
    );
    const offlineArray = allUsers
      .filter((u) => !onlineSet.has(u.username))
      .map((u) => publicUser(u, u.username));

    io.emit("updateUserList", { online: onlineArray, offline: offlineArray });
  } catch (err) {
    console.error("Fehler beim Laden der User-Liste:", err.message);
  }
}

async function initDefaultVoiceRooms() {
  await VoiceRoom.updateOne(
    { isDefault: true },
    { $setOnInsert: { name: "Lobby", createdBy: "system", isDefault: true } },
    { upsert: true },
  );
  for (const p of CITY_PROJECTS) {
    await CityState.updateOne(
      { projectId: p.id },
      { $setOnInsert: { total: 0, status: "open", contributions: [] } },
      { upsert: true },
    );
  }
}

// City-Status im RAM (für NPC-Tick): projectId -> "open"|"completed".
// Der 400-ms-Tick liest NUR diesen Cache (0 DB-Reads). Befüllt beim Start
// und bei jedem Status-Wechsel (cityContribute). Single-Thread: synchrone
// Map-Updates direkt nach awaited DB-Writes sind race-frei gegenüber dem Tick.
const cityStatusCache = new Map();
async function refreshCityStatusCache() {
  try {
    const states = await CityState.find({}, "projectId status").lean();
    states.forEach((s) => cityStatusCache.set(s.projectId, s.status || "open"));
  } catch (err) {
    console.error("City-Cache Fehler:", err.message);
    // Cache bleibt wie er ist; Tick nutzt Fallback (Café-NPC versteckt).
  }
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
    console.error("Fehler beim Laden der Voice-Profile:", err.message);
  }
  return memberIds.map((socketId, i) => {
    const username = names[i];
    const p = profiles.find((x) => x.username === username);
    const prog = progressionPayload(p?.xp || 0, username);
    return {
      socketId,
      username,
      color: p?.color || null,
      avatar: p?.avatar || null,
      isAdmin: username === "Divo",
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
    io.emit("voicePresence", { roomId, members: await voiceMembers(roomId) });
  } catch (err) {
    console.error("Fehler bei voicePresence:", err.message);
  }
}

function leaveVoiceRoom(socket) {
  const roomId = socket.data.voiceRoomId;
  // WICHTIG: World-Präsenz ist NICHT mehr an Voice gekoppelt — man kann mit
  // Öffentlich-Voice in der Welt sein oder ohne Voice herumlaufen.
  if (!roomId || !voiceRoomsUsers.has(roomId)) return;

  const members = voiceRoomsUsers.get(roomId);
  members.delete(socket.id);
  socket.leave(`voice-${roomId}`);
  socket.to(`voice-${roomId}`).emit("userLeftVoice", { socketId: socket.id });

  if (members.size === 0) voiceRoomsUsers.delete(roomId);
  delete socket.data.voiceRoomId;
  delete socket.data.voiceUsername;
  broadcastVoicePresence(roomId);
}

// ===== Jugendwort Voting API =====

const JUGENDWORT_WORDS = require("./public/Jugendwort/jw-data.json");

// Jugendwort-Identität kommt AUSSCHLIESSLICH aus dem Session-Token
// (Header "x-auth-token" oder Body.authToken, gleiche Tokens wie loginWithToken).
// Der ?user=-Parameter wird ignoriert und darf NIEMALS als Identität dienen.
async function jugendwortIdentity(req) {
  const token = req.headers["x-auth-token"] || (req.body && req.body.authToken);
  if (typeof token !== "string" || !token) return null;
  const u = await User.findOne({ authToken: token }, "username").lean();
  return u ? u.username : null;
}

app.get("/api/jugendwort/votes", async (req, res) => {
  try {
    const currentUsername = await jugendwortIdentity(req);
    const users = await User.find(
      { jugendwortChoice: { $ne: null } },
      "jugendwortChoice username",
    );
    const counts = {};
    users.forEach((u) => {
      counts[u.jugendwortChoice] = (counts[u.jugendwortChoice] || 0) + 1;
    });

    let currentChoice = null;
    if (currentUsername) {
      const me = await User.findOne(
        { username: currentUsername },
        "jugendwortChoice",
      );
      if (me) currentChoice = me.jugendwortChoice;
    }

    const result = JUGENDWORT_WORDS.map((w) => ({
      ...w,
      votes: counts[w.id] || 0,
    }));

    res.json({ words: result, currentChoice });
  } catch (err) {
    console.error("Fehler bei /api/jugendwort/votes:", err.message);
    res.status(500).json({ error: "Serverfehler beim Laden der Votes." });
  }
});

app.post("/api/jugendwort/vote", async (req, res) => {
  try {
    const currentUsername = await jugendwortIdentity(req);
    if (!currentUsername)
      return res.status(401).json({ error: "Nicht eingeloggt." });

    const { wordId } = req.body;
    if (!wordId) return res.status(400).json({ error: "wordId fehlt." });

    const exists = JUGENDWORT_WORDS.some((w) => w.id === wordId);
    if (!exists)
      return res.status(400).json({ error: "Unbekanntes Jugendwort." });

    const user = await User.findOne({ username: currentUsername });
    if (!user) return res.status(404).json({ error: "User nicht gefunden." });

    user.jugendwortChoice = wordId;
    await user.save();

    res.json({ success: true, choice: wordId });
  } catch (err) {
    console.error("Fehler bei POST /api/jugendwort/vote:", err.message);
    res.status(500).json({ error: "Serverfehler beim Voting." });
  }
});

app.delete("/api/jugendwort/vote", async (req, res) => {
  try {
    const currentUsername = await jugendwortIdentity(req);
    if (!currentUsername)
      return res.status(401).json({ error: "Nicht eingeloggt." });

    const user = await User.findOne({ username: currentUsername });
    if (!user) return res.status(404).json({ error: "User nicht gefunden." });

    user.jugendwortChoice = undefined;
    await user.save();

    res.json({ success: true });
  } catch (err) {
    console.error("Fehler bei DELETE /api/jugendwort/vote:", err.message);
    res.status(500).json({ error: "Serverfehler beim Entfernen." });
  }
});

app.get("/api/jugendwort/admin", async (req, res) => {
  try {
    if ((await jugendwortIdentity(req)) !== "Divo") {
      return res.status(403).json({ error: "Kein Admin." });
    }

    const users = await User.find({}, "username jugendwortChoice");
    const counts = {};
    users.forEach((u) => {
      if (!u.jugendwortChoice) return;
      counts[u.jugendwortChoice] = (counts[u.jugendwortChoice] || 0) + 1;
    });

    const wordStats = JUGENDWORT_WORDS.map((w) => ({
      id: w.id,
      term: w.term,
      votes: counts[w.id] || 0,
    }));

    res.json({ users, wordStats });
  } catch (err) {
    console.error("Fehler bei /api/jugendwort/admin:", err.message);
    res.status(500).json({ error: "Serverfehler bei Admin-Daten." });
  }
});

// ===== Socket.IO Chat + Admin + Voice =====

io.on("connection", (socket) => {
  // ===== REGISTER =====
  socket.on("register", async (data) => {
    if (mongoose.connection.readyState !== 1) {
      return socket.emit(
        "registerError",
        "Verbindung zur Datenbank wird aufgebaut... Bitte kurz warten.",
      );
    }

    const { username, password } = data;
    if (!username || !password)
      return socket.emit("registerError", "Bitte alles ausfüllen.");
    // Format-Regeln sind öffentlich → spezifische Meldung ist ok.
    if (!isValidUsernameFormat(username))
      return socket.emit(
        "registerError",
        "Username: 3–20 Zeichen (Buchstaben, Zahlen, _, -, äöüß).",
      );
    // Reserviert-Prüfung VOR dem Rate-Limit (billig, kein DB-Zugriff).
    // Gleiche neutrale Antwort wie bei vergebenen Namen → kein Orakel.
    if (isReservedUsername(username))
      return socket.emit(
        "registerError",
        "Dieser Username ist leider nicht verfügbar.",
      );
    // Rate-Limit gegen Bot-Registrierungen (pro IP, pro Stunde).
    // Fehlversuche zählen nicht als erstellte Accounts (siehe registerCreated).
    if (!registerAllowed(clientIp(socket)))
      return socket.emit(
        "registerError",
        "Zu viele Registrierungen. Bitte später erneut versuchen.",
      );

    try {
      // Vergebene Namen: dieselbe neutrale Antwort wie reservierte,
      // damit keine Username-Existenz verraten wird.
      if (await User.findOne({ username }))
        return socket.emit(
          "registerError",
          "Dieser Username ist leider nicht verfügbar.",
        );

      const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
      const newUser = new User({ username, password: passwordHash });
      await newUser.save();
      registerCreated(clientIp(socket));

      socket.emit("registerSuccess");
      broadcastUserList();
    } catch (err) {
      // Race: zwei gleichzeitige Registrierungen → Unique-Index schlägt zu.
      // Gleiche neutrale Antwort, keine DB-Details, kein Stacktrace.
      if (err && err.code === 11000)
        return socket.emit(
          "registerError",
          "Dieser Username ist leider nicht verfügbar.",
        );
      console.error("Register Fehler:", err.message);
      socket.emit("registerError", "Registrierung fehlgeschlagen.");
    }
  });

  // Gemeinsamer Login-Abschluss (Passwort- und Token-Login).
  // loginSuccess geht SOFORT raus; alles danach darf einen bereits
  // erfolgreichen Login niemals in einen loginError verwandeln
  // (sonst würde ein später DB-Schluckauf den User fälschlich ausloggen).
  async function completeLogin(username, token) {
    sessions.set(socket.id, username);

    socket.emit("loginSuccess", { username, token });
    emitEconomy(socket, username);

    try {
      // Fortschritt (XP/Level/Rang) direkt beim Login mitschicken
      const progDoc = await User.findOne({ username }, "xp hunger").lean();
      const prog = progressionPayload(progDoc?.xp || 0, username);
      socket.data.prog = prog;
      socket.emit("xpUpdate", prog);
    } catch (err) {
      console.error("xpUpdate (Login) Fehler:", err.message);
    }

    try {
      const chatHistory = await Message.find().sort({ _id: -1 }).limit(100);
      const histNames = [...new Set(chatHistory.map((m) => m.username))];
      let bannedSet = new Set();
      try {
        const bannedDocs = await User.find(
          { username: { $in: histNames }, isBanned: true },
          "username",
        ).lean();
        bannedDocs.forEach((u) => bannedSet.add(u.username));
      } catch (err) {
        console.error("Fehler beim Bann-Check (Verlauf):", err.message);
      }
      socket.emit(
        "loadHistory",
        chatHistory.reverse().map((m) => ({
          ...m.toObject(),
          isAdmin: m.username === "Divo",
          senderBanned:
            bannedSet.has(m.username) ||
            (tempBans.get(m.username) || 0) > Date.now(),
        })),
      );

      socket.broadcast.emit("userJoined", username);
      broadcastUserList();
    } catch (err) {
      console.error("Login-Folgefehler (Login bleibt gültig):", err.message);
    }
  }

  // ===== LOGIN =====
  socket.on("login", async (data) => {
    if (mongoose.connection.readyState !== 1) {
      return socket.emit(
        "loginError",
        "Verbindung zur Datenbank wird aufgebaut... Bitte kurz warten.",
      );
    }

    const { username, password } = data;
    if (typeof password !== "string" || !password)
      return socket.emit(
        "loginError",
        "Falsche Daten oder Account existiert nicht!",
      );
    // Rate-Limit VOR bcrypt.compare (CPU-Schutz): 10 Fehlversuche pro
    // IP+Username → 15 Min Cooldown. Erfolgreicher Login setzt zurück.
    const loginIp = clientIp(socket);
    if (isLoginBlocked(loginIp, username))
      return socket.emit(
        "loginError",
        "Zu viele Versuche. Bitte in 15 Minuten erneut versuchen.",
      );
    try {
      // Nur benötigte Felder laden (kleineres Payload als Voll-Dokument).
      const user = await User.findOne({ username }, "password isBanned");
      if (!user) {
        recordLoginFail(loginIp, username);
        return socket.emit(
          "loginError",
          "Falsche Daten oder Account existiert nicht!",
        );
      }
      let passwordOk = false;
      if (isBcryptHash(user.password)) {
        passwordOk = await bcrypt.compare(password, user.password);
      } else {
        // Lazy-Migration: alter Klartext-Account. Nur bei korrektem
        // Passwort auf bcrypt-Hash upgraden, sonst nichts ändern.
        if (password === user.password) {
          passwordOk = true;
          await User.updateOne(
            { username },
            { $set: { password: await bcrypt.hash(password, BCRYPT_ROUNDS) } },
          );
        }
      }
      if (!passwordOk) {
        recordLoginFail(loginIp, username);
        return socket.emit(
          "loginError",
          "Falsche Daten oder Account existiert nicht!",
        );
      }
      resetLoginFails(loginIp, username);
      if (user.isBanned)
        return socket.emit("loginError", "Du wurdest gebannt.");

      const authToken = crypto.randomBytes(32).toString("hex");
      await User.updateOne({ username }, { $set: { authToken } });

      await completeLogin(username, authToken);
    } catch (err) {
      console.error("Login Fehler:", err.message);
      socket.emit("loginError", "Datenbank-Fehler beim Login.");
    }
  });

  // ===== TOKEN-LOGIN ("Dieses Gerät merken") =====
  socket.on("loginWithToken", async (data) => {
    if (mongoose.connection.readyState !== 1) {
      return socket.emit(
        "loginError",
        "Verbindung zur Datenbank wird aufgebaut... Bitte kurz warten.",
      );
    }

    const { username, token } = data || {};
    if (!username || !token)
      return socket.emit(
        "loginError",
        "Sitzung abgelaufen. Bitte erneut einloggen.",
      );

    try {
      const user = await User.findOne({ username, authToken: token });
      if (!user)
        return socket.emit(
          "loginError",
          "Sitzung abgelaufen. Bitte erneut einloggen.",
        );
      if (user.isBanned)
        return socket.emit("loginError", "Du wurdest gebannt.");

      await completeLogin(username, token);
    } catch (err) {
      console.error("Token-Login Fehler:", err.message);
      socket.emit("loginError", "Datenbank-Fehler beim Login.");
    }
  });

  // ===== LOGOUT =====
  socket.on("logout", async () => {
    const username = sessions.get(socket.id);

    try {
      if (username) await User.updateOne({ username }, { $set: { authToken: null } });
    } catch (err) {
      console.error("Logout Fehler:", err.message);
    }

    leaveVoiceRoom(socket);
    leaveWorld(socket);

    if (username) {
      sessions.delete(socket.id);
      socket.broadcast.emit("userLeft", username);
      broadcastUserList();
    }
  });

  // ===== PROFILE =====
  socket.on("getProfile", async ({ username }) => {
    try {
      const user = await User.findOne({ username }, "username bio color avatar isBanned xp");
      if (!user)
        return socket.emit("profileData", { ok: false, message: "Profil nicht gefunden." });
      const me = sessions.get(socket.id);
      const prog = progressionPayload(user.xp || 0, user.username);
      socket.emit("profileData", {
        ok: true,
        username: user.username,
        bio: user.bio || "",
        color: user.color || null,
        avatar: user.avatar || null,
        isOwn: me === user.username,
        isAdmin: user.username === "Divo",
        banned: user.isBanned === true,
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
      console.error("getProfile Fehler:", err.message);
      socket.emit("profileData", { ok: false, message: "Fehler beim Laden." });
    }
  });

  socket.on("saveProfile", async (data) => {
    const me = sessions.get(socket.id);
    if (!me)
      return socket.emit("profileSaved", { ok: false, message: "Nicht eingeloggt." });

    let { bio, color, avatar } = data || {};
    bio = typeof bio === "string" ? bio.trim().slice(0, 160) : "";
    if (color && !ALLOWED_COLORS.includes(color))
      return socket.emit("profileSaved", { ok: false, message: "Ungültige Farbe." });
    if (avatar && !ALLOWED_AVATARS.includes(avatar))
      return socket.emit("profileSaved", { ok: false, message: "Ungültiger Avatar." });

    try {
      await User.updateOne(
        { username: me },
        { $set: { bio, color: color || null, avatar: avatar || null } },
      );
      socket.emit("profileSaved", { ok: true });
    } catch (err) {
      console.error("saveProfile Fehler:", err.message);
      socket.emit("profileSaved", { ok: false, message: "Fehler beim Speichern." });
    }
  });

  // ===== ECONOMY (server-autoritativ: Beträge kommen nur aus Server-Registries) =====
  socket.on("getEconomy", async () => {
    const username = sessions.get(socket.id);
    if (!username) return;
    await emitEconomy(socket, username);
  });

  socket.on("shopOpen", async ({ shopId }) => {
    const username = sessions.get(socket.id);
    if (!username) return;
    const shop = SHOPS[shopId];
    if (!shop) return socket.emit("shopResult", { ok: false, message: "Unbekannter Shop." });
    socket.emit("shopData", {
      shopId,
      name: shop.name,
      items: shop.items,
      balance: await getBalance(username).catch(() => 0),
    });
  });

  socket.on("shopBuy", async ({ shopId, itemId }) => {
    const username = sessions.get(socket.id);
    if (!username) return socket.emit("shopResult", { ok: false, message: "Nicht eingeloggt." });
    try {
      const shop = SHOPS[shopId];
      const item = shop && shop.items.find((i) => i.id === itemId);
      if (!item) return socket.emit("shopResult", { ok: false, message: "Unbekanntes Item." });
      const spent = await spendCoins(username, item.price, `shop:${shopId}:${itemId}`);
      if (!spent.ok) return socket.emit("shopResult", { ok: false, message: spent.message });
      await addInventory(username, item.id, 1);
      socket.emit("shopResult", { ok: true, message: `${item.name} gekauft (-${item.price} 🪙).` });
      await emitEconomy(socket, username);
    } catch (err) {
      console.error("shopBuy Fehler:", err.message);
      socket.emit("shopResult", { ok: false, message: "Fehler beim Kauf." });
    }
  });

  // ===== JOBS: ein aktiver Job je User, Rang-Gates, serverseitig validiert =====
  function jobPublicView(job, prog) {
    const locked = prog.level < RANKS[job.minRank].minLevel;
    const needsBuildingBlocked = job.needsBuilding && cityStatusCache.get(job.needsBuilding) !== "completed";
    return {
      id: job.id,
      name: job.name,
      desc: job.desc,
      reward: job.reward,
      xp: job.xp,
      minRankName: RANKS[job.minRank].name,
      minRankColor: RANKS[job.minRank].color,
      minLevel: RANKS[job.minRank].minLevel,
      locked,
      needsBuildingBlocked: Boolean(needsBuildingBlocked),
      needsBuildingName: job.needsBuilding === "cafe" ? "Café" : job.needsBuilding,
    };
  }

  socket.on("jobList", async () => {
    const username = sessions.get(socket.id);
    if (!username) return;
    try {
      const doc = await User.findOne({ username }, "xp").lean();
      const prog = progressionPayload(doc?.xp || 0, username);
      socket.emit("jobListData", {
        jobs: JOBS.map((j) => jobPublicView(j, prog)),
        activeJob: activeJobs.get(username) || null,
        prog,
      });
    } catch (err) {
      console.error("jobList Fehler:", err.message);
    }
  });

  socket.on("jobState", async () => {
    const username = sessions.get(socket.id);
    if (!username) return;
    socket.emit("jobUpdate", { job: activeJobs.get(username) || null });
  });

  socket.on("jobStart", async ({ jobId }) => {
    const username = sessions.get(socket.id);
    if (!username) return socket.emit("jobResult", { ok: false, message: "Nicht eingeloggt." });
    try {
      if (activeJobs.has(username))
        return socket.emit("jobResult", { ok: false, message: "Du hast bereits einen aktiven Auftrag." });
      const jobDef = JOBS.find((j) => j.id === jobId);
      if (!jobDef) return socket.emit("jobResult", { ok: false, message: "Unbekannter Job." });
      const doc = await User.findOne({ username }, "xp").lean();
      if (!doc) return socket.emit("jobResult", { ok: false, message: "User nicht gefunden." });
      const prog = progressionPayload(doc.xp || 0, username);
      if (prog.level < RANKS[jobDef.minRank].minLevel)
        return socket.emit("jobResult", { ok: false, message: `${jobDef.name} braucht Rang ${RANKS[jobDef.minRank].name}.` });
      if (jobDef.needsBuilding && cityStatusCache.get(jobDef.needsBuilding) !== "completed")
        return socket.emit("jobResult", { ok: false, message: `${jobDef.name} ist erst verfügbar, wenn das Gebäude steht.` });
      const spotIds = jobDef.spots.filter((id) => {
        const s = JOB_SPOTS[id];
        return s && (!jobDef.needsBuilding || s.zone !== jobDef.needsBuilding || cityStatusCache.get(jobDef.needsBuilding) === "completed");
      });
      const usable = spotIds.length ? spotIds : jobDef.spots;
      const spotId = usable[Math.floor(Math.random() * usable.length)];
      const spot = JOB_SPOTS[spotId];
      const job = {
        jobId: jobDef.id,
        name: jobDef.name,
        spotId,
        room: spot.room,
        zone: spot.zone,
        targetX: spot.x,
        targetY: spot.y,
        targetLabel: spot.label,
        reward: jobDef.reward,
        xp: jobDef.xp,
        // Paketbote liefert 3 Pakete für die volle Belohnung, alle anderen 1 Ziel
        need: jobDef.id === "delivery" ? 3 : 1,
        done: 0,
        startedAt: Date.now(),
        legStartedAt: Date.now(),
      };
      activeJobs.set(username, job);
      socket.emit("jobResult", { ok: true, message: "Auftrag angenommen!" });
      socket.emit("jobUpdate", { job });
    } catch (err) {
      console.error("jobStart Fehler:", err.message);
      socket.emit("jobResult", { ok: false, message: "Fehler beim Starten." });
    }
  });

  socket.on("jobAbandon", async () => {
    const username = sessions.get(socket.id);
    if (!username) return;
    if (activeJobs.delete(username)) {
      socket.emit("jobUpdate", { job: null });
      socket.emit("jobResult", { ok: true, message: "Auftrag abgebrochen." });
    }
  });

  socket.on("jobComplete", async () => {
    const username = sessions.get(socket.id);
    if (!username) return socket.emit("jobResult", { ok: false, message: "Nicht eingeloggt." });
    try {
      const job = activeJobs.get(username);
      if (!job) return socket.emit("jobResult", { ok: false, message: "Kein aktiver Auftrag." });
      if (Date.now() - job.legStartedAt < 4000)
        return socket.emit("jobResult", { ok: false, message: "Das ging zu schnell – Auftrag abgelehnt." });
      const spot = JOB_SPOTS[job.spotId];
      if (!spot) {
        activeJobs.delete(username);
        return socket.emit("jobResult", { ok: false, message: "Auftrag ungültig." });
      }
      const presence = worldUsers.get(socket.id);
      if (!presence) return socket.emit("jobResult", { ok: false, message: "Du bist nicht in der Welt." });
      const dx = presence.x - spot.x, dy = presence.y - spot.y;
      if (presence.zone !== spot.zone || presence.room !== spot.room || dx * dx + dy * dy > 160 * 160)
        return socket.emit("jobResult", { ok: false, message: `Du musst am Ziel sein (${spot.label}).` });
      job.done += 1;
      const jobDef = JOBS.find((j) => j.id === job.jobId);
      if (job.done < (job.need || 1)) {
        // Nächstes Ziel aus derselben Job-Liste (Meilenstein, Auszahlung am Ende)
        const pool = jobDef ? jobDef.spots.filter((id) => JOB_SPOTS[id]) : [];
        const nextId = pool.length ? pool[Math.floor(Math.random() * pool.length)] : job.spotId;
        const next = JOB_SPOTS[nextId];
        job.spotId = nextId;
        job.room = next.room;
        job.zone = next.zone;
        job.targetX = next.x;
        job.targetY = next.y;
        job.targetLabel = next.label;
        job.legStartedAt = Date.now();
        socket.emit("jobResult", { ok: true, message: `Paket ${job.done}/${job.need} abgegeben — weiter geht's!` });
        socket.emit("jobUpdate", { job });
        return;
      }
      activeJobs.delete(username); // genau einmal auszahlen
      await earnCoins(username, job.reward, `job:${job.jobId}:${job.spotId}`);
      const prog = await awardXp(username, job.xp);
      socket.emit("jobResult", { ok: true, message: `Auftrag erledigt! +${job.reward} 🪙 +${job.xp} XP` });
      socket.emit("jobUpdate", { job: null, completed: { reward: job.reward, xp: job.xp, leveledUp: Boolean(prog?.leveledUp) } });
      await emitEconomy(socket, username);
    } catch (err) {
      console.error("jobComplete Fehler:", err.message);
      socket.emit("jobResult", { ok: false, message: "Fehler beim Abschließen." });
    }
  });

  // ===== LEADERBOARD: Top 10 nach XP =====
  socket.on("getLeaderboard", async () => {
    try {
      const top = await User.find({}, "username xp color avatar isBanned")
        .sort({ xp: -1, coins: -1 })
        .limit(10)
        .lean();
      socket.emit("leaderboardData", {
        list: top.map((u) => ({
          username: u.username,
          color: u.color || null,
          avatar: u.avatar || null,
          banned: u.isBanned === true,
          ...progressionPayload(u.xp || 0, u.username),
        })),
      });
    } catch (err) {
      console.error("getLeaderboard Fehler:", err.message);
      socket.emit("leaderboardData", { list: [] });
    }
  });

  // ===== CITY: Beiträge + Gebäude, persistent in MongoDB =====
  socket.on("cityInfo", async () => {
    const username = sessions.get(socket.id);
    if (!username) return;
    try {
      socket.emit("cityData", await cityPayload(username));
    } catch (err) {
      console.error("cityInfo Fehler:", err.message);
    }
  });

  socket.on("cityContribute", async ({ projectId, amount }) => {
    const username = sessions.get(socket.id);
    if (!username) return socket.emit("cityResult", { ok: false, message: "Nicht eingeloggt." });
    try {
      const project = CITY_PROJECTS.find((p) => p.id === projectId);
      if (!project) return socket.emit("cityResult", { ok: false, message: "Unbekanntes Projekt." });
      if (!isValidAmount(amount))
        return socket.emit("cityResult", { ok: false, message: "Ungültiger Betrag." });
      const state = await CityState.findOne({ projectId });
      if (!state || state.status === "completed")
        return socket.emit("cityResult", { ok: false, message: "Projekt bereits fertig." });
      if (state.total >= project.cost)
        return socket.emit("cityResult", { ok: false, message: "Projekt bereits finanziert." });
      const give = Math.min(amount, project.cost - state.total);
      const spent = await spendCoins(username, give, `city:${projectId}`);
      if (!spent.ok) return socket.emit("cityResult", { ok: false, message: spent.message });
      const updated = await CityState.findOneAndUpdate(
        { projectId },
        { $inc: { total: give }, $push: { contributions: { user: username, amount: give } }, $set: { updatedAt: new Date() } },
        { new: true },
      ).lean();
      socket.emit("cityResult", { ok: true, message: `${give} 🪙 beigetragen. Danke!` });
      await emitEconomy(socket, username);
      if (updated && updated.total >= project.cost && updated.status !== "completed") {
        await CityState.updateOne({ projectId }, { $set: { status: "completed" } });
        cityStatusCache.set(projectId, "completed");
        io.emit("buildingUpdate", { building: { id: project.id } });
      }
      await broadcastCity();
    } catch (err) {
      console.error("cityContribute Fehler:", err.message);
      socket.emit("cityResult", { ok: false, message: "Fehler beim Beitragen." });
    }
  });

  // ===== HUNGER: Essen aus dem Inventar =====
  socket.on("eatItem", async ({ itemId }) => {
    const username = sessions.get(socket.id);
    if (!username) return socket.emit("hungerResult", { ok: false, message: "Nicht eingeloggt." });
    const restore = EDIBLE[itemId];
    if (!restore) return socket.emit("hungerResult", { ok: false, message: "Das kann man nicht essen." });
    try {
      const user = await User.findOne({ username }, "inventory hunger hungerUpdatedAt bitten");
      if (!user) return socket.emit("hungerResult", { ok: false, message: "User nicht gefunden." });
      const line = (user.inventory || []).find((l) => l.id === itemId);
      if (!line || (line.qty || 0) < 1) return socket.emit("hungerResult", { ok: false, message: "Nichts davon im Inventar." });
      line.qty -= 1;
      if (line.qty <= 0) user.inventory = user.inventory.filter((l) => l.id !== itemId);
      const nv = Math.min(100, decayedHunger(user) + restore);
      user.hunger = nv;
      user.hungerUpdatedAt = new Date();
      const wasBitten = user.bitten === true;
      if (user.bitten && nv >= 50) user.bitten = false;
      await user.save();
      hungerCache.set(username, { v: nv, at: Date.now() });
      socket.emit("hungerResult", { ok: true, message: `Mmh! +${restore} Hunger gegessen.` });
      socket.emit("hungerUpdate", { hunger: Math.round(nv) });
      await emitEconomy(socket, username);
      if (wasBitten && !user.bitten) {
        for (const rec of worldUsers.values()) {
          if (rec.username === username) rec.zombie = false;
        }
        broadcastWorld();
        systemChat(`💚 ${username} hat sich vom Zombie-Biss erholt!`);
      }
    } catch (err) {
      console.error("eatItem Fehler:", err.message);
      socket.emit("hungerResult", { ok: false, message: "Fehler beim Essen." });
    }
  });

  // ===== STROM: Kasten im Park reparieren (nur während Blackout) =====
  socket.on("powerFix", async () => {
    const username = sessions.get(socket.id);
    if (!username) return;
    if (!blackout.active) return socket.emit("worldError", "Der Strom läuft bereits wieder.");
    const presence = worldUsers.get(socket.id);
    if (!presence || presence.zone !== "city") return socket.emit("worldError", "Du musst dafür draußen am Stromkasten im Park stehen.");
    const dx = presence.x - POWER_BOX.x, dy = presence.y - POWER_BOX.y;
    if (dx * dx + dy * dy > 120 * 120) return socket.emit("worldError", "Geh näher an den Stromkasten heran.");
    endBlackout(username);
    try {
      await earnCoins(username, 30, "powerfix");
      await awardXp(username, 25);
      for (const [sid, uname] of sessions) {
        if (uname !== username) continue;
        const s = io.sockets.sockets.get(sid);
        if (s) emitEconomy(s, username);
      }
    } catch (err) {
      console.error("powerFix Fehler:", err.message);
    }
    systemChat(`⚡ ${username} hat den Strom wieder eingeschaltet! (+30 🪙 +25 XP)`, "#ffd166");
  });

  // ===== BODEN-ITEMS: ablegen + aufheben =====
  socket.on("itemDrop", async ({ itemId, qty }) => {
    const username = sessions.get(socket.id);
    if (!username) return;
    const n = Math.floor(Number(qty));
    if (!ITEM_CATALOG[itemId] || !Number.isInteger(n) || n < 1 || n > 99) return socket.emit("worldError", "Das kann man nicht ablegen.");
    const presence = worldUsers.get(socket.id);
    if (!presence) return socket.emit("worldError", "Du bist nicht in der Welt.");
    try {
      await removeInventory(username, itemId, n);
      const id = crypto.randomBytes(6).toString("hex");
      groundDrops.set(id, {
        id, itemId, qty: n,
        x: Math.round(presence.x), y: Math.round(presence.y),
        zone: presence.zone, room: presence.room,
        by: username, at: Date.now(),
      });
      broadcastGround();
      await emitEconomy(socket, username);
    } catch (err) {
      socket.emit("worldError", "Ablegen fehlgeschlagen — hast du genug davon?");
    }
  });

  socket.on("itemPickup", async ({ dropId }) => {
    const username = sessions.get(socket.id);
    if (!username) return;
    const d = groundDrops.get(dropId);
    if (!d) return;
    const presence = worldUsers.get(socket.id);
    if (!presence || presence.zone !== d.zone || Math.hypot(presence.x - d.x, presence.y - d.y) > 70) {
      return socket.emit("worldError", "Du bist zu weit weg vom Gegenstand.");
    }
    groundDrops.delete(dropId);
    try {
      await addInventory(username, d.itemId, d.qty);
      broadcastGround();
      await emitEconomy(socket, username);
    } catch (err) {
      console.error("itemPickup Fehler:", err.message);
    }
  });

  // ===== ADMIN: Account löschen (nur Divo) =====
  socket.on("adminDeleteUser", async ({ username }) => {
    const caller = sessions.get(socket.id);
    if (caller !== "Divo") return socket.emit("adminActionResult", { ok: false, message: "Kein Admin." });
    if (!username || typeof username !== "string" || username === "Divo") {
      return socket.emit("adminActionResult", { ok: false, message: "Dieser Account kann nicht gelöscht werden." });
    }
    try {
      const res = await User.deleteOne({ username });
      if (!res.deletedCount) return socket.emit("adminActionResult", { ok: false, message: "User nicht gefunden." });
      await Message.deleteMany({ username });
      for (const [sid, uname] of [...sessions]) {
        if (uname !== username) continue;
        const s = io.sockets.sockets.get(sid);
        sessions.delete(sid);
        if (s) { leaveVoiceRoom(s); leaveWorld(s); s.disconnect(true); }
      }
      hungerCache.delete(username);
      broadcastUserList();
      socket.emit("adminActionResult", { ok: true, message: `Account "${username}" gelöscht.` });
    } catch (err) {
      console.error("adminDeleteUser Fehler:", err.message);
      socket.emit("adminActionResult", { ok: false, message: "Fehler beim Löschen." });
    }
  });

  // ===== ADMIN ECONOMY/XP (nur Divo, server-autoritativ) =====
  socket.on("adminEconomy", async ({ target, action, amount }) => {
    const caller = sessions.get(socket.id);
    if (caller !== "Divo") return socket.emit("adminEconomyResult", { ok: false, message: "Kein Admin." });
    if (!target || !["set", "add", "remove", "setXp", "addXp", "removeXp"].includes(action))
      return socket.emit("adminEconomyResult", { ok: false, message: "Ungültige Aktion." });
    if (!Number.isFinite(amount) || !Number.isInteger(amount) || amount < 0 || amount > 1000000)
      return socket.emit("adminEconomyResult", { ok: false, message: "Ungültiger Betrag (0–1000000)." });
    try {
      const user = await User.findOne({ username: target });
      if (!user) return socket.emit("adminEconomyResult", { ok: false, message: "Spieler nicht gefunden." });
      let newBalance;
      let prog = null;
      if (action === "set") {
        if (amount < 0) return socket.emit("adminEconomyResult", { ok: false, message: "Negativer Stand nicht erlaubt." });
        user.coins = amount;
        await user.save();
        newBalance = amount;
      } else if (action === "add") {
        newBalance = await earnCoins(target, amount, `admin:add:${caller}`);
      } else if (action === "remove") {
        const res = await spendCoins(target, amount, `admin:remove:${caller}`);
        if (!res.ok) return socket.emit("adminEconomyResult", { ok: false, message: res.message });
        newBalance = res.balance;
      } else if (action === "setXp") {
        prog = await setXp(target, amount);
        newBalance = prog ? prog.xp : null;
      } else if (action === "addXp") {
        prog = await awardXp(target, amount);
        newBalance = prog ? prog.xp : null;
      } else if (action === "removeXp") {
        prog = await awardXp(target, -amount);
        newBalance = prog ? prog.xp : null;
      }
      socket.emit("adminEconomyResult", { ok: true, message: `${target}: ${newBalance}${action.toLowerCase().includes("xp") ? " XP" : " 🪙"}`, balance: newBalance });
      // Betroffenen live aktualisieren, falls online
      for (const [sid, uname] of sessions) {
        if (uname !== target) continue;
        const s = io.sockets.sockets.get(sid);
        if (!s) continue;
        if (prog) {
          s.data.prog = prog;
          s.emit("xpUpdate", prog);
        } else {
          emitEconomy(s, target);
        }
      }
    } catch (err) {
      console.error("adminEconomy Fehler:", err.message);
      socket.emit("adminEconomyResult", { ok: false, message: "Fehler." });
    }
  });

  // ===== CHAT MESSAGE =====
  socket.on("chatMessage", async (msg) => {
    const username = sessions.get(socket.id);
    if (!username) return;

    try {
      const user = await User.findOne({ username }, "isBanned avatar color");
      if (!user || user.isBanned) return;
      if ((tempBans.get(username) || 0) > Date.now()) return; // temporär stummgeschaltet

      const timestamp = new Date().toLocaleTimeString("de-DE", {
        hour: "2-digit",
        minute: "2-digit",
      });

      if (username !== "Divo" && isSpam(username, msg)) {
        tempBans.set(username, Date.now() + SPAM_BAN_MS);
        recentMsgs.delete(username);
        kickUserFromVoice(username);
        io.emit("chatMessage", {
          username: "System",
          msg: `${username} wurde wegen Spam für 2 Minuten stummgeschaltet (Chat + Voice).`,
          timestamp,
          color: "#ff8d98",
          avatar: "🚨",
        });
        broadcastUserList(); // Lobby sofort rot markieren
        setTimeout(() => {
          if ((tempBans.get(username) || 0) <= Date.now())
            tempBans.delete(username);
        }, SPAM_BAN_MS + 1000);
        return;
      }

      const messageData = {
        username,
        msg,
        timestamp,
        avatar: user.avatar || null,
        color: user.color || null,
        isAdmin: username === "Divo",
      };

      const newMsg = new Message(messageData);
      await newMsg.save();

      io.emit("chatMessage", {
        ...messageData,
        _id: newMsg._id.toString(),
      });

      const count = await Message.countDocuments();
      if (count > 100) {
        const oldestMsg = await Message.findOne().sort({ _id: 1 });
        if (oldestMsg) await Message.findByIdAndDelete(oldestMsg._id);
      }
    } catch (err) {
      console.error("Fehler beim Speichern der Nachricht:", err.message);
    }
  });

  // ===== ADMIN EVENTS =====
  socket.on("adminToggleBan", async ({ username }) => {
    const caller = sessions.get(socket.id);
    if (caller !== "Divo") return;

    try {
      const user = await User.findOne({ username });
      if (!user) {
        return socket.emit("adminActionResult", {
          ok: false,
          message: "User nicht gefunden.",
        });
      }

      user.isBanned = !user.isBanned;
      await user.save();

      broadcastUserList(); // Lobby sofort umfärben
      if (user.isBanned) kickUserFromVoice(username); // sofort aus Voice werfen

      socket.emit("adminActionResult", {
        ok: true,
        message: `Bann für ${username}: ${user.isBanned ? "aktiv" : "inaktiv"}.`,
      });
    } catch (err) {
      console.error("adminToggleBan Fehler:", err.message);
      socket.emit("adminActionResult", {
        ok: false,
        message: "Fehler beim Bann.",
      });
    }
  });

  socket.on("adminRenameUser", async ({ oldName, newName }) => {
    const caller = sessions.get(socket.id);
    if (caller !== "Divo") return;

    try {
      const user = await User.findOne({ username: oldName });
      if (!user) {
        return socket.emit("adminActionResult", {
          ok: false,
          message: "User nicht gefunden.",
        });
      }

      user.username = newName;
      await user.save();

      socket.emit("adminActionResult", {
        ok: true,
        message: `Name geändert: ${oldName} → ${newName}`,
      });

      broadcastUserList();
    } catch (err) {
      console.error("adminRenameUser Fehler:", err.message);
      socket.emit("adminActionResult", {
        ok: false,
        message: "Fehler beim Umbenennen.",
      });
    }
  });

  socket.on("adminClearChat", async () => {
    const caller = sessions.get(socket.id);
    if (caller !== "Divo") return;

    try {
      await Message.deleteMany({});
      io.emit("loadHistory", []);
      socket.emit("adminActionResult", {
        ok: true,
        message: "Gesamter Chat gelöscht.",
      });
    } catch (err) {
      console.error("adminClearChat Fehler:", err.message);
      socket.emit("adminActionResult", {
        ok: false,
        message: "Fehler beim Löschen.",
      });
    }
  });

  socket.on("adminDeleteMessage", async ({ id }) => {
    const caller = sessions.get(socket.id);
    if (caller !== "Divo") return;

    try {
      if (!id) {
        return socket.emit("adminActionResult", {
          ok: false,
          message: "Nachrichten-ID fehlt.",
        });
      }

      await Message.findByIdAndDelete(id);
      io.emit("adminMessageDeleted", { id });
      socket.emit("adminActionResult", {
        ok: true,
        message: "Nachricht gelöscht.",
      });
    } catch (err) {
      console.error("adminDeleteMessage Fehler:", err.message);
      socket.emit("adminActionResult", {
        ok: false,
        message: "Fehler beim Löschen der Nachricht.",
      });
    }
  });

  // ===== VOICE SIGNALING (WebRTC) =====
  socket.on("getVoiceRooms", async () => {
    try {
      const rooms = await VoiceRoom.find().sort({ isDefault: -1, createdAt: 1 }).lean();
      socket.emit("voiceRoomsList", rooms);
    } catch (err) {
      console.error("getVoiceRooms Fehler:", err.message);
      socket.emit("voiceRoomsList", []);
    }
  });

  socket.on("joinVoiceRoom", async ({ roomId }) => {
    const username = sessions.get(socket.id);
    if (!roomId || !username) return;

    const bannedUntil = tempBans.get(username) || 0;
    if (bannedUntil > Date.now()) {
      const secs = Math.ceil((bannedUntil - Date.now()) / 1000);
      return socket.emit(
        "voiceError",
        `Wegen Spam noch ${secs} Sekunden für Voice gesperrt.`,
      );
    }

    try {
      const banDoc = await User.findOne({ username }, "isBanned").lean();
      if (banDoc?.isBanned)
        return socket.emit(
          "voiceError",
          "Du wurdest gebannt und kannst Voice nicht nutzen.",
        );
    } catch (err) {
      console.error("Voice-Banncheck Fehler:", err.message);
    }

    const room = await VoiceRoom.findById(roomId).lean();
    if (!room) return socket.emit("voiceError", "Der Voice-Raum wurde nicht gefunden.");

    if (socket.data.voiceRoomId === roomId) return;
    leaveVoiceRoom(socket);

    socket.data.voiceRoomId = roomId;
    socket.data.voiceUsername = username;

    if (!voiceRoomsUsers.has(roomId)) {
      voiceRoomsUsers.set(roomId, new Set());
    }
    const set = voiceRoomsUsers.get(roomId);

    const existingPeers = Array.from(set);

    set.add(socket.id);
    socket.join(`voice-${roomId}`);

    socket.emit("voicePeers", existingPeers);

    socket.to(`voice-${roomId}`).emit("userJoinedVoice", {
      socketId: socket.id,
      username,
    });
    broadcastVoicePresence(roomId);
  });

  socket.on("leaveVoiceRoom", () => leaveVoiceRoom(socket));

  socket.on("offer", ({ targetId, offer }) => {
    io.to(targetId).emit("offer", { fromId: socket.id, offer });
  });

  socket.on("answer", ({ targetId, answer }) => {
    io.to(targetId).emit("answer", { fromId: socket.id, answer });
  });

  socket.on("iceCandidate", ({ targetId, candidate }) => {
    io.to(targetId).emit("iceCandidate", { fromId: socket.id, candidate });
  });

  // ===== 2D-WELT: Positionen + Proximity-Voice-Signaling =====
  socket.on("worldJoin", async () => {
    const username = sessions.get(socket.id);
    if (!username) return;
    if (!isWorldAllowed(username)) {
      return socket.emit("worldError", "Welt ist noch nicht freigeschaltet — Coming Soon! Voice Chat ist verfügbar.");
    }
    // World-Präsenz ist unabhängig vom Voice-Modus (Welt-Voice ODER Öffentlich
    // ODER stumm zusehen) — jeder eingeloggte User erscheint in der Stadt.
    let avatar = null, color = null, banned = false, xp = 0, bitten = false;
    const SAFE_SPAWN = { x: 820, y: 610, zone: "city", floor: 0, room: "city" };
    let spawn = { ...SAFE_SPAWN };
    try {
      const doc = await User.findOne({ username }, "avatar color isBanned lastWorldPos xp bitten hunger hungerUpdatedAt").lean();
      if (doc) {
        avatar = doc.avatar || null;
        color = doc.color || null;
        banned = doc.isBanned === true;
        xp = doc.xp || 0;
        bitten = doc.bitten === true;
        if (!hungerCache.has(username)) {
          hungerCache.set(username, { v: decayedHunger(doc), at: Date.now() });
          emitHunger(username);
        } else {
          emitHunger(username);
        }
        if (banned) return socket.emit("worldError", "Du wurdest gebannt und kannst die Welt nicht betreten.");
        const p = doc.lastWorldPos;
        // Nur Positionen innerhalb der aktuellen Welt übernehmen, sonst Safe Spawn.
        // (Alte Welt-Koordinaten sind nach dem Rebuild ungültig.)
        if (p && Number.isFinite(p.x) && Number.isFinite(p.y)
          && p.x >= 0 && p.x <= WORLD_W && p.y >= 0 && p.y <= WORLD_H
          && p.zone && WORLD_ZONES.includes(p.zone)
          && WORLD_ROOMS.includes(p.room)) {
          spawn = {
            x: p.x,
            y: p.y,
            zone: p.zone,
            floor: Number.isFinite(p.floor) ? p.floor : 0,
            room: p.room,
          };
        }
      }
    } catch (err) {
      console.error("worldJoin Fehler:", err.message);
    }
    const prog = progressionPayload(xp, username);
    worldUsers.set(socket.id, {
      username,
      x: spawn.x,
      y: spawn.y,
      room: spawn.room,
      zone: spawn.zone,
      floor: spawn.floor,
      seat: null,
      avatar,
      color,
      banned,
      tempBanned: (tempBans.get(username) || 0) > Date.now(),
      zombie: bitten,
      level: prog.level,
      rankName: prog.rankName,
      rankColor: prog.rankColor,
      updatedAt: Date.now(),
    });
    socket.emit("worldJoined", { x: spawn.x, y: spawn.y, zone: spawn.zone, floor: spawn.floor, room: spawn.room });
    socket.emit("cityInfo");
    socket.emit("blackoutUpdate", { active: blackout.active });
    socket.emit("zombieUpdate", { zombie: zombie ? { x: zombie.x, y: zombie.y } : null });
    socket.emit("groundUpdate", { drops: groundPayload() });
    broadcastWorld();
  });

  socket.on("worldMove", (data) => {
    const username = sessions.get(socket.id);
    if (username && !isWorldAllowed(username)) return;
    const u = worldUsers.get(socket.id);
    if (!u) return;
    const { x, y, room, zone, floor, seat } = data || {};
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    u.x = Math.max(0, Math.min(WORLD_W, x));
    u.y = Math.max(0, Math.min(WORLD_H, y));
    if (WORLD_ROOMS.includes(room)) u.room = room;
    if (zone && WORLD_ZONES.includes(zone)) u.zone = zone;
    if (Number.isFinite(floor) && floor >= 0 && floor <= 1) u.floor = floor;
    u.seat = typeof seat === "string" && seat.length < 24 ? seat : null;
    u.tempBanned = (tempBans.get(u.username) || 0) > Date.now();
    u.updatedAt = Date.now();
    broadcastWorldThrottled();
  });

  socket.on("worldLeave", () => leaveWorld(socket));

  socket.on("worldOffer", ({ targetId, offer }) => {
    io.to(targetId).emit("worldOffer", { fromId: socket.id, offer });
  });

  socket.on("worldAnswer", ({ targetId, answer }) => {
    io.to(targetId).emit("worldAnswer", { fromId: socket.id, answer });
  });

  socket.on("worldIce", ({ targetId, candidate }) => {
    io.to(targetId).emit("worldIce", { fromId: socket.id, candidate });
  });

  socket.on("voiceMuteState", ({ muted }) => {
    const roomId = socket.data.voiceRoomId;
    if (!roomId) return;
    socket
      .to(`voice-${roomId}`)
      .emit("voiceMuteState", { socketId: socket.id, muted: !!muted });
  });

  socket.on("disconnect", () => {
    const username = sessions.get(socket.id);

    // Voice‑Cleanup
    leaveVoiceRoom(socket);
    leaveWorld(socket);

    // Chat‑Sessions wie bisher
    if (username) {
      sessions.delete(socket.id);
      socket.broadcast.emit("userLeft", username);
      broadcastUserList();
      // Hunger sichern, wenn der letzte Socket des Users weg ist
      const stillOnline = [...sessions.values()].includes(username);
      const c = hungerCache.get(username);
      if (!stillOnline && c) {
        User.updateOne({ username }, { $set: { hunger: c.v, hungerUpdatedAt: new Date() } })
          .catch((err) => console.error("hungerPersist Fehler:", err.message));
        hungerCache.delete(username);
      }
    }
  });
});

// ===== Serverstart =====

// Port: 1. Kommandozeilen-Argument (node server.js 3001), 2. ENV PORT, 3. Default 3000
const PORT = Number(process.argv[2]) || Number(process.env.PORT) || 3000;
server.listen(PORT, "0.0.0.0", () => console.log(`Server läuft auf Port ${PORT}`));
