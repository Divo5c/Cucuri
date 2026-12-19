const fs = require("node:fs");
const { parse } = require("dotenv");
const { MongoClient } = require("mongoose").mongo;

const database = "cucuri";

function readTestConfig(file) {
  const config = parse(fs.readFileSync(file, "utf8"));
  const host = config.CUCURI_ATLAS_TEST_HOST;
  const uri = config.CUCURI_ATLAS_TEST_URI;
  let url;
  try { url = new URL(uri); } catch { throw new Error("atlas-config"); }
  if (!/^[a-z0-9-]+\.[a-z0-9-]+\.mongodb\.net$/.test(host || "") ||
      url.protocol !== "mongodb+srv:" || url.host !== host || url.username !== "cucuri_app" ||
      !url.password || !["", "/", "/cucuri"].includes(url.pathname) || url.hash) {
    throw new Error("atlas-target");
  }
  const options = new Set(["retryWrites", "w", "appName", "tls"]);
  const seen = new Set();
  for (const [key, value] of url.searchParams) {
    if (!options.has(key) || seen.has(key) ||
        (key === "tls" && value !== "true") ||
        (key === "retryWrites" && value !== "true") ||
        (key === "w" && value !== "majority")) throw new Error("atlas-options");
    seen.add(key);
  }
  return { uri: url.toString(), host };
}

function atlasOptions() {
  return { dbName: database, tls: true, serverSelectionTimeoutMS: 8000, maxPoolSize: 5 };
}

async function inspect(client) {
  const db = client.db(database);
  const hello = await db.command({ hello: 1 });
  const status = await db.command({ connectionStatus: 1 });
  const roles = status.authInfo?.authenticatedUserRoles || [];
  const users = status.authInfo?.authenticatedUsers || [];
  if (users.length !== 1 || users[0].user !== "cucuri_app" || roles.length !== 1 ||
      roles[0].role !== "readWrite" || roles[0].db !== database) throw new Error("atlas-role");
  if (!hello.setName || !hello.isWritablePrimary || !hello.logicalSessionTimeoutMinutes) throw new Error("atlas-replica");
  const collections = await db.listCollections({}, { nameOnly: true }).toArray();
  return { db, collections, members: hello.hosts?.length ?? 0 };
}

function diagnosis(error) {
  if (/^atlas-[a-z-]+$/.test(error?.message)) return error.message;
  const name = /^[A-Za-z]+$/.test(error?.name) ? error.name : "Error";
  const code = error?.code ?? error?.cause?.code;
  return Number.isInteger(code) || /^[A-Z][A-Z_\d]{1,39}$/.test(code || "") ? name + "/" + code : name;
}

async function main() {
  const { uri } = readTestConfig(process.argv[2]);
  const client = new MongoClient(uri, atlasOptions());
  try {
    await client.connect();
    const { collections, members } = await inspect(client);
    console.log(JSON.stringify({ database, authenticated: true, tlsRequired: true, role: "readWrite",
      writableReplicaSet: true, members, collectionCount: collections.length }));
    if (collections.length) throw new Error("atlas-unexpected-collections");
  } finally { await client.close(); }
}

if (require.main === module) main().catch((error) => {
  console.error("Atlas-Test: " + diagnosis(error));
  process.exitCode = 1;
});

module.exports = { readTestConfig, atlasOptions, inspect, diagnosis };
