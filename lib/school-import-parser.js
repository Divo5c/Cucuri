const { createHash } = require("node:crypto");
const { validDay, shiftDay } = require("./berlin-calendar");
const { parseEvent } = require("./calendar-event");
const MAX_BYTES = 24 * 1024;
const MAX_ROWS = 160;
const SOURCE = "school_portal_manual";
const months = ["januar", "februar", "märz", "april", "mai", "juni", "juli", "august", "september", "oktober", "november", "dezember"];
const normalize = (text) => text.normalize("NFC").trim().replace(/\s+/gu, " ").toLocaleLowerCase("de");
const privacyTerms = /\b(?:absen[zt]\w*|abwesen\w*|krankmeld\w*|notenliste|zeugnisnoten?|einzelnote|personenbezogen\w*|schülernummer|privatnachricht\w*|schülerakte|e-?mail|handynummer)\b|[\p{L}\d._%+-]+@[\p{L}\d.-]+\.[\p{L}]{2,}/iu;
const foreignClass = /\b(?:klasse(?:n)?\s+)?(?:[5-9]|1[0-3])\s*[a-h]\b/giu;
function unsafeContent(text) {
  return privacyTerms.test(text) || /<\s*\/?\s*[a-z!][^>]*>/iu.test(text);
}

function decode(text) {
  const named = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " ", ndash: "–", mdash: "—",
    auml: "ä", ouml: "ö", uuml: "ü", Auml: "Ä", Ouml: "Ö", Uuml: "Ü", szlig: "ß" };
  return text.replace(/&(#x[\da-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (whole, entity) => {
    if (entity[0] !== "#") return Object.hasOwn(named, entity) ? named[entity] : whole;
    const value = /^#x/i.test(entity) ? Number.parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    return value >= 32 && value <= 0x10ffff && !(value >= 0xd800 && value <= 0xdfff) ? String.fromCodePoint(value) : "";
  }).normalize("NFC").trim();
}

function dateHeading(text) {
  if (/^\d{4}-\d\d-\d\d$/.test(text)) return text;
  const numeric = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(text);
  if (numeric) return numeric[3] + "-" + numeric[2].padStart(2, "0") + "-" + numeric[1].padStart(2, "0");
  const words = /^(?:(?:Montag|Dienstag|Mittwoch|Donnerstag|Freitag|Samstag|Sonntag),?\s+)?(\d{1,2})\.\s*([a-zä]+)\s+(\d{4})$/iu.exec(text);
  if (!words) return "";
  const month = months.indexOf(words[2].toLocaleLowerCase("de").replace("maerz", "märz")) + 1;
  return words[3] + "-" + String(month).padStart(2, "0") + "-" + words[1].padStart(2, "0");
}

function cells(raw) {
  if (raw.startsWith("|") || /(?<!\\)\|/.test(raw)) return raw.replace(/^\||(?<!\\)\|$/g, "")
    .split(/(?<!\\)\|/).map((cell) => decode(cell.replace(/\\\|/g, "|")));
  if (raw.includes("\t")) return raw.split("\t").map(decode);
  const text = decode(raw);
  if (dateHeading(text)) return [text];
  const plain = /^((?:ganzt(?:ä|ae)gig)|(?:\d{1,2}:\d\d(?:\s*(?:[-‐‑‒–—−]|bis)\s*\d{1,2}:\d\d)?))(?:\s+)(.+)$/iu.exec(text);
  return plain ? plain.slice(1) : text.split(/\s{2,}/);
}

function categoryFor(title) {
  if (/\b(?:ferien|feiertag)\b|ferien(?:\s|$)/iu.test(title)) return "holiday";
  if (/\b(?:schulaufgabe|klassenarbeit|großer leistungsnachweis)\b/iu.test(title)) return "exam";
  if (/\b(?:test|kurzarbeit|kleiner leistungsnachweis|stegreifaufgabe)\b/iu.test(title)) return "test";
  if (/\bhausaufgaben?\b/iu.test(title)) return "homework";
  if (/\b(?:unterrichtsschluss|kurzstundenplan|lehrerkonferenz|unterricht entfällt)\b/iu.test(title)) return "organization";
  if (/theater|konzert|basar|gottesdienst|ausflug|projekttag/iu.test(title)) return "event";
  return "other";
}
const eventText = (event) => [event.title, event.details, event.location, event.subject].filter(Boolean).join(" ");
function prepared(input, line, warnings = []) {
  const entry = parseEvent({ ...input, visibility: "class" });
  if (!entry) return { line, error: "Titel, Kategorie, Datum oder Uhrzeit sind ungültig." };
  if (unsafeContent(eventText(entry))) return { line, error: "Diese Zeile enthält möglicherweise personenbezogene Angaben oder HTML." };
  if (entry.category === "other") warnings.push("Kategorie bitte prüfen.");
  if ([...entry.title.matchAll(foreignClass)].some(([label]) => label.replace(/klasse[n]?\s*|\s/gi, "").toLowerCase() !== "8c")) {
    warnings.push("Möglicher Bezug zu einer anderen Klasse.");
  }
  return { line, entry, warnings, uncertainEnd: input.uncertainEnd === true && entry.category === "holiday" && entry.allDay };
}

