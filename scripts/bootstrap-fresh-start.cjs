const fs = require("node:fs");
const path = require("node:path");
const { parse } = require("dotenv");
const { MongoClient } = require("mongoose").mongo;
const { hostedTarget, initializeFreshDatabase } = require("../lib/fresh-start");

async function main() {
  const [filename, flag] = process.argv.slice(2);
  if (!filename || !["--local-test", "--confirmed-atlas-bootstrap"].includes(flag)) throw new Error();
  const file = fs.realpathSync(filename);
  const relative = path.relative(path.resolve(__dirname, ".."), file);
  if (!path.isAbsolute(relative) && !relative.startsWith(".." + path.sep)) throw new Error();
  const config = parse(fs.readFileSync(file, "utf8"));
  const { CUCURI_BOOTSTRAP_URI: uri, CUCURI_BOOTSTRAP_PROFILE: profile,
    CUCURI_BOOTSTRAP_PASSWORD: password, CUCURI_BOOTSTRAP_HOST: host } = config;
  let database;
  let options;
  if (flag === "--local-test") {
    const url = new URL(uri);
    if (url.protocol !== "mongodb:" || url.hostname !== "127.0.0.1" ||
      !/^\/cucuri_test_[a-z0-9_]+$/.test(url.pathname) || url.username || url.password || url.search || url.hash) throw new Error();
    database = url.pathname.slice(1);
    options = { dbName: database };
  } else {
    database = hostedTarget(uri, host, profile).database;
    options = { dbName: database, tls: true };
  }
  const client = new MongoClient(uri, { ...options, serverSelectionTimeoutMS: 8000 });
  try {
    await client.connect();
    const db = client.db(database);
    if (flag !== "--local-test") {
      const { authInfo } = await db.command({ connectionStatus: 1 });
      if (authInfo.authenticatedUserRoles.length !== 1 || authInfo.authenticatedUserRoles[0].role !== "readWrite" ||
          authInfo.authenticatedUserRoles[0].db !== database) throw new Error();
    }
    const hello = await db.command({ hello: 1 });
    if (!hello.setName || !hello.isWritablePrimary) throw new Error();
    const id = await initializeFreshDatabase(client, db, profile, password);
    console.log("CUCURI_ADMIN_USER_ID=" + id);
  } finally { await client.close(); }
}

main().catch(() => {
  console.error("Fresh-Start-Bootstrap abgebrochen. Ziel, Berechtigungen, Replikat, Leerstand und Secret-Datei prüfen.");
  process.exitCode = 1;
});
