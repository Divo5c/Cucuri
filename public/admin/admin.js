"use strict";

const categories = [
  ["overview", "Übersicht", "◈", "Die Community und ihre Dienste im Überblick."],
  ["users", "Benutzer", "♙", "Konten suchen, Sitzungen beenden und Sperren verwalten."],
  ["chat", "Chat", "▤", "Verlauf, Chatregeln, Ankündigungen und Meldungen."],
  ["voice", "Voice", "◉", "Räume, Zugang und aktuelle Teilnehmer."],
  ["levels", "Level", "✧", "XP und Level für einzelne Konten verwalten."],
  ["poll", "Jugendwort", "◇", "Abstimmungsstatus, Archiv und zukünftige Events."],
  ["system", "System", "⚙", "Betrieb, Registrierung und Einladungen."],
  ["audit", "Admin-Protokoll", "≡", "Administrative Aktionen und ihre Ergebnisse."],
];
const $ = (id) => document.getElementById(id);
const view = $("view");
const nav = $("categories");
const mobile = $("mobileCategory");
const dialog = $("actionDialog");
const form = $("actionForm");
const number = (value) => new Intl.NumberFormat("de-DE").format(value);
const date = (value) => value ? new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Berlin" }).format(new Date(value)) : "—";
const normalized = (value) => String(value ?? "").toLocaleLowerCase("de");
const cache = { section: "overview", user: null, level: null, state: null };
let requestInFlight;
let currentAction;
let pollTimer;
let notificationTimer;

function node(tag, value = "", className = "") {
  const element = document.createElement(tag);
  if (value) element.textContent = value;
  if (className) element.className = className;
  return element;
}
function button(label, handler, className = "ghost") {
  const element = node("button", label, className);
  element.type = "button";
  element.addEventListener("click", handler);
  return element;
}
function wrap(className, ...children) {
  const element = node("div", "", className);
  element.append(...children);
  return element;
}
const buttons = (...children) => wrap("buttons", ...children);
const badge = (label, style = "") => node("span", label, "status " + style);
const quiet = (value) => node("p", value, "muted");

function card(title, ...children) {
  const section = node("section", "", "card");
  section.append(wrap("card-title", node("h2", title)), ...children);
  return section;
}
function row(title, meta, ...actions) {
  const content = wrap("item activity", wrap("", node("strong", title), meta ? node("p", meta, "muted") : node("span")));
  if (actions.length) content.append(buttons(...actions));
  return content;
}
function rows(items, empty) {
  return wrap("rows", ...(items.length ? items : [node("p", empty, "empty")]));
}
function filtered(label, data, match, render, empty, filters = [], compare) {
  const search = field("search", label, { type: "search" });
  const list = wrap("rows");
  const controls = [search, ...filters];
  const redraw = () => {
    const values = filters.map((element) => element.control.value);
    const matches = data.filter((entry) => match(entry, normalized(search.control.value), values));
    if (compare) matches.sort((a, b) => compare(a, b, values));
    list.replaceChildren(...(matches.length ? matches.map(render) : [node("p", empty, "empty")]));
  };
  for (const control of controls) control.addEventListener("input", redraw);
  redraw();
  return wrap("", wrap("toolbar", ...controls), list);
}
function field(name, label, options = {}) {
  const wrapper = node("label", "", options.type === "checkbox" ? "check" : "");
  const input = node(options.options ? "select" : (options.type === "textarea" ? "textarea" : "input"));
  input.name = name;
  if (options.options) {
    for (const [value, caption] of options.options) input.append(new Option(caption, value));
  } else if (input.tagName === "INPUT") {
    input.type = options.type || "text";
  }
  if (options.type === "checkbox") {
    input.checked = options.value === true;
    wrapper.append(input, node("span", label));
  } else {
    if (options.value !== undefined) input.value = options.value;
    wrapper.append(node("span", label), input);
  }
  input.required = options.required === true;
  if (options.min !== undefined) input.min = options.min;
  if (options.max !== undefined) input.max = options.max;
  if (options.maxLength) input.maxLength = options.maxLength;
  return wrapper;
}
const textField = (name, label, value = "", maxLength = 240) => field(name, label, { value, maxLength, required: true });
const quantity = (name, label, value, min = 0, max = 1000000) => field(name, label, { type: "number", value, min, max, required: true });
const select = (name, label, options, value) => field(name, label, { options, value });
const check = (name, label, value = false) => field(name, label, { type: "checkbox", value });
const confirmField = () => field("confirm", "Ich bestätige diese Aktion.", { type: "checkbox", required: true });

