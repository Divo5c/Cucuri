const bcrypt = require("bcrypt");
const { MongoClient, ObjectId } = require("mongoose").mongo;

const uri = process.env.CUCURI_STAGING_URI || "mongodb://127.0.0.1:41829/cucuri_staging_release";
const port = Number(process.env.CUCURI_STAGING_PORT || 3001);
const adminId = new ObjectId("000000000000000000002000");
const memberId = new ObjectId("000000000000000000002001");

async function prepare() {
  const address = new URL(uri);
  if (address.protocol !== "mongodb:" || address.hostname !== "127.0.0.1" ||
      !/^\/cucuri_staging_[a-z0-9_]+$/.test(address.pathname) || address.username || address.password ||
      address.search || address.hash || !Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error("Staging verlangt Loopback, eine explizite cucuri_staging_-Datenbank und einen lokalen Port.");
  }
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  try {
    await client.connect();
    const db = client.db();
    const hello = await db.admin().command({ hello: 1 });
    if (!hello.setName || !hello.isWritablePrimary) throw new Error("Ein schreibbereites lokales Replica Set ist erforderlich.");
    const marker = db.collection("local_staging");
    const key = { _id: "cucuri-release-fixture" };
    if (!await marker.findOne(key)) {
      if ((await db.listCollections({}, { nameOnly: true }).toArray()).length) throw new Error("Staging-Datenbank ist nicht leer und nicht als Testbestand markiert.");
      const users = [
        { _id: adminId, username: "Divo", password: await bcrypt.hash("Cucuri-2-Staging-Admin", 12), xp: 900 },
        { _id: memberId, username: "ReleaseDemo", password: await bcrypt.hash("Cucuri-2-Staging-Member", 12), xp: 150 },
      ];
      await client.withSession((session) => session.withTransaction(async () => {
        await db.collection("users").insertMany(users, { session });
        await db.collection("messages").insertOne({ username: "ReleaseDemo", authorId: memberId, msg: "Synthetische Nachricht für die Release-Abnahme." }, { session });
        await marker.insertOne(key, { session });
      }));
    }
    if (!await db.collection("users").findOne({ _id: adminId, username: "Divo" }, { projection: { _id: 1 } })) {
      throw new Error("Der isolierte Staging-Admin stimmt nicht mit dem Seed überein.");
    }
  } finally { await client.close(); }
}

prepare().then(() => {
  delete process.env.RENDER;
  delete process.env.CUCURI_TURN_URLS;
  delete process.env.CUCURI_TURN_SECRET;
  process.env.MONGO_URI = uri;
  process.env.CUCURI_ADMIN_USER_ID = String(adminId);
  process.env.CUCURI_LOCAL_DIVO_CLAIM = "true";
  process.env.CUCURI_LOCAL_OPEN_REGISTRATION = "true";
  process.env.CUCURI_STUN_URL = "stun:127.0.0.1:9";
  process.env.CORS_ORIGIN = "http://127.0.0.1:" + port + ",http://localhost:" + port;
  process.env.HOST = "127.0.0.1";
  process.argv[2] = String(port);
  require("dotenv").config = () => ({ parsed: {} });
  require("../server");
}).catch((error) => {
  console.error("Lokales Staging konnte nicht starten (" + error.name + ").");
  process.exitCode = 1;
});
