const { randomUUID } = require("node:crypto");
const { ObjectId } = require("mongoose").mongo;
const { shiftDay } = require("./berlin-calendar");
const { parseEvent } = require("./calendar-event");
const { parsePortal, fingerprint, similarTitle, unsafeContent, MAX_ROWS, SOURCE } = require("./school-import-parser");

const normalizeTitle = (title) => title.trim().replace(/\s+/gu, " ").normalize("NFC").toLocaleLowerCase("de");
const batchId = (id) => typeof id === "string" && /^[a-f0-9-]{36}$/u.test(id);
const sameTarget = (event) => ({ id: String(event._id), title: event.title, day: event.day, end: event.end, time: event.time,
  endTime: event.endTime || "", importable: event.sourceType === SOURCE, signature: fingerprint(event), updatedAt: event.updatedAt || null });
const draftLifetime = 15 * 60_000;
class ImportError extends Error {}

function createSchoolImport({ db, events, changed, recalculate }) {
  const batches = db.collection("class_calendar_imports");
  const audit = db.collection("admin_audit");
  const drafts = new Map();

  async function candidates(entries, session) {
    if (!entries.length) return [];
    const first = entries.reduce((start, entry) => entry.day < start ? entry.day : start, entries[0].day);
    const last = entries.reduce((end, entry) => entry.end > end ? entry.end : end, entries[0].end);
    if (last > shiftDay(first, 400)) throw new ImportError("Teile Listen mit mehr als 400 Tagen in mehrere Importe auf.");
    const keys = entries.map(fingerprint);
    const results = await events.find({ status: "confirmed", $or: [
      { day: { $lte: shiftDay(last, 1) }, end: { $gte: shiftDay(first, -1) } }, { sourceKeys: { $in: keys } },
    ] }, { session }).limit(1001).maxTimeMS(2000).toArray();
    if (results.length > 1000) throw new ImportError("Zu viele Vergleichstermine. Verwende einen kürzeren Importzeitraum.");
    return results;
  }

  function classify(entry, existing) {
    const key = fingerprint(entry);
    const exact = existing.find((row) => row.sourceKeys?.includes(key) || fingerprint(row) === key);
    if (exact) return { status: "duplicate", matches: [sameTarget(exact)] };
    const title = normalizeTitle(entry.title);
    const related = existing.filter((row) => {
      const sameName = normalizeTitle(row.title) === title;
      if (entry.category === "holiday" && row.category === "holiday" && sameName) {
        return entry.day <= shiftDay(row.end, 1) && entry.end >= shiftDay(row.day, -1);
      }
      return entry.day === row.day && (sameName || entry.time === row.time && entry.time && similarTitle(entry.title, row.title));
    });
    if (related.length) return { status: related.length === 1 ? "changed" : "conflict", matches: related.slice(0, 6).map(sameTarget) };
    return { status: "new", matches: [] };
  }

  async function preview(text, owner) {
    const parsed = parsePortal(text);
    if (parsed.error) return parsed;
    try {
      const existing = await candidates(parsed.rows.flatMap(({ entry }) => entry ? [entry] : []));
      const seen = new Set();
      const rows = parsed.rows.map((row, index) => {
        if (!row.entry) return { ...row, index, status: "invalid" };
        const key = fingerprint(row.entry);
        const info = seen.has(key) ? { status: "duplicate", matches: [] } : classify(row.entry, existing);
        seen.add(key);
        return { ...row, index, ...info };
      });
      const now = Date.now();
      for (const [id, draft] of drafts) if (draft.expires <= now) drafts.delete(id);
      // One current preview per administrator keeps the uncommitted clipboard data bounded.
      for (const [id, draft] of drafts) if (draft.owner === owner) drafts.delete(id);
      const token = randomUUID();
      drafts.set(token, { owner, rows, expires: now + draftLifetime });
      return { token, rows };
    } catch (error) {
      return { error: error instanceof ImportError ? error.message : "Die Vorschau konnte nicht geprüft werden." };
    }
  }

  async function confirmImport({ token, choices, confirm }, member, authorized) {
    if (!batchId(token) || confirm !== true || !Array.isArray(choices) || choices.length > MAX_ROWS) return { error: "Bestätige die Auswahl vor dem Import." };
    const owner = member.userId;
    const draft = drafts.get(token);
    const filter = { _id: token, actor: owner };
    try {
      const completed = await batches.findOne(filter);
      if (completed) return { ...completed.result, replay: true };
      if (!draft || draft.owner !== owner || draft.expires <= Date.now()) return { error: "Die Vorschau ist nicht mehr gültig. Erstelle sie erneut." };
      const unique = new Set();
      const selected = choices.map((choice) => {
        if (!choice || !Number.isInteger(choice.index) || unique.has(choice.index)) throw new ImportError("Die Auswahl enthält einen ungültigen Eintrag.");
        unique.add(choice.index);
        const row = draft.rows[choice.index];
        if (!row?.entry || row.status === "duplicate" || !["create", "update"].includes(choice.action)) {
          throw new ImportError("Die Auswahl enthält einen ungültigen oder bereits vorhandenen Termin.");
        }
        const target = choice.action === "update" && row.matches.find(({ id, importable }) => id === choice.target && importable);
        if (choice.action === "update" && !target) throw new ImportError("Wähle den zu aktualisierenden Schülerportal-Termin.");
        const patch = choice.edits;
        if (patch != null && (typeof patch !== "object" || Array.isArray(patch))) throw new ImportError("Die Änderungen sind ungültig.");
        let entry = parseEvent({ ...row.entry, ...patch, visibility: "class" });
        if (!entry || [entry.title, entry.details, entry.location, entry.subject].some(unsafeContent)) throw new ImportError("Mindestens ein ausgewählter Termin ist ungültig.");
        if (target && entry.category === "holiday" && target.day <= shiftDay(entry.end, 1) && target.end >= shiftDay(entry.day, -1)) {
          const start = target.day < entry.day ? target.day : entry.day;
          const end = target.end > entry.end ? target.end : entry.end;
          entry = parseEvent({ ...entry, day: start, end });
          if (!entry) throw new ImportError("Der zusammengeführte Ferienzeitraum ist ungültig.");
        }
        return { row, target, entry, key: fingerprint(row.entry), finalKey: fingerprint(entry) };
      });
      const result = await db.getClient().withSession((session) => session.withTransaction(async () => {
        if (!authorized()) throw new ImportError("Deine Sitzung hat sich geändert.");
        const previous = await batches.findOne(filter, { session });
        if (previous) return { ...previous.result, replay: true };
        const current = await candidates(selected.flatMap(({ row, entry }) => [row.entry, entry]), session);
        const counts = { created: 0, updated: 0, duplicates: draft.rows.filter(({ status }) => status === "duplicate").length,
          invalid: draft.rows.filter(({ status }) => status === "invalid").length, omitted: 0, skipped: [] };
        counts.omitted = draft.rows.length - selected.length - counts.duplicates - counts.invalid;
        const now = new Date();
        for (const { row, target, entry, key, finalKey } of selected) {
          if (!authorized()) throw new ImportError("Deine Sitzung hat sich geändert.");
          const fresh = classify(row.entry, current);
          const collision = current.find((event) => event.sourceKeys?.includes(finalKey) || fingerprint(event) === finalKey);
          if ((!target && fresh.status === "duplicate") || (collision && String(collision._id) !== target?.id)) {
            counts.duplicates++;
            counts.skipped.push({ line: row.line, reason: "Bereits vorhanden." });
            continue;
          }
          if (target) {
            const saved = current.find(({ _id }) => String(_id) === target.id);
            if (!saved || saved.sourceType !== SOURCE || fingerprint(saved) !== target.signature ||
                String(saved.updatedAt || null) !== String(target.updatedAt)) {
              throw new ImportError("Ein zu aktualisierender Termin wurde inzwischen geändert. Erstelle eine neue Vorschau.");
            }
            const values = { ...entry, sourceType: SOURCE, sourceFingerprint: finalKey, importBatch: token,
              uncertainEnd: row.uncertainEnd, updatedAt: now };
            const keys = [...new Set([...(saved.sourceKeys || []), key, finalKey])];
            if (keys.length > 100) throw new ImportError("Dieser Termin besitzt zu viele gespeicherte Quellvarianten.");
            await events.updateOne({ _id: saved._id, sourceType: SOURCE, status: "confirmed" }, { $set: { ...values, sourceKeys: keys } }, { session });
            await recalculate({ ...saved, ...values }, session);
            Object.assign(saved, values, { sourceKeys: keys });
            counts.updated++;
          } else {
            if (row.status === "new" && fresh.status !== "new") throw new ImportError("Die Zuordnung hat sich geändert. Erstelle eine neue Vorschau.");
            const saved = { _id: new ObjectId(), ...entry, owner, status: "confirmed", sourceType: SOURCE, sourceFingerprint: finalKey,
              sourceKeys: [...new Set([key, finalKey])], importBatch: token, importedAt: now, updatedAt: now, uncertainEnd: row.uncertainEnd };
            await events.insertOne(saved, { session });
            current.push(saved);
            counts.created++;
          }
        }
        if (!authorized()) throw new ImportError("Deine Sitzung hat sich geändert.");
        await batches.insertOne({ ...filter, at: now, admin: member.username, result: counts }, { session });
        await audit.insertOne({ type: "calendar.import", actor: owner, target: token, at: now, status: "success",
          change: counts.created + " neu, " + counts.updated + " aktualisiert, " + counts.duplicates + " Duplikate" }, { session });
        return counts;
      }));
      drafts.delete(token);
      if (result.created || result.updated) changed();
      return result;
    } catch (error) {
      if (error.code === 11000) {
        const completed = await batches.findOne(filter).catch(() => null);
        if (completed) return { ...completed.result, replay: true };
        return { error: "Ein gleichzeitiger Import hat dieselben Termine geändert. Erstelle eine neue Vorschau." };
      }
      return { error: error instanceof ImportError ? error.message : "Der Import konnte nicht gespeichert werden. Prüfe den Verlauf oder bestätige dieselbe Vorschau erneut." };
    }
  }
  return {
    preview, confirmImport,
    history: async () => ({ batches: await batches.find({}, { projection: { actor: 0 } }).sort({ at: -1 }).limit(30).toArray() }),
    init: () => batches.createIndex({ at: -1 }),
  };
}
module.exports = { createSchoolImport };
