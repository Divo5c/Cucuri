const { createHash } = require("node:crypto");
const { BSON, ObjectId, MongoClient } = require("mongoose").mongo;

const migrationId = "release-2.0.0-xp-reset";
const fields = ["xp", "xpLastChatAt", "xpLastPassiveAward", "xpNotices"];
const projection = Object.fromEntries(fields.map((field) => [field, 1]));
const localHosts = new Set(["127.0.0.1", "localhost", "[::1]"]);
const maxAccounts = 1000;
const maxPlanBytes = 8 * 1024 * 1024;
class MigrationError extends Error {}

function requireCondition(condition, message) {
  if (!condition) throw new MigrationError(message);
}

function validate({ uri, database, divoId, mode = "dry-run", production, host, expectedPlan, backup, writersPaused }) {
  requireCondition(["dry-run", "apply", "restore"].includes(mode), "Unbekannter Migrationsmodus.");
  let url;
  try { url = new URL(uri); } catch { throw new MigrationError("Ungültige oder fehlende Migrations-URI."); }
  requireCondition(typeof database === "string" && /^[\w-]{1,63}$/.test(database) && url.pathname === "/" + database &&
    !["admin", "local", "config"].includes(database.toLowerCase()) && !url.hash, "Die explizite Ziel-Datenbank stimmt nicht mit der URI überein.");
  if (production) {
    requireCondition(url.protocol === "mongodb+srv:" && url.hostname === host && /^[a-z0-9.-]+\.mongodb\.net$/.test(host || "") &&
      url.username && url.password && !url.port, "Atlas-Ziel und expliziter Cluster-Host stimmen nicht sicher überein.");
    const options = new Map([["retryWrites", "true"], ["w", "majority"], ["appName", null]]);
    for (const [key, value] of url.searchParams) {
      requireCondition(options.has(key) && (key === "appName" || options.get(key) === value), "Nicht zugelassene Atlas-URI-Option.");
      options.delete(key);
    }
  } else {
    requireCondition(url.protocol === "mongodb:" && localHosts.has(url.hostname) &&
      /^cucuri_(test|staging)_[a-z0-9_]+$/.test(database) && !url.username && !url.password && !url.search,
    "Ohne Produktionsfreigabe sind nur explizite lokale Testdatenbanken zulässig.");
  }
  requireCondition(typeof divoId === "string" && /^[a-f0-9]{24}$/i.test(divoId), "Die separat verifizierte Divo-ID fehlt.");
  if (mode !== "dry-run") {
    requireCondition(/^[a-f0-9]{64}$/.test(expectedPlan || "") && typeof backup === "string" && /^[\w.:-]{1,100}$/.test(backup) &&
      writersPaused === true, "Schreibmodus erfordert Plan-ID, Backup-Referenz und bestätigten Schreibstopp.");
  }
  return { database, id: new ObjectId(divoId), mode, target: url.host };
}

const preimage = (user) => Object.fromEntries(fields.filter((key) => Object.hasOwn(user, key)).map((key) => [key, user[key]]));

async function buildPlan(users, target, database, id, session) {
  const options = { session, projection };
  const divo = await users.findOne({ _id: id, username: "Divo" }, options);
  requireCondition(divo && await users.countDocuments({ username: "Divo" }, { session }) === 1,
    "Die Schutz-ID gehört nicht zum eindeutigen Divo-Konto der Ziel-Datenbank.");
  const accounts = await users.find({ _id: { $ne: id } }, options).sort({ _id: 1 }).limit(maxAccounts + 1).toArray();
  requireCondition(accounts.length <= maxAccounts, "Zu viele Konten für die geprüfte Einzeltransaktion.");
  const entries = accounts.map((user) => ({ account: user._id, before: preimage(user) }));
  const contents = BSON.EJSON.stringify({ migrationId, target, database, divo, entries }, { relaxed: false });
  requireCondition(Buffer.byteLength(contents) <= maxPlanBytes, "Der Migrationsplan überschreitet die geprüfte Datenmenge.");
  const plan = createHash("sha256").update(contents).digest("hex");
  return { plan, entries };
}

