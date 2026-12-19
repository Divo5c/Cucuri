const assert = require("node:assert/strict");
const test = require("node:test");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { parsePortal, fingerprint, MAX_BYTES } = require("../lib/school-import-parser");
const { parseEvent, reminderSchedule } = require("../lib/calendar-event");
const { createSchoolImport } = require("../lib/school-import");

test("8E.4 Parser: deutsches Markdown, Zeiten, Ferien und personenbezogene Inhalte", () => {
  const { rows } = parsePortal([
    "| Uhrzeit | Ereignis |", "| --- | --- |", "| Dienstag, 15. Dezember 2026 | |",
    "| ganztägig | Unterrichtsschluss um 12:15 Uhr |",
    "| 19:30 | Theater &quot;A Christmas Carol&quot; |", "| 20:30&nbsp;–&nbsp;21:15 | Weihnachtskonzert |",
    "| 24. Dezember 2026 | |", "| ganztägig | Weihnachtsferien |",
    "| 25. Dezember 2026 | |", "| ganztägig | Weihnachtsferien |",
    "| 26. Dezember 2026 | |", "| ganztägig | Weihnachtsferien |",
  ].join("\n"));
  assert.equal(rows.length, 4);
  assert.deepEqual([rows[0].entry.time, rows[0].entry.allDay, rows[0].entry.category], ["", true, "organization"]);
  assert.equal(rows[1].entry.title, 'Theater "A Christmas Carol"');
  assert.equal(rows[1].entry.endTime, "");
  assert.equal(rows[2].entry.endTime, "21:15");
  assert.deepEqual([rows[3].entry.day, rows[3].entry.end, rows[3].uncertainEnd], ["2026-12-24", "2026-12-26", true]);
  const invalid = parsePortal("31. Februar 2027\n25:00 Ausflug\n15. Dezember 2026\n10:00 &lt;script&gt;Test&lt;/script&gt;\n11:00 Absenzen einzelner Personen").rows;
  assert.ok(invalid.every(({ error }) => error));
  assert.ok(parsePortal("a".repeat(MAX_BYTES + 1)).error);
  assert.ok(parsePortal(JSON.stringify({version: 1, sourceType: "school_portal_manual", timezone: "UTC", events: [{}]})).error);
});

test("8E.4 Parser: TSV, Klartext, Jahreswechsel und stabile Quellschlüssel", () => {
  const { rows } = parsePortal("Uhrzeit\tEreignis\n31.12.2026\t\n23:45 – 00:15\tProbe\n1. Januar 2027\n19:30    Konzert 8d\n2. Januar 2027\n19:30 Konzert 8d");
  assert.equal(rows.length, 3);
  assert.deepEqual([rows[0].entry.day, rows[0].entry.end, rows[0].entry.endTime], ["2026-12-31", "2027-01-01", "00:15"]);
  assert.ok(rows[1].warnings.some((text) => text.includes("anderen Klasse")));
  assert.notEqual(fingerprint(rows[1].entry), fingerprint(rows[2].entry));
  assert.equal(fingerprint(rows[1].entry), fingerprint({ ...rows[1].entry, title: " Konzert   8d " }));
  const file = readFileSync(path.join(__dirname, "fixtures/school-calendar.synthetic.json"), "utf8");
  const fixture = parsePortal(file).rows;
  assert.equal(fixture.length, 8);
  assert.equal(fixture.filter(({ entry }) => entry).length, 8);
  assert.equal(fixture.at(-1).entry.end, "2026-12-31");
});

test("8E.4 Berliner Terminmodell: Schaltjahr, Zeitwechsel und persönliche Vorlaufzeiten", () => {
  const base = { title: "Termin", category: "event", day: "2028-02-29", time: "09:30" };
  assert.equal(parseEvent(base).endTime, "");
  assert.equal(parseEvent({ ...base, day: "2027-02-29" }), null);
  assert.equal(parseEvent({ ...base, day: "2026-03-29", time: "02:30" }), null);
  const fall = parseEvent({ ...base, day: "2026-10-25", time: "02:30" });
  assert.equal(reminderSchedule(fall, "start").due.toISOString(), "2026-10-25T00:30:00.000Z");
  const spring = parseEvent({ ...base, day: "2026-03-30" });
  assert.equal(reminderSchedule(spring, "15m").due.toISOString(), "2026-03-30T07:15:00.000Z");
  assert.equal(reminderSchedule(spring, "3d").due.toISOString(), "2026-03-27T08:30:00.000Z");
  const full = parseEvent({ ...base, day: "2028-02-29", allDay: true, time: "" });
  assert.equal(reminderSchedule(full, "start").due.toISOString(), "2028-02-29T07:00:00.000Z");
  assert.equal(parseEvent({ ...base, endTime: "08:00" }), null);
  assert.equal(parseEvent({ ...base, end: "2028-03-01", endTime: "01:00" }).end, "2028-03-01");
});

test("8E.4 Importfehler: Vorschau bleibt nach fehlgeschlagenem Datenbankvorgang verwendbar", async () => {
  let wrote = false, changed = false;
  const batches = { findOne: async () => null };
  const db = { collection: () => batches,
    getClient: () => ({ withSession: async (run) => run({ withTransaction: async () => { throw new Error("synthetischer DB-Fehler"); } }) }) };
  const events = { find: () => ({ limit() { return this; }, maxTimeMS() { return this; }, async toArray() { return []; } }),
    insertOne: async () => { wrote = true; } };
  const service = createSchoolImport({ db, events, changed: () => { changed = true; }, recalculate() {} });
  const result = await service.preview("15. Dezember 2026\n19:30 Weihnachtskonzert", "synthetic");
  for (let n = 0; n < 2; n++) {
    const response = await service.confirmImport({ token: result.token, confirm: true, choices: [{ index: 0, action: "create" }] },
      { userId: "synthetic" }, () => true);
    assert.match(response.error, /nicht gespeichert/);
  }
  assert.equal(wrote, false);
  assert.equal(changed, false);
});
