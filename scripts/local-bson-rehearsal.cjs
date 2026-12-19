const { BSON } = require("mongoose").mongo;
const { readFile, writeFile } = require("node:fs/promises");

function assertTestDatabase(db) {
  const { databaseName, client } = db;
  const hosts = client.options.hosts;
  if (!/^cucuri_test_[a-z0-9_]+$/.test(databaseName) || client.options.srvHost ||
      hosts?.length !== 1 || !["127.0.0.1", "localhost", "::1"].includes(hosts[0].host)) {
    throw new Error("BSON-Probe benötigt eine synthetische Loopback-Testdatenbank.");
  }
}

async function writeSyntheticSnapshot(db, filename) {
  assertTestDatabase(db);
  const collections = [];
  for (const { name, type, options } of await db.listCollections().toArray()) {
    if (type !== "collection") throw new Error("BSON-Probe unterstützt reguläre Collections.");
    const collection = db.collection(name);
    const documents = await collection.find().limit(1001).toArray();
    if (documents.length > 1000) throw new Error("BSON-Probe ist auf kleine Fixtures begrenzt.");
    const indexes = (await collection.indexes()).filter(({ name }) => name !== "_id_");
    collections.push({ name, options, documents, indexes });
  }
  await writeFile(filename, BSON.serialize({ collections }), { flag: "wx" });
}

async function restoreSyntheticSnapshot(db, filename) {
  assertTestDatabase(db);
  if ((await db.listCollections().toArray()).length) throw new Error("Restore-Ziel muss leer sein.");
  const { collections } = BSON.deserialize(await readFile(filename));
  for (const { name, options, documents, indexes } of collections) {
    const collection = await db.createCollection(name, options);
    if (documents.length) await collection.insertMany(documents);
    if (indexes.length) await collection.createIndexes(indexes);
  }
}

module.exports = { writeSyntheticSnapshot, restoreSyntheticSnapshot };