async function migrateReleaseXp(options) {
  const { database, id, mode, target } = validate(options);
  const client = new MongoClient(options.uri, { serverSelectionTimeoutMS: 5000 });
  try {
    await client.connect();
    const db = client.db(database);
    const users = db.collection("users");
    const ledger = db.collection("release_migrations");
    const backups = db.collection("release_xp_preimages");
    const key = { _id: migrationId };
    const state = async (session) => {
      const current = await ledger.findOne(key, { session });
      if (current) requireCondition(id.equals(current.protectedId), "Die gespeicherte Schutz-ID stimmt nicht überein.");
      return current;
    };
    if (mode === "dry-run") {
      const previous = await state();
      if (previous) return { state: previous.state, affected: previous.count, plan: previous.plan };
      const { plan, entries } = await buildPlan(users, target, database, id);
      return { state: "dry-run", affected: entries.length, plan };
    }

    return await client.withSession((session) => session.withTransaction(async () => {
      const previous = await state(session);
      if (previous) {
        requireCondition(previous.plan === options.expectedPlan && previous.backup === options.backup, "Plan oder Backup stimmt nicht mit dem Migrationsprotokoll überein.");
        if (mode === "apply" || previous.state === "restored") {
          return { state: previous.state, affected: 0, plan: previous.plan };
        }
        const entries = await backups.find({ migration: migrationId }, { session }).toArray();
        requireCondition(entries.length === previous.count, "Das XP-Wiederherstellungsabbild ist unvollständig.");
        for (const entry of entries) {
          requireCondition(!id.equals(entry.account), "Das Schutzkonto ist in den Wiederherstellungsdaten enthalten.");
        }
        const operations = entries.map(({ account, before }) => {
          const absent = fields.filter((field) => !Object.hasOwn(before, field));
          return { updateOne: {
            filter: { _id: account, xp: 0, ...Object.fromEntries(fields.slice(1).map((field) => [field, { $exists: false }])) },
            update: { $set: before, $unset: Object.fromEntries(absent.map((field) => [field, ""])) },
          } };
        });
        const restored = operations.length ? await users.bulkWrite(operations, { session }) : { matchedCount: 0 };
        requireCondition(restored.matchedCount === previous.count, "XP oder Konten wurden inzwischen geändert. Wiederherstellung vollständig abgebrochen.");
        await ledger.updateOne(key, { $set: { state: "restored", restoredAt: new Date() } }, { session });
        return { state: "restored", affected: previous.count, plan: previous.plan };
      }

      requireCondition(mode === "apply", "Es gibt keine ausgeführte Migration für die Wiederherstellung.");
      const { plan, entries } = await buildPlan(users, target, database, id, session);
      requireCondition(plan === options.expectedPlan, "Konten oder XP haben sich seit dem Dry-Run geändert.");
      await ledger.insertOne({ ...key, protectedId: id, count: entries.length, plan,
        backup: options.backup, state: "applied", appliedAt: new Date() }, { session });
      if (entries.length) {
        await backups.insertMany(entries.map((entry) => ({ ...entry, migration: migrationId })), { session });
        const updated = await users.updateMany({ _id: { $in: entries.map(({ account }) => account), $ne: id } },
          { $set: { xp: 0 }, $unset: Object.fromEntries(fields.slice(1).map((field) => [field, ""])) }, { session });
        requireCondition(updated.matchedCount === entries.length, "Die Zahl der bearbeiteten Konten stimmt nicht mit dem Plan überein.");
      }
      return { state: "applied", affected: entries.length, plan };
    }, { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } }));
  } finally {
    await client.close();
  }
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const modes = args.filter((arg) => ["--dry-run", "--apply", "--restore"].includes(arg));
  if (modes.length > 1 || new Set(args).size !== args.length || args.some((arg) => ![...modes, "--production"].includes(arg))) {
    console.error("Verwendung: node scripts/release-xp-migration.js [--dry-run|--apply|--restore] [--production]");
    process.exitCode = 1;
  } else {
    migrateReleaseXp({
      uri: process.env.CUCURI_XP_RELEASE_URI,
      database: process.env.CUCURI_XP_RELEASE_DB,
      divoId: process.env.CUCURI_XP_RELEASE_DIVO_ID,
      host: process.env.CUCURI_XP_RELEASE_HOST,
      expectedPlan: process.env.CUCURI_XP_RELEASE_PLAN,
      backup: process.env.CUCURI_XP_RELEASE_BACKUP,
      writersPaused: process.env.CUCURI_XP_WRITERS_PAUSED === "1",
      mode: modes[0]?.slice(2),
      production: args.includes("--production"),
    }).then((result) => console.log(JSON.stringify(result))).catch((error) => {
      console.error("XP-Migration abgebrochen: " + (error instanceof MigrationError ? error.message : error.name));
      process.exitCode = 1;
    });
  }
}

module.exports = { migrateReleaseXp };