function openAction(title, type, fixed, fields, submit = "Speichern") {
  currentAction = { type, fixed, fields };
  $("dialogTitle").textContent = title;
  $("actionFields").replaceChildren(...fields);
  $("actionError").textContent = "";
  $("submitAction").textContent = submit;
  dialog.showModal();
}
function notify(message) {
  const status = $("notification");
  status.textContent = message;
  status.hidden = false;
  clearTimeout(notificationTimer);
  notificationTimer = setTimeout(() => { status.hidden = true; }, 7000);
}
function requireLogin() {
  cache.state = null;
  clearInterval(pollTimer);
  if (dialog.open) dialog.close();
  view.replaceChildren(wrap("page-heading", node("h1", "Admin-Sitzung beendet"), quiet("Melde dich in Cucuri erneut an.")));
}
async function api(route, input) {
  const session = cucuriSession.load();
  if (!session) { requireLogin(); throw new Error("Anmeldung erforderlich."); }
  const config = { headers: { Authorization: "Bearer " + session.token }, cache: "no-store" };
  if (input) {
    config.method = "POST";
    config.headers["Content-Type"] = "application/json";
    config.body = JSON.stringify(input);
  }
  const response = await fetch("/api/admin/" + route, config);
  if (response.status === 401 || response.status === 403) requireLogin();
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Anfrage fehlgeschlagen.");
  return data;
}

$("cancel").addEventListener("click", () => dialog.close());
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!currentAction) return;
  const { type, fixed, fields } = currentAction;
  const payload = { type, ...fixed };
  for (const wrapper of fields) {
    const input = wrapper.control;
    if (!input) continue;
    payload[input.name] = input.type === "checkbox" ? input.checked : (input.type === "number" ? input.valueAsNumber : input.value);
    if (input.type === "datetime-local" && input.value) payload[input.name] = new Date(input.value).toISOString();
    if (input.name === "candidates") payload.candidates = input.value.split(/\r?\n/).map((part) => part.trim()).filter(Boolean);
  }
  const submit = $("submitAction");
  submit.disabled = true;
  $("actionError").textContent = "";
  try {
    const result = await api("actions", payload);
    dialog.close();
    notify(result.label);
    await refresh(true);
    if (result.data?.code) {
      currentAction = null;
      $("dialogTitle").textContent = "Einladungscode";
      $("actionFields").replaceChildren(quiet("Kopiere den Code jetzt. Er wird nur einmal angezeigt."), node("code", result.data.code, "code"));
      submit.hidden = true;
      dialog.showModal();
    }
  } catch (error) {
    $("actionError").textContent = error.message;
  } finally {
    submit.disabled = false;
  }
});
dialog.addEventListener("close", () => { $("submitAction").hidden = false; });

function overview(state) {
  const metrics = [
    ["Registrierte Konten", state.users.length], ["Angemeldete Konten", state.online.length],
    ["Voice-Teilnehmer", new Set(Object.values(state.voice).flat().map(({ id }) => id)).size],
    ["Gespeicherte Nachrichten", state.messageCount], ["Gesperrte Konten", state.users.filter((user) => user.blocked).length],
  ];
  const grid = wrap("grid metrics", ...metrics.map(([label, total]) => {
    const tile = wrap("card metric", node("p", label), node("strong", number(total)));
    return tile;
  }));
  const system = card("Server und Dienste", rows([
    row("Server", state.settings.maintenance ? "Wartungsmodus aktiv" : "Betriebsbereit", badge("Verfügbar", "good")),
    row("Datenbank", "MongoDB", badge("Verbunden", "good")),
    row("Serverlaufzeit", uptime(state.uptime)),
    row("Cucuri-Version", "v" + state.version),
    row("Jugendwort der 8c", state.poll.closed ? "Abgeschlossen" : "Abstimmung offen"),
  ], ""));
  return wrap("", grid, wrap("grid two-col", system, card("Letzte Aktionen",
    rows(state.recent.slice(0, 6).map(auditRow), "Bisher wurden keine Admin-Aktionen protokolliert."))));
}

