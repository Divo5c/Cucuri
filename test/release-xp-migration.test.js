const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const test = require("node:test");
const { MongoClient, ObjectId } = require("mongoose").mongo;
const { migrateReleaseXp } = require("../scripts/release-xp-migration");

const source = process.env.CUCURI_TEST_MONGO_URI;
const protectedId = new ObjectId();

test("Release-XP-Migration: ungeprüfte Ziele und unvollständige Freigaben scheitern vor der Verbindung", async () => {
  const options = { database: "cucuri_test_release", divoId: String(protectedId) };
  await assert.rejects(migrateReleaseXp({ ...options, uri: "mongodb://example.invalid/cucuri_test_release" }), /lokale Testdatenbanken/);
  await assert.rejects(migrateReleaseXp({ ...options, uri: "mongodb://127.0.0.1/eine_andere_db" }), /Ziel-Datenbank/);
  await assert.rejects(migrateReleaseXp({ ...options, uri: "mongodb://127.0.0.1/cucuri_test_release", mode: "apply" }), /Schreibstopp/);
  const atlas = "mongodb+srv://fixture:fixture@fixture.mongodb.net/cucuri_test_release";
  await assert.rejects(migrateReleaseXp({ ...options, uri: atlas, production: true, host: "other.mongodb.net" }), /Cluster-Host/);
  await assert.rejects(migrateReleaseXp({ ...options, uri: atlas + "?tls=false", production: true, host: "fixture.mongodb.net" }), /URI-Option/);
});

test("Release-XP-Migration: Vorschau, Divo-Schutz, Wiederholung und selektive Wiederherstellung", {
  skip: !source && "Lokales Test-Replica-Set erforderlich",
  timeout: 35000,
}, async () => {
  const database = "cucuri_test_release_" + randomUUID().replaceAll("-", "");
  const url = new URL(source);
  assert.ok(url.protocol === "mongodb:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) &&
    !url.username && !url.password && !url.search && !url.hash);
  url.pathname = "/" + database;
  const uri = url.toString();
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 3000 });
  await client.connect();
  try {
    const db = client.db();
    const users = db.collection("users");
    const aliceId = new ObjectId();
    const bobId = new ObjectId();
    const oldCooldown = new Date("2026-10-12T10:00:00Z");
    const divo = { _id: protectedId, username: "Divo", xp: 12347, xpLastChatAt: oldCooldown, color: "gold" };
    await users.insertMany([divo,
      { _id: aliceId, username: "ReleaseAlice", xp: 615, xpLastChatAt: oldCooldown, bio: "Fiktives Konto" },
      { _id: bobId, username: "ReleaseBob", xpNotices: [] },
    ]);
    await db.collection("messages").insertOne({ msg: "Bleibt bei der Wiederherstellung erhalten" });
    const options = { uri, database, divoId: String(protectedId) };
    const first = await migrateReleaseXp(options);
    assert.equal(first.affected, 2);
    assert.equal(await db.collection("release_migrations").countDocuments(), 0);
    await assert.rejects(migrateReleaseXp({ ...options, divoId: String(aliceId) }), /eindeutigen Divo/);
    const write = { ...options, expectedPlan: first.plan, backup: "isolated-fixture", writersPaused: true };
    await users.updateOne({ _id: aliceId }, { $inc: { xp: 1 } });
    await assert.rejects(migrateReleaseXp({ ...write, mode: "apply" }), /seit dem Dry-Run/);
    assert.equal(await db.collection("release_xp_preimages").countDocuments(), 0);
    await users.updateOne({ _id: aliceId }, { $inc: { xp: -1 } });

    assert.deepEqual(await migrateReleaseXp({ ...write, mode: "apply" }), { state: "applied", affected: 2, plan: first.plan });
    assert.deepEqual(await migrateReleaseXp({ ...write, mode: "apply" }), { state: "applied", affected: 0, plan: first.plan });
    assert.deepEqual(await users.findOne({ _id: protectedId }), divo);
    assert.equal((await users.findOne({ _id: aliceId })).xp, 0);
    await users.updateOne({ _id: aliceId }, { $set: { xp: 3 } });
    await assert.rejects(migrateReleaseXp({ ...write, mode: "restore" }), /vollständig abgebrochen/);
    assert.equal((await users.findOne({ _id: bobId })).xp, 0);
    await users.updateOne({ _id: aliceId }, { $set: { xp: 0, bio: "Nach dem Reset bearbeitet" } });
    assert.deepEqual(await migrateReleaseXp({ ...write, mode: "restore" }), { state: "restored", affected: 2, plan: first.plan });
    assert.deepEqual(await migrateReleaseXp({ ...write, mode: "restore" }), { state: "restored", affected: 0, plan: first.plan });
    assert.deepEqual(await migrateReleaseXp({ ...write, mode: "apply" }), { state: "restored", affected: 0, plan: first.plan });
    assert.deepEqual(await users.findOne({ _id: aliceId }), {
      _id: aliceId, username: "ReleaseAlice", xp: 615, xpLastChatAt: oldCooldown, bio: "Nach dem Reset bearbeitet",
    });
    assert.deepEqual(await users.findOne({ _id: bobId }), { _id: bobId, username: "ReleaseBob", xpNotices: [] });
    assert.deepEqual(await users.findOne({ _id: protectedId }), divo);
    assert.equal(await db.collection("messages").countDocuments(), 1);
  } finally {
    await client.db(database).dropDatabase();
    await client.close();
  }
});
