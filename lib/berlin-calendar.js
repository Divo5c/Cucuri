const berlinDay = new Intl.DateTimeFormat("sv-SE", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "Europe/Berlin" });
const berlinClock = new Intl.DateTimeFormat("en-GB", { year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Europe/Berlin" });

function validDay(day) {
  if (typeof day !== "string" || !/^(?:1999|20\d\d|2100)-\d\d-\d\d$/.test(day)) return false;
  const date = new Date(day + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day;
}
function shiftDay(day, count) {
  return new Date(Date.parse(day + "T00:00:00Z") + count * 86_400_000).toISOString().slice(0, 10);
}
function berlinTime(day, time = "00:00") {
  if (!validDay(day) || typeof time !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  const desired = Date.parse(`${day}T${time}:00Z`);
  const same = (value) => {
    const parts = Object.fromEntries(berlinClock.formatToParts(value).map(({ type, value: part }) => [type, part]));
    return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}` === day + " " + time;
  };
  // Berlin uses offsets UTC+02 and UTC+01. The first occurrence wins when clocks repeat.
  return [2, 1].map((offset) => new Date(desired - offset * 3_600_000)).find(same) || null;
}
module.exports = { validDay, shiftDay, berlinTime, berlinDay };