function userTools(user) {
  const id = String(user._id);
  return buttons(
    ...(user.approvalPending ? [button("Konto freigeben", () => openAction("Klassenzugehörigkeit bestätigen",
      "user.approve", { id }, [confirmField()], "Freigeben"), "primary")] : []),
    button("Namen ändern", () => openAction("Benutzernamen ändern", "user.rename", { id },
      [textField("name", "Neuer Benutzername", user.username, 20), confirmField()])),
    button("Kontosperre verwalten", () => openAction("Kontosperre verwalten", "user.ban", { id }, [
      select("mode", "Sperre", [["temporary", "Vorübergehend"], ["permanent", "Dauerhaft"], ["off", "Aufheben"]]),
      quantity("minutes", "Dauer bei vorübergehender Sperre in Minuten", 60, 1, 10080),
      field("reason", "Sperrgrund", { type: "textarea", value: user.banReason || "", maxLength: 240 }), confirmField(),
    ])),
    button("Sitzungen beenden", () => openAction("Aktive Sitzungen beenden", "user.revoke", { id }, [confirmField()], "Beenden")),
    button("Account löschen", () => openAction("Account endgültig löschen", "user.delete", { id },
      [textField("name", "Zur Bestätigung „" + user.username + "“ eingeben"), confirmField()], "Endgültig löschen"), "danger-button"),
  );
}
function xpTools(user) {
  const id = String(user._id);
  const options = [["add", "XP hinzufügen"], ["remove", "XP abziehen"], ["set", "XP setzen"], ["level", "Level setzen"]];
  return buttons(button("XP oder Level bearbeiten", () => openAction("Fortschritt von " + user.username, "user.xp", { id },
    [select("action", "Aktion", options), quantity("amount", "XP-Betrag oder Ziellevel", 0), confirmField()]), "primary"));
}
function userDirectory(state, levels) {
  const selection = levels ? "level" : "user";
  const details = wrap("");
  function show(user) {
    cache[selection] = String(user._id);
    details.replaceChildren(card(user.username,
      quiet(number(user.xp) + " XP · Level " + user.level),
      rows([
        row("Kontostatus", user.approvalPending ? "Wartet auf Freigabe" : user.blocked ? "Gesperrt" : "Aktiv",
          ...(user.admin ? [badge("Admin", "warn")] : [])),
        row("Präsenz", user.online ? "Online" : "Offline"),
        ...(user.banReason ? [row("Sperrgrund", user.banReason)] : []),
        ...(user.chatExcluded ? [row("Schreibsperre", date(user.chatBlockedUntil))] : []),
        ...(user.voiceExcluded ? [row("Voice-Sperre", date(user.voiceBlockedUntil))] : []),
      ], ""), xpTools(user), ...(!levels && !user.admin ? [userTools(user)] : [])));
  }
  details.append(card("Kontodetails", quiet("Wähle ein Konto aus der Liste.")));
  const selected = state.users.find((user) => String(user._id) === cache[selection]);
  if (selected) show(selected);
  const filter = select("status", "Status", [["all", "Alle"], ["pending", "Wartet auf Freigabe"],
    ["online", "Online"], ["offline", "Offline"], ["blocked", "Gesperrt"]]);
  const sort = select("order", "Sortierung", [["name", "Name"], ["xp", "XP absteigend"]]);
  const list = filtered("Benutzernamen suchen", state.users, (user, search, [status]) =>
    normalized(user.username).includes(search) && (status === "all" || (status === "pending" && user.approvalPending) || (status === "online" && user.online) ||
      (status === "offline" && !user.online) || (status === "blocked" && user.blocked)),
  (user) => wrap("item row", wrap("", node("span", user.avatar || user.username[0], "avatar"), node("strong", user.username)),
    node("small", number(user.xp) + " XP · Level " + user.level), badge(user.approvalPending ? "Freigabe ausstehend" : user.blocked ? "Gesperrt" : user.online ? "Online" : "Offline",
      user.blocked ? "danger" : user.online ? "good" : ""), button("Auswählen", () => show(user))),
  "Keine passenden Konten.", [filter, sort], (a, b, [, by]) => by === "xp" ? b.xp - a.xp : a.username.localeCompare(b.username, "de"));
  return wrap("grid two-col", card(levels ? "XP-Konten" : "Benutzerliste", list), wrap("", details, ...(levels ? [
    card("XP-Regeln", rows([
      row("Online", "1 XP pro voller Minute"), row("Chat", "3 XP pro angenommener Nachricht, einmal je 60 Sekunden"),
      row("Voice", "2 zusätzliche XP je voller Minute mit mindestens zwei angemeldeten Konten"),
      row("Levelkurve", "1 + abrunden(Gesamt-XP / 150)"), row("Offline", "Keine XP"),
    ], "")),
  ] : [])));
}

