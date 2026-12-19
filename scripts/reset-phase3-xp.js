const { ObjectId, MongoClient } = require("mongoose").mongo;

const migrationId = "phase3-passive-xp-reset";
class ResetValidationError extends Error {}

async function resetPhase3Xp(uri, preserveId, apply = false) {
  const address = new URL(uri);
  if (address.protocol !== "mongodb:" || !["127.0.0.1", "localhost", "[::1]"].includes(address.hostname) ||
      !/^\/cucuri_(test|phase3_test|phase3_preview)(_|$)[\w]*$/.test(address.pathname) ||
      address.username || address.password || address.search || address.hash) {
    throw new ResetValidationError("Der Reset erfordert eine lokale Cucuri-Testdatenbank ohne Zugangsdaten oder URL-Optionen.");
  }
  if (typeof preserveId !== "string" || !/^[0-9a-f]{24}$/i.test(preserveId)) {
    throw new ResetValidationError("Die verifizierte MongoDB-Benutzer-ID des Divo-Kontos fehlt oder ist ungültig.");
  }

  const id = new ObjectId(preserveId);
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 3000 });
  try {
    await client.connect();
    const db = client.db();
    const users = db.collection("users");
    const migrations = db.collection("appmigrations");
    const divo = await users.findOne({ _id: id, username: "Divo" }, { projection: { xp: 1 } });
    if (!divo || await users.countDocuments({ username: "Divo" }) !== 1) {
      throw new ResetValidationError("Die angegebene ID konnte dem eindeutigen Divo-Konto dieser Testdatenbank nicht zugeordnet werden.");
    }

    const prior = await migrations.findOne({ _id: migrationId });
    if (prior && !id.equals(prior.preserveId)) throw new ResetValidationError("Die gespeicherte Schutz-ID der Migration weicht ab.");
    if (prior?.completedAt) return { state: "alreadyApplied", affected: 0 };

    const pending = { _id: { $ne: id }, xpResetPhase3: { $ne: true } };
    if (!apply) return { state: "dryRun", affected: await users.countDocuments(pending) };

    try {
      await migrations.updateOne({ _id: migrationId }, {
        $setOnInsert: { preserveId: id, startedAt: new Date() },
      }, { upsert: true });
    } catch (err) {
      if (err.code !== 11000) throw err;
    }
    const recorded = await migrations.findOne({ _id: migrationId });
    if (!recorded || !id.equals(recorded.preserveId)) throw new ResetValidationError("Die Schutz-ID der gestarteten Migration weicht ab.");
    if (recorded.completedAt) return { state: "alreadyApplied", affected: 0 };

    const result = await users.updateMany(pending, {
      $set: { xp: 0, xpResetPhase3: true },
      $unset: { xpLastChatAt: "", xpLastPassiveAward: "", xpNotices: "" },
    });
    const preserved = await users.findOne({ _id: id }, { projection: { xp: 1 } });
    if (!preserved || !Object.is(divo.xp, preserved.xp) || await users.countDocuments(pending)) {
      throw new ResetValidationError("Verifikation fehlgeschlagen. Testserver stoppen und Zustand anhand des Backups prüfen.");
    }
    await migrations.updateOne({ _id: migrationId }, { $set: { completedAt: new Date() } });
    return { state: "applied", affected: result.modifiedCount };
  } finally {
    await client.close();
  }
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && !["--dry-run", "--apply"].includes(args[0]))) {
    console.error("Verwendung: node scripts/reset-phase3-xp.js [--dry-run|--apply]");
    process.exitCode = 1;
  } else {
    resetPhase3Xp(process.env.CUCURI_XP_RESET_MONGO_URI, process.env.CUCURI_XP_RESET_DIVO_ID, args[0] === "--apply")
      .then(({ state, affected }) => console.log(`XP-Reset: ${state}; betroffene Testkonten: ${affected}.`))
      .catch((err) => {
        // Treiberfehler können Verbindungsdetails enthalten.
        const detail = err instanceof ResetValidationError ? err.message : err.name;
        console.error(`XP-Reset abgebrochen: ${detail}`);
        process.exitCode = 1;
      });
  }
}

module.exports = { resetPhase3Xp };
