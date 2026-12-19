const fs = require("node:fs/promises");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const bcrypt = require("bcrypt");
const { MongoClient, ObjectId } = require("mongoose").mongo;
const { readTestConfig, atlasOptions, inspect, diagnosis } = require("./atlas-test.cjs");

const adminId = new ObjectId("000000000000000000009b02");
const adminName = "AtlasTestAdmin";
const markerId = "cucuri-atlas-test-9b2";
const allowedCollections = new Set([
  "atlas_preview_marker", "users", "messages", "voicerooms", "admin_audit",
  "community_config", "community_invites", "community_reports", "community_notifications",
  "community_notification_preferences", "class_calendar", "class_calendar_reminders",
  "class_calendar_imports", "jugendwort_events", "jugendwort_future",
]);

async function localLogin(file, host, mayCreate) {
  const loginFile = path.join(path.dirname(file), "atlas-preview-login.json");
  if (mayCreate) {
    try {
      await fs.writeFile(loginFile, JSON.stringify({
        host, username: adminName, password: randomBytes(24).toString("base64url"),
      }), { flag: "wx" });
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  }
  const login = JSON.parse(await fs.readFile(loginFile, "utf8"));
  if (login.host !== host || login.username !== adminName || !/^[\w-]{32}$/.test(login.password)) {
    throw new Error("atlas-local-test-login");
  }
  return login;
}

async function prepare(file) {
  const { uri, host } = readTestConfig(file);
  const options = atlasOptions();
  const client = new MongoClient(uri, options);
  try {
    await client.connect();
    const { db, collections } = await inspect(client);
    const marker = db.collection("atlas_preview_marker");
    const users = db.collection("users");
    const settings = db.collection("community_config");
    const empty = collections.length === 0;
    if (!empty) {
      if (collections.some(({ name }) => !allowedCollections.has(name)) ||
          !await marker.findOne({ _id: markerId, host, syntheticOnly: true }) ||
          await users.findOne({ username: { $not: /^AtlasTest[A-Za-z0-9_]*$/ } }, { projection: { _id: 1 } })) {
        throw new Error("atlas-unexpected-collections");
      }
    }
    const { password } = await localLogin(file, host, empty);
    if (empty) {
      const hash = await bcrypt.hash(password, 12);
      await client.withSession((session) => session.withTransaction(async () => {
        await marker.insertOne({ _id: markerId, host, syntheticOnly: true }, { session });
        await users.insertOne({ _id: adminId, username: adminName, password: hash, xp: 0 }, { session });
        await settings.insertOne({ _id: "settings", registration: "invite" }, { session });
      }));
      console.log("Atlas-Test: synthetischer Startbestand in einer Transaktion angelegt.");
    }
    const account = await users.findOne({ _id: adminId, username: adminName }, { projection: { password: 1 } });
    if (!account || !await bcrypt.compare(password, account.password) ||
        !await settings.findOne({ _id: "settings", registration: "invite" })) throw new Error("atlas-test-state");
  } finally { await client.close(); }
  return { uri, options };
}

async function main() {
  const file = path.resolve(process.argv[2]);
  const relative = path.relative(path.resolve(__dirname, ".."), await fs.realpath(file));
  if (!relative.startsWith(".." + path.sep) && !path.isAbsolute(relative)) throw new Error("atlas-secret-path");
  const { uri, options } = await prepare(file);
  delete process.env.RENDER;
  delete process.env.CUCURI_TURN_URLS;
  delete process.env.CUCURI_TURN_SECRET;
  delete process.env.CUCURI_LOCAL_DIVO_CLAIM;
  delete process.env.CUCURI_LOCAL_OPEN_REGISTRATION;
  process.env.CUCURI_ADMIN_USER_ID = String(adminId);
  process.env.CUCURI_STUN_URL = "stun:127.0.0.1:9";
  process.env.CORS_ORIGIN = "http://127.0.0.1:3002,http://localhost:3002";
  module.exports.atlasPreview = Object.freeze({ uri, options });
  require("../server");
}

if (require.main === module) main().catch((error) => {
  console.error("Atlas-Vorschau: " + diagnosis(error));
  process.exitCode = 1;
});