function chat(state) {
  const { chatLocked, slowSeconds } = state.settings;
  const settings = card("Chatregeln",
    quiet((chatLocked ? "Chat gesperrt" : "Chat geöffnet") + " · " + (slowSeconds ? "Slowmode " + slowSeconds + " s" : "Slowmode aus")),
    buttons(button("Regeln ändern", () => openAction("Chatregeln ändern", "chat.settings", {},
      [quantity("seconds", "Sekunden pro Nachricht (0 = aus)", slowSeconds, 0, 300), check("locked", "Chat für Mitglieder sperren", chatLocked)])),
    button("Schreibsperre", () => openAction("Schreibsperre verwalten", "chat.mute", {}, [
      select("id", "Konto", state.users.filter((user) => !user.admin).map((user) => [String(user._id), user.username])),
      quantity("minutes", "Minuten (0 = aufheben)", 15, 0, 10080), confirmField(),
    ])),
    button("Ankündigung", () => openAction("Offizielle Ankündigung", "chat.announce", {},
      [field("text", "Nachricht an die Community", { type: "textarea", required: true, maxLength: 500 })], "Veröffentlichen"), "primary")));
  const reports = card("Meldungen",
    rows(state.reports.map((report) => {
      const message = state.messages.find((entry) => String(entry._id) === report.messageId);
      const context = report.kind === "screen" ? " · Bildschirmfreigabe" : report.kind === "game" ?
        " · Spielmeldung" + (report.excerpt ? " · „" + report.excerpt + "“" : "") :
        message?.msg ? " · „" + message.msg + "“" : " · Nachricht nicht mehr im Verlauf";
      return row(report.username, date(report.at) + " · " + report.reason + context,
        ...(report.status === "open" ? [
          button("Bearbeitet", () => openAction("Meldung abschließen", "report.resolve", { id: String(report._id), status: "reviewed" }, [confirmField()])),
          button("Verwerfen", () => openAction("Meldung verwerfen", "report.resolve", { id: String(report._id), status: "dismissed" }, [confirmField()])),
        ] : [badge(report.status === "reviewed" ? "Bearbeitet" : "Verworfen")]));
    }), "Keine Meldungen vorhanden."));
  const messages = filtered("Nachricht oder Benutzer suchen", state.messages, (item, needle) =>
    normalized([item.username, item.msg, item.kind].join(" ")).includes(needle), (item) => {
    const entry = row(item.msg || (item.kind === "levelUp" ? "Levelaufstieg" : "Systemmeldung"),
      (item.kind === "announcement" ? "Ankündigung" : item.username || "System") + " · " + (item.timestamp || "—"),
      ...(state.settings.features?.chat ? [button(item.pinnedAt ? "Pin entfernen" : "Anpinnen", () => openAction(
        "Chat-Pin ändern", "chat.pin", { id: String(item._id), pinned: !item.pinnedAt }, []))] : []),
      button("Löschen", () => openAction("Nachricht löschen", "chat.delete", { id: String(item._id) }, [confirmField()], "Löschen"), "danger-button"));
    if (item.kind === "announcement") entry.classList.add("announcement");
    return entry;
  }, "Keine Nachrichten gefunden.");
  return wrap("grid two-col", card("Gespeicherter Verlauf", messages,
    button("Gesamten Chat löschen", () => openAction("Gesamten Chat löschen", "chat.clear", {},
      [textField("phrase", "CHAT LÖSCHEN eingeben"), confirmField()], "Verlauf löschen"), "danger-button")),
  wrap("grid", settings, reports));
}