function parsePortal(text) {
  if (typeof text !== "string" || Buffer.byteLength(text) > MAX_BYTES) return { error: "Der Importtext darf höchstens 24 KiB enthalten." };
  const trimmed = text.replace(/^\uFEFF/, "").trim();
  if (!trimmed) return { error: "Füge eine Terminliste oder JSON-Datei ein." };
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    let source;
    try { source = JSON.parse(trimmed); } catch { return { error: "Die JSON-Datei ist ungültig." }; }
    if (source?.version !== 1 || source.sourceType !== SOURCE || (source.timezone != null && source.timezone !== "Europe/Berlin") ||
      !Array.isArray(source.events) || !source.events.length ||
      source.events.length > MAX_ROWS) return { error: "Erwartet wird das Schülerportal-Importformat Version 1 mit bis zu 160 Terminen." };
    return { rows: source.events.map((row, i) => row && typeof row === "object" ? prepared(row, i + 1) : { line: i + 1, error: "Ungültiger Eintrag." }) };
  }
  const lines = trimmed.split(/\r?\n/);
  if (lines.length > MAX_ROWS * 3) return { error: "Diese Liste enthält zu viele Zeilen." };
  const rows = [];
  let day = "", lastHeading = "";
  for (const [index, raw] of lines.entries()) {
    if (!raw.trim()) continue;
    const [first = "", title = "", ...rest] = cells(raw.trim()).map((value) => value.replace(/^[*]{1,2}|[*]{1,2}$/g, "").trim());
    if (!first && !title && !rest.some(Boolean)) continue;
    if (/^:?-{2,}:?$/.test(first) || /^(?:uhrzeit|zeit|datum)$/i.test(first) && /^(?:ereignis|termin|titel|beschreibung)$/i.test(title)) continue;
    const heading = dateHeading(first);
    if (heading && !title) {
      day = validDay(heading) ? heading : "";
      if (day) lastHeading = day;
      else rows.push({ line: index + 1, error: "Ungültiges Kalenderdatum." });
      continue;
    }
    const allDay = /^ganzt(?:ä|ae)gig$/iu.test(first);
    const times = /^(\d{1,2}:\d\d)(?:\s*(?:[-‐‑‒–—−]|bis)\s*(\d{1,2}:\d\d))?$/iu.exec(first);
    if (!day || !title || (!allDay && !times)) {
      rows.push({ line: index + 1, error: "Datum, Uhrzeit oder Ereignis konnten nicht eindeutig erkannt werden." });
      continue;
    }
    const time = times ? times[1].padStart(5, "0") : "";
    const endTime = times?.[2]?.padStart(5, "0") || "";
    const overnight = endTime && endTime < time;
    const warnings = overnight ? ["Der Zeitbereich reicht über Mitternacht."] : [];
    rows.push(prepared({ title, day, end: overnight ? shiftDay(day, 1) : day, time, endTime, allDay,
      category: categoryFor(title), details: rest.filter(Boolean).join("\n") }, index + 1, warnings));
  }
  if (!rows.length || rows.length > MAX_ROWS) return { error: "Die Liste muss 1 bis 160 Termine enthalten." };
  const merged = [], holidays = new Map();
  for (const row of rows) {
    const entry = row.entry;
    if (entry?.allDay && entry.category === "holiday") {
      const key = normalize(entry.title) + "\n" + normalize(entry.details);
      const previous = holidays.get(key);
      if (previous && shiftDay(previous.entry.end, 1) === entry.day) {
        previous.entry.end = entry.end;
        previous.lastLine = row.line;
        continue;
      }
      holidays.set(key, row);
    }
    merged.push(row);
  }
  for (const row of holidays.values()) {
    if (row.lastLine) row.warnings.push("Aufeinanderfolgende Ferientage wurden zusammengefasst.");
    if (row.entry.end === lastHeading) {
      row.uncertainEnd = true;
      row.warnings.push("Die Liste endet hier. Das tatsächliche Ferienende kann später liegen.");
    }
  }
  return { rows: merged };
}

function fingerprint(entry) {
  const key = [normalize(entry.title), entry.day, entry.end, entry.time, entry.endTime || ""];
  return createHash("sha256").update(JSON.stringify(key)).digest("hex");
}
function similarTitle(left, right) {
  const words = (value) => new Set(normalize(value).match(/[\p{L}\p{N}]{3,}/gu) || []);
  const a = words(left), b = words(right);
  return a.size > 0 && b.size > 0 && [...a].filter((word) => b.has(word)).length / Math.max(a.size, b.size) >= .5;
}
module.exports = { parsePortal, fingerprint, similarTitle, unsafeContent, MAX_BYTES, MAX_ROWS, SOURCE };
