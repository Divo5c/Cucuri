function attachNotifications({ socket, activeUser, chat, play, navigate }) {
  const bell = document.getElementById("communityBell");
  const badge = bell.querySelector("span");
  const panel = document.getElementById("notificationsPanel");
  const backdrop = document.getElementById("notificationBackdrop");
  const find = (selector) => panel.querySelector(selector);
  const title = find("h2"), settingsButton = find(".notification-settings"), back = find(".notification-back");
  const toolbar = find(".notification-toolbar"), markAll = find(".notification-all"), tabs = [...panel.querySelectorAll("[role=tab]")];
  const scroll = find(".notification-scroll"), feed = find("#notificationFeed"), list = find(".notification-list");
  const status = find(".notification-status"), feedback = find(".notification-feedback"), more = find(".notification-next");
  const preferences = find(".notification-preferences");
  const mobile = matchMedia("(max-width: 640px), (max-height: 430px)");
  const relative = new Intl.RelativeTimeFormat("de-DE", { numeric: "auto" });
  const absolute = new Intl.DateTimeFormat("de-DE", { dateStyle: "long", timeStyle: "short", timeZone: "Europe/Berlin" });
  const dayFormat = new Intl.DateTimeFormat("de-DE", { day: "numeric", month: "long", timeZone: "UTC" });
  const categories = {
    reply: ["Antwort", "reply"], mention: ["Erwähnung", "mention"], gameInvite: ["Spieleinladung", "game"],
    calendarConfirmed: ["Termin bestätigt", "calendar"], calendarReminder: ["Kalendererinnerung", "calendar"],
    announcement: ["Community-Ankündigung", "megaphone"], levelUp: ["Levelaufstieg", "trophy"],
  };
  const games = { ttt: "Tic-Tac-Toe", four: "Vier gewinnt", ships: "Schiffe versenken", chess: "Schach", drawing: "Zeichnen & Raten" };
  const paths = {
    reply: "m10 17-6-5 6-5v4h5a5 5 0 0 1 5 5v2m-10-1v-3",
    mention: "M20 17a8 8 0 1 1 1-5v1a2 2 0 0 1-4 0v-4m0 3a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
    game: "M7 8h10a3 3 0 0 1 3 2l2 5a2 2 0 0 1-3 2l-3-2H8l-3 2a2 2 0 0 1-3-2l2-5a3 3 0 0 1 3-2Zm0 2v4m-2-2h4m6-1h.01m3 2h.01",
    calendar: "M5 6h14a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Zm-2 5h18M8 3v5m8-5v5m-8 7h3m3 0h2",
    megaphone: "M4 10v5h5l10 4V6L9 10Zm5 5 2 5m9-10a3 3 0 0 1 0 6",
    trophy: "M8 4h8v7a4 4 0 0 1-8 0Zm0 3H4v2a4 4 0 0 0 4 4m8-6h4v2a4 4 0 0 1-4 4m-4 2v5m-4 0h8",
    check: "m5 12 4 4L19 6", remove: "m6 6 12 12M18 6 6 18",
  };
  const preferenceGroups = [
    ["reply", "Antworten", ["reply"]], ["mention", "Erwähnungen", ["mention"]],
    ["gameInvite", "Spieleinladungen", ["gameInvite"]],
    ["calendar", "Kalenderbenachrichtigungen", ["calendarReminder", "calendarConfirmed"]],
    ["announcement", "Ankündigungen", ["announcement"]], ["system", "Optionale Systemmeldungen", ["levelUp"]],
    ["sound", "Benachrichtigungstöne"], ["quiet", "Ruhemodus"],
  ];
  let generation = 0, request = 0, refreshTimer, hasNew = false, unreadTab = false, settingsOpen = false;
  let unreadCount = 0, prefs, rows = [], cursor, limit = 20, feedScroll = 0, loadingMore = false;
  const pending = new Set();

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
  }
  function icon(name) {
    const namespace = "http://www.w3.org/2000/svg";
    const graphic = document.createElementNS(namespace, "svg");
    graphic.setAttribute("viewBox", "0 0 24 24");
    graphic.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(namespace, "path");
    path.setAttribute("d", paths[name]);
    graphic.append(path);
    return graphic;
  }
  function button(text, className, action) {
    const element = node("button", className, text);
    element.type = "button";
    element.addEventListener("click", action);
    return element;
  }
  function tell(message = "") {
    feedback.textContent = message;
    feedback.hidden = !message;
  }
  function badgeCount(count) {
    unreadCount = count;
    badge.textContent = count > 99 ? "99+" : String(count);
    badge.hidden = count === 0;
    bell.setAttribute("aria-label", count ? "Benachrichtigungen, " + count + " ungelesen" : "Benachrichtigungen");
    markAll.disabled = !count || pending.has("all");
  }
  function position() {
    if (panel.hidden) return;
    backdrop.hidden = !mobile.matches;
    panel.role = mobile.matches ? "dialog" : "region";
    if (mobile.matches) panel.setAttribute("aria-modal", "true");
    else {
      panel.removeAttribute("aria-modal");
      const anchor = bell.getBoundingClientRect();
      const bounds = document.documentElement.clientWidth;
      const width = Math.min(384, bounds - 24);
      const left = Math.max(12, Math.min(bounds - width - 12, (anchor.left + anchor.right - width) / 2));
      const top = Math.round(anchor.bottom + 9);
      panel.style.setProperty("--inbox-left", left + "px");
      panel.style.setProperty("--inbox-top", top + "px");
      panel.style.setProperty("--inbox-height", Math.max(0, innerHeight - top - 12) + "px");
    }
  }
  function open() {
    if (!activeUser() || bell.hidden) return;
    panel.hidden = false;
    bell.setAttribute("aria-expanded", "true");
    position();
    tell();
    if (settingsOpen) showSettings(false, false);
    else { scroll.scrollTop = feedScroll; void refresh(); }
    tabs[+unreadTab].focus({ preventScroll: true });
  }
  function close(focus = true) {
    if (panel.hidden) return;
    if (!settingsOpen) feedScroll = scroll.scrollTop;
    panel.hidden = backdrop.hidden = true;
    bell.setAttribute("aria-expanded", "false");
    if (focus && !bell.hidden && activeUser()) bell.focus({ preventScroll: true });
  }
  function time(at) {
    const when = new Date(at);
    const minutes = (+when - Date.now()) / 60_000;
    const [unit, scale] = Math.abs(minutes) < 60 ? ["minute", 1] : Math.abs(minutes) < 1440 ?
      ["hour", 60] : ["day", 1440];
    const label = node("time", "", Math.abs(minutes) < 1 ? "gerade eben" : relative.format(Math.round(minutes / scale), unit));
    label.dateTime = when.toISOString();
    label.title = absolute.format(when);
    return label;
  }
  function addExcerpt(target, text, isMention) {
    if (!isMention) { target.textContent = text; return; }
    let from = 0;
    for (const match of text.matchAll(/@[\p{L}\p{N}_-]{3,20}/gu)) {
      if (match[0].slice(1).toLowerCase() !== activeUser()?.toLowerCase()) continue;
      target.append(text.slice(from, match.index), node("mark", "", match[0]));
      from = match.index + match[0].length;
    }
    target.append(text.slice(from));
  }
  function labels(item) {
    const data = item.details || {};
    const [category] = categories[item.kind];
    if (item.kind === "gameInvite") {
      const inactive = { expired: "Die Einladung ist abgelaufen oder die Lobby wurde geschlossen.",
        accepted: "Einladung angenommen.", declined: "Einladung abgelehnt." };
      if (Object.hasOwn(inactive, data.invite)) return [category, inactive[data.invite]];
      const name = games[data.gameType] || "Spiel";
      const seats = data.capacity ? " · " + data.seats + "/" + data.capacity + " Plätze belegt" : "";
      const description = data.actor ? data.actor + " lädt dich ein" + seats : name;
      return [data.title || name, name + " · " + description + (data.invite === "full" ? " · Lobby voll" : "")];
    }
    if (item.kind === "reply" || item.kind === "mention") {
      return [data.actor || category, item.kind === "reply" ? "Hat dir geantwortet" : "Hat dich erwähnt", data.excerpt];
    }
    if (item.kind.startsWith("calendar") && data.day) {
      return [data.title || category, category + " · " + dayFormat.format(new Date(data.day)) + (data.time ? " · " + data.time + " Uhr" : "")];
    }
    if (item.kind === "levelUp") return [data.level ? "Level " + data.level + " erreicht" : category, "Dein Level ist gestiegen."];
    return [category, "", data.excerpt];
  }
  async function change(action, id) {
    const key = id || "all";
    if (pending.has(key)) return;
    const current = generation;
    pending.add(key);
    syncControls();
    tell();
    const result = await chat.ask("notificationChange", { action, id });
    if (current !== generation) return;
    pending.delete(key);
    if (result.error) { tell(result.error); syncControls(); }
    else void refresh();
  }
  async function go(item) {
    if (!item.read) void change("read", item.id);
    close(false);
    await navigate(item);
  }
  async function invite(item, action) {
    if (pending.has(item.id)) return;
    const current = generation;
    pending.add(item.id);
    syncControls();
    tell();
    const response = await chat.ask("notificationInvite", { id: item.id, action });
    if (current !== generation) return;
    pending.delete(item.id);
    if (response.error) {
      tell(response.error);
    } else if (action === "accept") {
      const wasOpen = !panel.hidden;
      if (wasOpen) close(false);
      if (wasOpen) void navigate(item);
    } else tell("Einladung abgelehnt.");
    void refresh();
  }
  function row(item) {
    const article = node("article", "notification-row");
    article.dataset.note = item.id;
    article.dataset.target = item.target;
    article.dataset.kind = item.kind;
    article.classList.toggle("unread", !item.read);
    const mark = node("span", "notification-category");
    mark.append(icon(categories[item.kind][1]));
    const [heading, description, excerpt] = labels(item);
    const isInvite = item.kind === "gameInvite";
    const body = isInvite ? node("div", "notification-target") : button("", "notification-target", () => void go(item));
    if (!isInvite) body.dataset.action = "open";
    const lead = node("span", "notification-row-title");
    lead.append(node("strong", "", heading));
    if (!item.read) {
      const dot = node("span", "notification-dot");
      dot.setAttribute("aria-label", "Ungelesen");
      lead.append(dot);
    }
    body.append(lead, time(item.at));
    if (description) body.append(node("span", "notification-description", description));
    if (excerpt) {
      const quote = node("span", "notification-excerpt");
      addExcerpt(quote, excerpt, item.kind === "mention");
      body.append(quote);
    }
    const actions = node("div", "notification-row-actions");
    for (const [action, label, symbol] of [["read", "Als gelesen markieren", "check"], ["remove", "Entfernen", "remove"]]) {
      if (action === "read" && item.read) continue;
      const control = button("", "notification-icon", () => void change(action, item.id));
      control.dataset.action = action;
      control.setAttribute("aria-label", label);
      control.title = label;
      control.append(icon(symbol));
      actions.append(control);
    }
    article.append(mark, body, actions);
    const availability = item.details?.invite;
    if (isInvite && ["active", "full"].includes(availability)) {
      const direct = node("div", "notification-direct");
      if (availability === "active") {
        const join = button("Beitreten", "notification-join", () => void invite(item, "accept"));
        join.dataset.action = "accept";
        direct.append(join);
      }
      const decline = button("Ablehnen", "", () => void invite(item, "decline"));
      decline.dataset.action = "decline";
      direct.append(decline);
      article.append(direct);
    }
    return article;
  }
  function syncControls() {
    markAll.disabled = !unreadCount || pending.has("all");
    for (const entry of list.children) {
      for (const action of entry.querySelectorAll("button")) action.disabled = pending.has(entry.dataset.note);
    }
    more.disabled = loadingMore;
    more.textContent = loadingMore ? "Weitere Benachrichtigungen werden geladen …" : "Weitere laden";
  }
  function renderRows(nextRows, preserve = true) {
    const top = scroll.getBoundingClientRect().top;
    const anchor = preserve && scroll.scrollTop > 12 &&
      [...list.children].find((entry) => entry.getBoundingClientRect().bottom > top + 1);
    const offset = anchor?.getBoundingClientRect?.().top;
    const focus = list.contains(document.activeElement) ? document.activeElement : null;
    const focusId = focus?.closest("[data-note]")?.dataset.note;
    rows = nextRows;
    const elements = new Map(rows.map((item) => [item.id, row(item)]));
    list.replaceChildren(...elements.values());
    const same = anchor && elements.get(anchor.dataset.note);
    if (same && Number.isFinite(offset)) scroll.scrollTop += same.getBoundingClientRect().top - offset;
    if (focus) {
      const restored = elements.get(focusId)?.querySelector('[data-action="' + focus.dataset.action + '"]');
      (restored || tabs[+unreadTab]).focus({ preventScroll: true });
    }
    syncControls();
  }
  function emptyMessage() { return unreadTab ? "Keine ungelesenen Benachrichtigungen." : "Keine Benachrichtigungen."; }
  async function refresh() {
    if (!activeUser() || bell.hidden) return;
    const attempt = ++request;
    const showFeed = !panel.hidden && !settingsOpen;
    if (showFeed && !rows.length) status.textContent = "Benachrichtigungen werden geladen …";
    if (!socket.connected) {
      if (!panel.hidden) tell("Die Verbindung wurde unterbrochen.");
      return;
    }
    const data = await chat.ask("notificationList", showFeed ? { unreadOnly: unreadTab, limit } : { summary: true });
    if (attempt !== request || !activeUser()) return;
    loadingMore = false;
    syncControls();
    if (data.error) {
      if (!panel.hidden) {
        const retry = button("Erneut versuchen", "", () => { tell(); void refresh(); });
        if (!rows.length && showFeed) status.textContent = "";
        tell(data.error);
        feedback.append(" ", retry);
      }
      return;
    }
    badgeCount(data.unread);
    prefs = data.prefs;
    if (hasNew && data.unread && prefs?.sound && !prefs.quiet) play();
    hasNew = false;
    if (panel.hidden) return;
    syncPreferences();
    if (showFeed && !settingsOpen) {
      cursor = data.cursor;
      more.hidden = !cursor;
      const entries = new Map((data.rows || []).filter(({ kind }) => Object.hasOwn(categories, kind)).map((item) => [item.id, item]));
      renderRows([...entries.values()]);
      status.textContent = rows.length ? "" : emptyMessage();
    }
  }
  function schedule(newEntry = false) {
    hasNew ||= newEntry;
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => void refresh(), 150);
  }
  function switchTab(index) {
    if (unreadTab === Boolean(index)) return;
    unreadTab = Boolean(index);
    for (const [i, tab] of tabs.entries()) {
      tab.setAttribute("aria-selected", String(i === index));
      tab.tabIndex = i === index ? 0 : -1;
    }
    feed.setAttribute("aria-labelledby", tabs[index].id);
    scroll.scrollTop = feedScroll = 0;
    limit = 20;
    cursor = null;
    more.hidden = true;
    renderRows([], false);
    tell();
    void refresh();
  }
  async function savePreference(input, kinds) {
    const current = generation;
    const enabled = input.checked;
    const key = "setting:" + input.name;
    pending.add(key);
    syncPreferences();
    tell();
    const result = await chat.ask("notificationSettings", { group: input.name, enabled });
    if (current !== generation) return;
    pending.delete(key);
    if (!result.error && prefs) {
      if (kinds) for (const kind of kinds) prefs.categories[kind] = enabled;
      else prefs[input.name] = enabled;
    }
    syncPreferences();
    if (result.error) tell(result.error);
    void refresh();
  }
  const fields = preferenceGroups.map(([key, label, kinds]) => {
    const wrapper = node("label", "notification-switch");
    const input = node("input");
    input.type = "checkbox";
    input.name = key;
    input.role = "switch";
    input.addEventListener("change", () => void savePreference(input, kinds));
    wrapper.append(node("span", "", label), input);
    preferences.append(wrapper);
    return { input, key, kinds };
  });
  const note = node("p", "notification-preference-note", "Der Ruhemodus schaltet Benachrichtigungstöne stumm.");
  preferences.append(note);
  function syncPreferences() {
    for (const { input, key, kinds } of fields) {
      const saving = pending.has("setting:" + key);
      input.disabled = !prefs || saving;
      if (saving) continue;
      input.checked = (kinds ? kinds.every((kind) => prefs?.categories?.[kind]) : prefs?.[key]) === true;
    }
  }
  function showSettings(open, focus = true) {
    if (open) feedScroll = scroll.scrollTop;
    settingsOpen = open;
    title.textContent = open ? "Einstellungen" : "Benachrichtigungen";
    settingsButton.hidden = open;
    back.hidden = !open;
    toolbar.hidden = feed.hidden = open;
    preferences.hidden = !open;
    tell();
    if (open) syncPreferences();
    scroll.scrollTop = open ? 0 : feedScroll;
    if (focus) (open ? back : settingsButton).focus({ preventScroll: true });
    if (!panel.hidden) void refresh();
  }

  bell.addEventListener("click", () => panel.hidden ? open() : close());
  find(".notification-close").addEventListener("click", () => close());
  backdrop.addEventListener("click", () => close());
  settingsButton.addEventListener("click", () => showSettings(true));
  back.addEventListener("click", () => showSettings(false));
  markAll.addEventListener("click", () => void change("all"));
  more.addEventListener("click", () => {
    if (!cursor || loadingMore) return;
    limit = Math.min(200, limit + 20);
    loadingMore = true;
    syncControls();
    void refresh();
  });
  for (const [index, tab] of tabs.entries()) {
    tab.addEventListener("click", () => switchTab(index));
    tab.addEventListener("keydown", (event) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === "Home" ? 0 : event.key === "End" ? 1 : 1 - index;
      switchTab(next);
      tabs[next].focus();
    });
  }
  document.addEventListener("pointerdown", (event) => {
    if (!panel.hidden && !mobile.matches && !panel.contains(event.target) && !bell.contains(event.target)) {
      const target = event.target.closest("button, a, input, select, textarea, [tabindex]");
      close(!target && panel.contains(document.activeElement));
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || panel.hidden || document.querySelector("dialog[open], .modal.active, .chat-flyout:not([hidden])")) return;
    if (event.key === "Escape") { event.preventDefault(); close(); }
    if (event.key === "Tab" && mobile.matches) {
      const controls = [...panel.querySelectorAll("button:not(:disabled), input:not(:disabled)")].filter((element) =>
        element.tabIndex >= 0 && element.getClientRects().length);
      const first = controls[0], last = controls.at(-1), current = document.activeElement;
      if (event.shiftKey && (current === first || !panel.contains(current))) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (current === last || !panel.contains(current))) { event.preventDefault(); first.focus(); }
    }
  }, true);
  mobile.addEventListener("change", () => {
    position();
    if (mobile.matches && !panel.hidden && !panel.contains(document.activeElement)) find(".notification-close").focus();
  });
  window.addEventListener("resize", position);
  new ResizeObserver(position).observe(bell.closest(".chat-header"));
  socket.on("notificationsChanged", ({ newEntry } = {}) => schedule(Boolean(newEntry)));
  socket.on("communityFeatures", (features) => {
    if (features.notifications === false) reset();
    else schedule();
  });
  socket.on("adminMessageDeleted", ({ id }) => {
    if (!panel.hidden && rows.some((item) => item.target === id)) {
      renderRows(rows.filter((item) => item.target !== id));
      tell("Die Nachricht ist nicht mehr verfügbar.");
    }
    schedule();
  });
  socket.on("blockedUsers", () => {
    if (!panel.hidden) renderRows([]);
    else { rows = []; list.replaceChildren(); }
    schedule();
  });
  socket.on("chatEntryChanged", ({ _id, msg }) => {
    if (typeof msg === "string" && rows.some((item) => item.target === _id && item.details?.excerpt !== msg.slice(0, 130))) schedule();
  });
  socket.on("updateUserList", ({ online = [], offline = [] }) => {
    const banned = new Set([...online, ...offline].filter((user) => user.banned).map((user) => user.username));
    if (rows.some((item) => banned.has(item.details?.actor))) {
      renderRows(rows.filter((item) => !banned.has(item.details?.actor)));
      schedule();
    }
  });
  socket.on("loadHistory", (_history, _cursor, cleared) => {
    if (cleared) renderRows(rows.filter((item) => item.kind.startsWith("calendar") || item.kind === "gameInvite"));
    schedule();
  });
  for (const event of ["calendarChanged", "gameHubChanged", "connect"]) socket.on(event, () => schedule());

  function reset() {
    generation++;
    request++;
    clearTimeout(refreshTimer);
    close(false);
    pending.clear();
    prefs = cursor = undefined;
    hasNew = loadingMore = false;
    rows = [];
    list.replaceChildren();
    limit = 20;
    feedScroll = 0;
    unreadTab = false;
    tabs[0].setAttribute("aria-selected", "true");
    tabs[0].tabIndex = 0;
    tabs[1].setAttribute("aria-selected", "false");
    tabs[1].tabIndex = -1;
    feed.setAttribute("aria-labelledby", tabs[0].id);
    more.hidden = true;
    status.textContent = "";
    badgeCount(0);
    syncPreferences();
    showSettings(false, false);
    if (activeUser() && !bell.hidden) schedule();
  }
  reset.isOpen = () => !panel.hidden;
  reset.openPreferences = () => {
    if (!activeUser() || bell.hidden) return;
    if (panel.hidden) open();
    showSettings(true);
  };
  return reset;
}