function voice(state) {
  const roomCards = state.rooms.map((room) => {
    const id = String(room._id);
    const stream = state.screens?.[id];
    return card(room.name,
      quiet((room.isDefault ? "Standardlobby · " : "") + (room.locked ? "Gesperrt" : "Offen") + " · " + room.participants.length + " Teilnehmende"),
      ...(stream ? [row("Bildschirmfreigabe · " + stream.username, "",
        button("Freigabe beenden", () => openAction("Bildschirmfreigabe beenden", "voice.stopScreen",
          { id, streamId: stream.id }, [confirmField()], "Beenden"), "danger-button"))] : []),
      rows(room.participants.map((person) => row(person.username, "",
        ...(!state.users.some((user) => user.admin && String(user._id) === person.id) ? [
          button("Entfernen", () => openAction("Teilnahme beenden", "voice.kick", { id: person.id, roomId: id }, [confirmField()], "Entfernen")),
        ] : []))), "Der Raum ist leer."),
      buttons(button("Umbenennen", () => openAction("Voice-Raum umbenennen", "voice.rename", { id }, [textField("name", "Raumname", room.name, 50)])),
        button(room.soundboardDisabled ? "Soundboard freigeben" : "Soundboard sperren", () => openAction("Soundboard im Raum ändern",
          "voice.soundboard", { id, scope: "room", enabled: Boolean(room.soundboardDisabled) }, [confirmField()])),
        button(room.locked ? "Entsperren" : "Sperren", () => openAction("Raumzugang ändern", "voice.lock", { id, locked: !room.locked }, [confirmField()])),
        ...(!room.isDefault ? [button("Löschen", () => openAction("Voice-Raum löschen", "voice.delete", { id }, [confirmField()], "Löschen"), "danger-button")] : [])));
  });
  return wrap("grid two-col", wrap("grid", ...roomCards), card("Voice-Verwaltung",
    buttons(button("Raum erstellen", () => openAction("Voice-Raum erstellen", "voice.create", {},
      [textField("name", "Raumname", "", 50)]), "primary"),
    button("Soundboard für Konto", () => openAction("Soundboard-Berechtigung ändern", "voice.soundboard", { scope: "user" }, [
      select("id", "Konto", state.users.map((user) => [String(user._id), user.username + (user.soundboardDisabled ? " (gesperrt)" : "")])),
      check("enabled", "Soundboard erlauben", true), confirmField(),
    ])),
    button("Voice-Sperre", () => openAction("Voice-Sperre verwalten", "voice.exclude", {}, [
      select("id", "Konto", state.users.filter((user) => !user.admin).map((user) => [String(user._id), user.username])),
      quantity("minutes", "Minuten (0 = aufheben)", 15, 0, 10080), confirmField(),
    ])))));
}

