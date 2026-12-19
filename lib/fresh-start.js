const bcrypt = require("bcrypt");
const { ObjectId } = require("mongoose").mongo;

const markerId = "cucuri-2.0-fresh-start";
const profiles = {
  production: { database: "cucuri", user: "cucuri_prod", username: "Divo" },
  staging: { database: "cucuri_online_staging", user: "cucuri_staging_app", username: "StagingAdmin" },
};

function hostedTarget(uri, host, profile) {
  const target = Object.hasOwn(profiles, profile) ? profiles[profile] : null;
  let url;
  try { url = new URL(uri); } catch { throw new Error("Ungültiges Fresh-Start-Datenbankziel."); }
  if (!target || !/^[a-z0-9-]+\.[a-z0-9-]+\.mongodb\.net$/.test(host || "") ||
      url.protocol !== "mongodb+srv:" || url.host !== host || url.username !== target.user ||
      !url.password || url.pathname !== "/" + target.database || url.hash) {
    throw new Error("Fresh-Start-Datenbankziel oder Dienstidentität stimmt nicht.");
  }
  const seen = new Set();
  for (const [key, value] of url.searchParams) {
    if (seen.has(key) || !((key === "tls" && value === "true") || (key === "w" && value === "majority") ||
      (key === "retryWrites" && value === "true") || key === "appName")) throw new Error("Unzulässige Atlas-Verbindungsoption.");
    seen.add(key);
  }
  return target;
}

async function initializeFreshDatabase(client, db, profile, password) {
  const target = Object.hasOwn(profiles, profile) ? profiles[profile] : null;
  if (!target || typeof password !== "string" || password.length < 16 || Buffer.byteLength(password) > 72) {
    throw new Error("Bootstrap-Profil oder Passwortlänge ungültig.");
  }
  if ((await db.listCollections({}, { nameOnly: true }).toArray()).length) throw new Error("Bootstrap verlangt eine leere Datenbank.");
  const adminId = new ObjectId();
  const hash = await bcrypt.hash(password, 12);
  await client.withSession((session) => session.withTransaction(async () => {
    await db.collection("release_bootstrap").insertOne({ _id: markerId, adminId, profile }, { session });
    await db.collection("users").insertOne({ _id: adminId, username: target.username, password: hash, xp: 0 }, { session });
    await db.collection("community_config").insertOne({ _id: "settings", registration: "closed" }, { session });
  }, { writeConcern: { w: "majority" } }));
  return adminId;
}

async function verifyFreshAdmin(db, profile, adminId) {
  const target = profiles[profile];
  if (!target || !adminId) return false;
  const marker = await db.collection("release_bootstrap").findOne({ _id: markerId, profile, adminId: new ObjectId(adminId) });
  if (!marker) return false;
  const account = await db.collection("users").findOne({ _id: marker.adminId, username: target.username },
    { projection: { password: 1, approvalPending: 1 } });
  return Boolean(account && !account.approvalPending && /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(account.password));
}

module.exports = { hostedTarget, initializeFreshDatabase, verifyFreshAdmin };
