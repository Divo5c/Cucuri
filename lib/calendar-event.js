const { validDay, shiftDay, berlinTime } = require("./berlin-calendar");

const CATEGORIES = ["exam", "test", "homework", "holiday", "event", "organization", "other"];
const REMINDERS = ["start", "15m", "1h", "1d", "3d", "1w"];
const ALL_DAY_REMINDER = "08:00";
function field(value, max) {
  return typeof value === "string" && value.trim().length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(value) ? value.trim() : null;
}
function parseEvent(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { day, time = "", endTime = "", category, subject = "", details = "", location = "", visibility = "class" } = value;
  const end = value.end === "" || value.end === undefined ? day : value.end;
  const title = field(value.title, 180);
  const description = field(details, 1000), room = field(location, 120), course = field(subject, 40);
  if (!title || !CATEGORIES.includes(category) || !validDay(day) || !validDay(end) || day > end ||
      day < "2000-01-02" || end > "2099-12-31" || end > shiftDay(day, 370) ||
      !["class", "private"].includes(visibility) || typeof time !== "string" || typeof endTime !== "string" ||
      description == null || room == null || course == null) return null;
  const allDay = value.allDay === undefined ? !time : value.allDay;
  if (typeof allDay !== "boolean" || (allDay && (time || endTime))) return null;
  if (!allDay) {
    const start = berlinTime(day, time);
    const stop = endTime && berlinTime(end, endTime);
    if (!start || (endTime && (!stop || stop <= start))) return null;
  }
  return { title, day, end, time, endTime, allDay, category, subject: course, details: description, location: room, visibility };
}

function reminderSchedule(event, offset) {
  const { day, end = day, time } = event;
  const allDay = event.allDay ?? !time;
  const localStart = allDay ? ALL_DAY_REMINDER : time;
  const expiresAt = berlinTime(shiftDay(end, 1));
  let due;
  if (offset === 0 || offset === 1) due = berlinTime(shiftDay(day, -offset), ALL_DAY_REMINDER);
  else if (["1d", "3d", "1w"].includes(offset)) {
    const days = { "1d": 1, "3d": 3, "1w": 7 }[offset];
    const previous = shiftDay(day, -days);
    due = berlinTime(previous, localStart) || berlinTime(previous, "03:" + localStart.slice(3));
  } else {
    const start = berlinTime(day, localStart);
    const minutes = { start: 0, "15m": 15, "1h": 60 }[offset];
    if (start && minutes !== undefined) due = new Date(+start - minutes * 60_000);
  }
  return due && expiresAt ? { day, due, expiresAt } : null;
}
module.exports = { CATEGORIES, REMINDERS, parseEvent, reminderSchedule };