const localInputDate = (value) => {
  if (!value) return "";
  const time = new Date(value);
  return new Date(time.getTime() - time.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
function countdown(deadline) {
  const seconds = Math.max(0, Math.ceil((new Date(deadline) - Date.now()) / 1000));
  return [Math.floor(seconds / 86400) + " T", Math.floor(seconds / 3600) % 24 + " Std.", Math.floor(seconds / 60) % 60 + " Min.", seconds % 60 + " Sek."].join(" · ");
}
function poll(state) {
  const info = state.poll;
  function draft(existing) {
    openAction(existing ? "Abstimmungsentwurf ändern" : "Abstimmungsentwurf erstellen", "poll.draft",
      existing ? { id: String(existing._id) } : {}, [
        textField("title", "Titel", existing?.title || "", 80),
        field("opensAt", "Startzeit (Gerätezeit)", { type: "datetime-local", required: true, value: localInputDate(existing?.opensAt) }),
        field("closesAt", "Endzeit (Gerätezeit)", { type: "datetime-local", required: true, value: localInputDate(existing?.closesAt) }),
        field("candidates", "Kandidaten, ein Wort pro Zeile", { type: "textarea", required: true, value: existing?.candidates.join("\n") }),
        ...(existing ? [confirmField()] : []),
      ]);
  }
  const clock = quiet(!info.published ? "Wartet auf Freigabe" : info.closed ? "Abgeschlossen" : countdown(info.closesAt));
  if (info.published) clock.id = "pollClock";
  return wrap("grid two-col",
    card(info.title, clock,
      ...(info.published ? [row("Frist", date(info.closesAt) + " Uhr · Europe/Berlin")] : state.allowOfficialPollStart ? [
        button("Abstimmung starten", () => openAction("Jugendwort der 8c verbindlich starten", "poll.startClassVote", {},
          [quiet("Der Start gilt sofort und für sieben Tage."), confirmField()], "Verbindlich starten"), "primary"),
      ] : [quiet("Der Start der offiziellen Abstimmung ist im Staging gesperrt.")]),
      rows(info.result ? info.result.standings.map(({ name, votes, percent }) => row(name, votes + " Stimmen · " + percent + " %")) :
        info.candidates.map(({ name }) => row(name)), ""),
      ...(info.result ? [quiet(info.result.winners.length
        ? "Gewinner: " + info.candidates.filter((candidate) => info.result.winners.includes(candidate.id)).map(({ name }) => name).join(", ")
        : "Keine Stimmen abgegeben.")] : [quiet("Das offizielle Ergebnis wird nach Fristende angezeigt.")])),
    wrap("grid",
      card("Archiv der 7c", row(info.archive.name, info.archive.votes + " Stimmen")),
      card("Künftige Abstimmungsevents", rows(state.drafts.map((item) => row(item.title, date(item.opensAt) + " bis " + date(item.closesAt),
        ...(item.status === "published" ? [badge("Veröffentlicht", "good"),
          button("Abstimmung öffnen", () => { location.assign("/Jugendwort/?event=" + item._id); })] : [
          button("Bearbeiten", () => draft(item)),
          button("Veröffentlichen", () => openAction("Abstimmung veröffentlichen", "poll.publish",
            { id: String(item._id) }, [quiet("Frist und Kandidaten bleiben nach dem Veröffentlichen verbindlich."), confirmField()], "Veröffentlichen"), "primary"),
          button("Löschen", () => openAction("Entwurf löschen", "poll.removeDraft", { id: String(item._id) },
            [confirmField()], "Löschen"), "danger-button"),
        ]))), "Keine zukünftigen Entwürfe."),
      button("Entwurf erstellen", () => draft(), "primary"))));
}

function uptime(seconds) {
  return Math.floor(seconds / 86400) + " T · " + (Math.floor(seconds / 3600) % 24) + " Std. · " + (Math.floor(seconds / 60) % 60) + " Min.";
}
function system(state) {
  const settings = state.settings;
  const registration = { open: "Offene Registrierung", closed: "Geschlossen", invite: "Nur mit Einladung", approval: "Manuelle Kontofreigabe" };
  const features = { chat: "Chat-Erweiterungen", search: "Chat-Suche", notifications: "Benachrichtigungen", calendar: "Kalender",
    games: "Multiplayer-Spiele", soundboard: "Soundboard" };
  const categories = [["exam", "Schulaufgabe"], ["test", "Test"], ["homework", "Hausaufgabe"], ["holiday", "Ferien"],
    ["event", "Schulveranstaltung"], ["other", "Sonstiges"]];
  const calendars = (state.calendar || []).map((event) => {
    const id = String(event._id);
    const changeCalendar = (action, label) => openAction(label, "calendar.moderate", { id, action }, [confirmField()]);
    return row(event.title, event.day + " · " + (event.status === "pending" ? "Vorschlag" : "Bestätigt"),
      ...(event.status === "pending" ? [
        button("Bestätigen", () => changeCalendar("approve", "Termin bestätigen")),
        button("Ablehnen", () => changeCalendar("reject", "Vorschlag ablehnen")),
      ] : []),
      button("Bearbeiten", () => openAction("Termin bearbeiten", "calendar.moderate", { id, action: "edit" }, [
        field("title", "Titel", { value: event.title, required: true, maxLength: 80 }),
        select("category", "Kategorie", categories, event.category),
        field("day", "Datum", { type: "date", value: event.day, required: true }),
        field("end", "Enddatum", { type: "date", value: event.end }),
        field("time", "Uhrzeit", { type: "time", value: event.time }),
        field("subject", "Schulfach", { value: event.subject, maxLength: 40 }),
        field("details", "Beschreibung", { type: "textarea", value: event.details, maxLength: 500 }), confirmField(),
      ])),
      button("Entfernen", () => changeCalendar("remove", "Termin entfernen"), "danger-button"));
  });
  return wrap("grid two-col", wrap("grid",
    card("Community-Funktionen", rows(Object.entries(features).map(([feature, label]) => {
      const enabled = settings.features?.[feature] !== false;
      return row(label, enabled ? "Aktiv" : "Deaktiviert", button(enabled ? "Deaktivieren" : "Aktivieren",
        () => openAction(label, "system.feature", { feature, enabled: !enabled }, [confirmField()])));
    }))),
    card("Kalenderfreigaben", rows(calendars, "Keine offenen Vorschläge oder aktuellen Termine.")),
    card("Wartungsmodus", row(settings.maintenance ? "Aktiv" : "Ausgeschaltet", settings.message),
      button("Wartung einstellen", () => openAction("Wartungsmodus einstellen", "system.maintenance", {},
        [check("enabled", "Wartungsmodus aktiv", settings.maintenance),
          field("message", "Wartungsnachricht", { type: "textarea", value: settings.message, maxLength: 280 }),
          field("endsAt", "Voraussichtliches Ende (Gerätezeit)", { type: "datetime-local", value: localInputDate(settings.endsAt) }), confirmField()]), "primary")),
    card("Registrierung", row(registration[settings.registration], "Bestehende Konten können sich außerhalb einer Wartung weiterhin anmelden."),
      buttons(button("Zugang einstellen", () => openAction("Registrierung einstellen", "system.registration", {},
        [select("mode", "Zugangsmodus", state.registrationModes.map((mode) => [mode, registration[mode]]),
          settings.registration), confirmField()])),
      ...(state.registrationModes.includes("invite") ? [button("Einladung erstellen",
        () => openAction("Einmalige Einladung erstellen", "invite.create", {}, [], "Code erzeugen"))] : [])),
      rows(state.invites.map((invite) => row("Einladung", date(invite.createdAt),
        ...(invite.status === "open" ? [button("Widerrufen", () => openAction("Einladung widerrufen", "invite.revoke",
          { id: String(invite._id) }, [confirmField()], "Widerrufen"))] : [badge(invite.status === "used" ? "Verwendet" : "Widerrufen")]))),
      "Keine Einladungen."))),
    wrap("grid",
      card("Spiellobbys", rows((state.games || []).map((game) => row(game.title, `${game.size}/${game.capacity} · ${game.phase}`,
        button("Beenden", () => openAction("Spiellobby beenden", "games.end", { id: game.id }, [confirmField()]), "danger-button"))), "Keine Spiellobbys.")),
      card("Systeminformationen", rows([
        row("Datenbank", "Verbunden"), row("Version", state.version), row("Laufzeit", uptime(state.uptime)),
        row("Aktive Verbindungen", number(state.connections)), row("Speicherverbrauch (RSS)", number(Math.round(state.memory / 1048576)) + " MiB"),
      ], "")),
      card("Technische Meldungen", rows(state.errors.map((error) => row(error.type, date(error.at) + " · " + error.code)), "Keine Fehler im aktuellen Prozess."))));
}

const auditLabels = {
  "user.rename": "Konto umbenannt", "user.ban": "Kontosperre", "user.revoke": "Sitzungen beendet",
  "user.delete": "Kontolöschung", "user.xp": "XP geändert", "chat.delete": "Nachricht gelöscht",
  "chat.clear": "Chat gelöscht", "chat.settings": "Chatregeln", "chat.mute": "Schreibsperre",
  "chat.announce": "Ankündigung", "report.resolve": "Meldung bearbeitet", "voice.create": "Raum erstellt",
  "voice.rename": "Raum umbenannt", "voice.lock": "Raumzugang", "voice.delete": "Raum gelöscht",
  "voice.kick": "Teilnahme beendet", "voice.exclude": "Voice-Sperre", "voice.stopScreen": "Bildschirmfreigabe beendet", "system.maintenance": "Wartung",
  "system.registration": "Registrierung", "invite.create": "Einladung erstellt", "invite.revoke": "Einladung widerrufen",
  "user.approve": "Konto freigegeben", "poll.startClassVote": "Jugendwort der 8c gestartet",
  "poll.draft": "Abstimmungsentwurf", "poll.removeDraft": "Entwurf gelöscht", "poll.publish": "Abstimmung veröffentlicht",
};
function auditRow(entry) {
  const status = entry.status === "success" ? ["Erfolgreich", "good"] :
    entry.status === "error" ? ["Fehler", "danger"] : ["Ausgang offen", "warn"];
  return row(auditLabels[entry.type] || entry.type,
    [date(entry.at), entry.change, entry.target, entry.reason].filter(Boolean).join(" · "), badge(...status));
}
function audit(state) {
  const search = field("query", "Aktion, Ziel oder Grund suchen", { type: "search", maxLength: 100 });
  const status = select("status", "Ergebnis", [["all", "Alle"], ["success", "Erfolgreich"], ["error", "Fehler"], ["pending", "Ausgang offen"]]);
  const kind = select("kind", "Bereich", [["all", "Alle"], ["user", "Konten / XP"], ["chat", "Chat"], ["voice", "Voice"], ["poll", "Jugendwort"], ["system", "System"], ["invite", "Einladungen"], ["report", "Meldungen"]]);
  const output = wrap("", rows(state.recent.slice(0, 50).map(auditRow), "Keine Einträge."));
  let version = 0;
  const load = async (before) => {
    const request = ++version;
    const params = new URLSearchParams({ query: search.control.value, status: status.control.value, kind: kind.control.value });
    if (before) params.set("before", before);
    try {
      const data = await api("audit?" + params);
      if (request !== version) return;
      output.replaceChildren(rows(data.items.map(auditRow), "Keine passenden Einträge."),
        buttons(...(before ? [button("Zum Anfang", () => load())] : []),
          ...(data.next ? [button("Ältere Einträge", () => load(data.next))] : [])));
    } catch (error) {
      if (request === version) output.replaceChildren(quiet(error.message));
    }
  };
  search.control.addEventListener("keydown", (event) => { if (event.key === "Enter") load(); });
  let debounce;
  search.control.addEventListener("input", () => { clearTimeout(debounce); debounce = setTimeout(() => load(), 250); });
  for (const control of [status, kind]) control.addEventListener("change", () => load());
  void load();
  return card("Protokollierte Aktionen", quiet("Aufbewahrung 90 Tage"), wrap("toolbar", search, status, kind), output);
}

const screens = { overview, users: (state) => userDirectory(state, false), levels: (state) => userDirectory(state, true), chat, voice, poll, system, audit };
function render() {
  const active = categories.find(([key]) => key === cache.section);
  if (!active || !cache.state) return;
  for (const item of nav.children) {
    if (item.dataset.key === active[0]) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  }
  mobile.value = active[0];
  $("breadcrumb").textContent = "Verwaltung / " + active[1];
  view.replaceChildren(wrap("page-heading", node("h1", active[1]), quiet(active[3])), screens[active[0]](cache.state));
  view.setAttribute("aria-busy", "false");
}
function choose(key) {
  if (!categories.some(([value]) => value === key)) return;
  cache.section = key;
  history.replaceState(null, "", "#" + key);
  render();
}
for (const [key, title, icon] of categories) {
  const item = button("", () => choose(key), "nav-item");
  const symbol = node("span", icon);
  symbol.setAttribute("aria-hidden", "true");
  item.append(symbol, node("strong", title));
  item.dataset.key = key;
  nav.append(item);
  mobile.append(new Option(title, key));
}
mobile.addEventListener("change", () => choose(mobile.value));
async function refresh(force = false) {
  if (requestInFlight) await requestInFlight.catch(() => {});
  requestInFlight = api("state");
  try {
    const next = await requestInFlight;
    const samePollState = cache.state?.poll.closed === next.poll.closed;
    cache.state = next;
    $("connection").textContent = "Server verbunden";
    $("connection").className = "status good";
    if ((force || cache.section === "overview" || (cache.section === "poll" && !samePollState)) && !dialog.open) render();
  } catch (error) {
    $("connection").textContent = "Serverstatus offen";
    $("connection").className = "status danger";
    if (force) notify(error.message);
  } finally {
    requestInFlight = undefined;
  }
}
$("refresh").addEventListener("click", () => refresh(true));
choose(location.hash.slice(1) || "overview");
refresh(true);
pollTimer = setInterval(() => { if (!document.hidden) refresh(); }, 12000);
setInterval(() => {
  const label = $("pollClock");
  if (label && cache.state && !cache.state.poll.closed) label.textContent = countdown(cache.state.poll.closesAt);
}, 1000);
