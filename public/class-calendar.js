function attachClassCalendar({ chat, socket, activeUser, isAdmin }) {
  const panel = document.getElementById("calendarPanel"), link = document.getElementById("communityCalendar");
  const find = (selector) => panel.querySelector(selector);
  const title = find("#calendarHeading"), overview = find("#calendarOverview"), canvas = find(".calendar-content");
  const summary = find(".calendar-summary"), detail = find(".calendar-detail"), backdrop = find(".calendar-sheet-backdrop");
  const message = find(".calendar-feedback"), tool = find("#calendarTool");
  const mobile = matchMedia("(max-width: 640px)");
  const clock = new Intl.DateTimeFormat("sv-SE", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "Europe/Berlin" });
  const berlinClock = new Intl.DateTimeFormat("de-DE", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Europe/Berlin" });
  const monthDate = new Intl.DateTimeFormat("de-DE", { month: "long", year: "numeric", timeZone: "UTC" });
  const fullDate = new Intl.DateTimeFormat("de-DE", { dateStyle: "full", timeZone: "UTC" });
  const shortDate = new Intl.DateTimeFormat("de-DE", { day: "numeric", month: "short", timeZone: "UTC" });
  const dateWithYear = new Intl.DateTimeFormat("de-DE", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const weekDays = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];
  const categories = {
    exam: ["Schulaufgaben", "✦"], test: ["Tests", "✓"], homework: ["Hausaufgaben", "✎"], event: ["Veranstaltungen", "◇"],
    holiday: ["Ferien und Feiertage", "☀"], organization: ["Schulorganisation", "≡"], other: ["Sonstiges", "•"],
  };
  const reminders = [
    ["off", "Keine Erinnerung"], ["start", "Zum Terminbeginn"], ["15m", "15 Minuten vorher"], ["1h", "1 Stunde vorher"],
    ["1d", "1 Tag vorher"], ["3d", "3 Tage vorher"], ["1w", "1 Woche vorher"],
  ];
  const date = (key) => new Date(key + "T00:00:00Z");
  const key = (day) => day.toISOString().slice(0, 10);
  const shift = (day, offset) => key(new Date(+date(day) + offset * 86400000));
  const monday = (day) => shift(day, -((date(day).getUTCDay() + 6) % 7));
  const contains = (event, day) => event.day <= day && event.end >= day;
  const minutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
  const weekKeys = (start) => Array.from({ length: 7 }, (_, index) => shift(start, index));
  const dateRange = (from, to) => (from.slice(0, 4) === to.slice(0, 4) ? shortDate : dateWithYear).formatRange(date(from), date(to));
  const dates = (event) => event.day === event.end ? fullDate.format(date(event.day)) : dateRange(event.day, event.end);
  const timing = (event) => (event.allDay ?? !event.time) ? "Ganztägig" : event.time + (event.endTime ? "–" + event.endTime : "") + " Uhr";
  const make = (tag, text, css = "") => {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (css) node.className = css;
    return node;
  };
  function button(text, fn, css = "calendar-control") {
    const node = make("button", text, css);
    node.type = "button";
    node.addEventListener("click", fn);
    return node;
  }
  function option(value, label) {
    const node = make("option", label);
    node.value = value;
    return node;
  }
  let today = clock.format(new Date()), selected = today, mode = "month", activeCategory = "";
  let page, eventId, detailSignature, route = location.pathname + location.search, revision = 0, detailRevision = 0, timer, weekClock;
  let dirty = false, saving = false, previousFocus, weekTop = 7 * 44;
  const path = "/kalender";
  const isCalendar = () => /^\/kalender\/?$/i.test(location.pathname);
  const visible = () => !panel.hidden;
  function feedback(text = "") {
    const sheet = detail.querySelector(".calendar-sheet-feedback");
    if (sheet) sheet.remove();
    if (text && mobile.matches && !detail.hidden && tool.hidden) {
      const local = make("p", text, "calendar-feedback calendar-sheet-feedback");
      local.setAttribute("role", "status");
      detail.querySelector("header")?.after(local);
      detail.scrollTop = 0;
      message.hidden = true;
      return;
    }
    message.textContent = text;
    message.hidden = !text;
    if (text && !tool.hidden) window.scrollTo(0, 0);
  }
  function guard() { return !saving && (!dirty || confirm("Ungespeicherte Änderungen verwerfen?")); }
  function routeTo(url, replace = false, state = {}) {
    if (!window.dispatchEvent(new CustomEvent("cucuri:before-navigate", {
      cancelable: true, detail: { source: "calendar", url },
    }))) return;
    window.history[replace ? "replaceState" : "pushState"](state, "", url);
    sync(true);
    window.dispatchEvent(new Event("cucuri:navigate"));
  }
  function goChat() {
    if (!guard()) return;
    if (history.state?.calendarDepth) history.go(-history.state.calendarDepth);
    else routeTo("/", true);
  }
  function sync(force = false) {
    route = location.pathname + location.search;
    const show = Boolean(isCalendar() && activeUser() && !link.hidden);
    if (!show) {
      panel.hidden = true;
      document.body.classList.remove("calendar-active");
      link.removeAttribute("aria-current");
      clearTimeout(timer);
      clearInterval(weekClock);
      revision++;
      hideDetail();
      clearTool();
      return;
    }
    const entering = panel.hidden;
    panel.hidden = false;
    document.body.classList.add("calendar-active");
    link.setAttribute("aria-current", "page");
    find("#calendarImport").hidden = !isAdmin();
    find(".calendar-create").textContent = isAdmin() ? "Neuer Termin" : "Termin vorschlagen";
    const requested = new URLSearchParams(location.search).get("termin");
    const id = /^[a-f0-9]{24}$/i.test(requested || "") ? requested : null;
    if (entering || force) clearTool();
    if (id && (eventId !== id || entering)) void loadDetails(id);
    else if (!id) hideDetail();
    if (entering || !page) void refresh();
    else if (entering || force) render();
    if (entering && !id) title.focus({ preventScroll: true });
  }
  function open(id, fromCalendar = false) {
    if (!activeUser() || link.hidden || !guard() || (id && id === eventId && visible())) return;
    const here = visible(), replace = here && Boolean(eventId);
    const depth = (history.state?.calendarDepth || 0) + (replace ? 0 : 1);
    previousFocus = here ? document.activeElement : link;
    routeTo(id ? path + "?termin=" + encodeURIComponent(id) : path, replace,
      { calendarDepth: depth, calendarDetail: (here && fromCalendar && !eventId) || history.state?.calendarDetail === true });
  }
  function closeDetails() {
    if (!guard()) return;
    if (history.state?.calendarDetail) history.back();
    else routeTo(path, true, { calendarDepth: history.state?.calendarDepth || 0 });
    if (previousFocus?.isConnected && previousFocus.closest("#calendarPanel")) previousFocus.focus({ preventScroll: true });
    else title.focus({ preventScroll: true });
  }
  function hideDetail() {
    detailRevision++;
    eventId = null;
    detailSignature = null;
    detail.hidden = backdrop.hidden = true;
    detail.replaceChildren();
    summary.hidden = false;
  }
  function showDetailSurface() {
    detail.hidden = false;
    summary.hidden = true;
    backdrop.hidden = !mobile.matches;
    detail.setAttribute("role", mobile.matches ? "dialog" : "region");
    if (mobile.matches) detail.setAttribute("aria-modal", "true");
    else detail.removeAttribute("aria-modal");
  }
  function clearTool() {
    tool.hidden = true;
    tool.replaceChildren();
    overview.hidden = false;
    dirty = saving = false;
  }
  function showTool() {
    if (!guard()) return false;
    overview.hidden = true;
    backdrop.hidden = true;
    tool.hidden = false;
    feedback();
    window.scrollTo(0, 0);
    return true;
  }
  function leaveTool() {
    if (!guard()) return;
    clearTool();
    if (eventId) showDetailSurface();
    title.focus({ preventScroll: true });
  }
  function monthRange() {
    const first = selected.slice(0, 7) + "-01";
    const next = date(first);
    next.setUTCMonth(next.getUTCMonth() + 1);
    return [monday(first), shift(monday(shift(key(next), -1)), 6)];
  }
  function range() {
    if (mode === "month") return monthRange();
    if (mode === "week") return [monday(selected), shift(monday(selected), 6)];
    return [selected, shift(selected, 29)];
  }
  function period() {
    const [from, to] = range();
    if (mode === "month") return monthDate.format(date(selected));
    return dateRange(from, to) + (from.slice(0, 4) === to.slice(0, 4) ? " " + to.slice(0, 4) : "");
  }
  function change(direction) {
    if (mode !== "month") selected = shift(selected, direction * (mode === "week" ? 7 : 30));
    else {
      const first = date(selected.slice(0, 7) + "-01");
      first.setUTCMonth(first.getUTCMonth() + direction);
      selected = key(first);
    }
    void refresh();
  }
  function selectDay(day) {
    if (selected === day) return;
    const crossing = mode === "month" && day.slice(0, 7) !== selected.slice(0, 7);
    selected = day;
    if (crossing) void refresh();
    else render("[data-cal-day='" + day + "']");
  }
  function entries() {
    return (page?.entries || []).filter((entry) => !activeCategory || entry.category === activeCategory)
      .sort((a, b) => a.day.localeCompare(b.day) || a.time.localeCompare(b.time) || a.title.localeCompare(b.title, "de"));
  }
  function category(name) { return Object.hasOwn(categories, name) ? categories[name] : categories.other; }
  function categoryLabel(name) {
    const [label, glyph] = category(name);
    const item = make("span", glyph + " " + label, "calendar-category");
    item.dataset.category = name;
    return item;
  }
  function eventButton(event, className = "calendar-event") {
    const row = button("", () => open(event.id, true), className);
    row.dataset.category = event.category;
    row.dataset.event = event.id;
    row.title = event.title + " · " + timing(event);
    row.setAttribute("aria-label", event.title + ", " + category(event.category)[0] + ", " + timing(event));
    const glyph = make("span", category(event.category)[1], "calendar-glyph");
    glyph.setAttribute("aria-hidden", "true");
    row.append(glyph, make("span", event.time || "", "calendar-event-time"), make("span", event.title, "calendar-event-title"));
    return row;
  }
  function dayButton(day) {
    const node = button(String(Number(day.slice(-2))), () => selectDay(day), "calendar-day");
    node.dataset.calDay = day;
    node.classList.toggle("is-today", day === today);
    node.classList.toggle("is-selected", day === selected);
    node.setAttribute("aria-label", fullDate.format(date(day)));
    node.setAttribute("aria-pressed", String(day === selected));
    if (day === today) node.setAttribute("aria-current", "date");
    return node;
  }
  function monthView(from, to, events) {
    const root = make("div", "", "calendar-month");
    const weekdays = make("div", "", "calendar-weekdays");
    weekdays.append(...weekDays.map((label) => make("span", label)));
    root.append(weekdays);
    for (let week = from; week <= to; week = shift(week, 7)) {
      const days = weekKeys(week), end = days[6];
      const grid = make("div", "", "calendar-month-week");
      const used = [], overflow = Array(7).fill(0);
      for (const [index, day] of days.entries()) {
        const cell = make("div", "", "calendar-cell");
        cell.classList.toggle("outside", day.slice(0, 7) !== selected.slice(0, 7));
        cell.classList.toggle("weekend", index >= 5);
        cell.classList.toggle("selected", day === selected);
        cell.style.gridColumn = index + 1;
        cell.append(dayButton(day));
        cell.addEventListener("click", (event) => { if (event.target === cell) selectDay(day); });
        grid.append(cell);
      }
      const spans = events.filter((event) => event.day <= end && event.end >= week).map((event) => ({
        event, start: event.day < week ? 0 : days.indexOf(event.day), end: event.end > end ? 6 : days.indexOf(event.end),
      })).sort((a, b) => (b.end - b.start) - (a.end - a.start) || a.start - b.start || a.event.time.localeCompare(b.event.time));
      for (const { event, start, end: stop } of spans) {
        let lane = used.findIndex((line) => line.slice(start, stop + 1).every((value) => !value));
        if (lane < 0) { lane = used.length; used.push(Array(7).fill(false)); }
        for (let day = start; day <= stop; day++) {
          used[lane][day] = true;
          if (lane >= 3) overflow[day]++;
        }
        if (lane >= 3) continue;
        const chip = eventButton(event, "calendar-event calendar-month-event");
        chip.classList.toggle("spans-days", stop > start);
        chip.classList.toggle("continues-left", event.day < week);
        chip.classList.toggle("continues-right", event.end > end);
        chip.style.gridColumn = (start + 1) + " / " + (stop + 2);
        chip.style.gridRow = lane + 2;
        grid.append(chip);
      }
      for (const [index, count] of overflow.entries()) if (count) {
        const extra = button("+" + count + " weitere", () => {
          selectDay(days[index]);
          if (mobile.matches) summary.scrollIntoView({ block: "start" });
        }, "calendar-overflow");
        extra.style.gridColumn = index + 1;
        grid.append(extra);
      }
      root.append(grid);
    }
    return root;
  }
  function weekView(from, events) {
    const root = make("div", "", "calendar-week");
    const days = weekKeys(from);
    const top = make("div", "", "calendar-week-head");
    top.append(make("span", ""));
    for (const [index, day] of days.entries()) {
      const wrap = make("div", weekDays[index]);
      wrap.append(dayButton(day));
      top.append(wrap);
    }
    root.append(top);
    const allDay = make("div", "", "calendar-week-allday");
    allDay.append(make("span", "Ganztägig"));
    for (const day of days) {
      const box = make("div");
      box.append(...events.filter((event) => (event.allDay ?? !event.time) && contains(event, day)).map((event) => eventButton(event)));
      allDay.append(box);
    }
    root.append(allDay);
    const scroll = make("div", "", "calendar-week-scroll");
    scroll.tabIndex = 0;
    scroll.setAttribute("aria-label", "Zeitplan, weitere Uhrzeiten durch Scrollen");
    const tracks = make("div", "", "calendar-week-tracks"), axis = make("div", "", "calendar-hours");
    for (let hour = 0; hour < 24; hour++) axis.append(make("span", String(hour).padStart(2, "0") + ":00"));
    tracks.append(axis);
    for (const [index, day] of days.entries()) {
      const track = make("div", "", "calendar-hour-track");
      if (index >= 5) track.classList.add("weekend");
      const slots = events.filter((event) => event.time && !(event.allDay === true) && contains(event, day) &&
        (event.endTime || event.day === day)).map((event) => {
        const start = day === event.day ? minutes(event.time) : 0;
        const end = event.endTime ? day === event.end ? minutes(event.endTime) : 1440 : Math.min(start + 35, 1440);
        return { event, start, end };
      }).filter(({ start, end }) => end > start).sort((a, b) => a.start - b.start || b.end - a.end);
      let group = [], frontier = -1;
      function flush() {
        const lanes = [];
        for (const item of group) {
          let lane = lanes.findIndex((end) => end <= item.start);
          if (lane < 0) lane = lanes.length;
          lanes[lane] = item.end;
          item.lane = lane;
        }
        for (const { event, start, end, lane } of group) {
          const item = eventButton(event, "calendar-event calendar-hour-event");
          item.classList.toggle("no-end", !event.endTime);
          item.style.top = (start / 14.4) + "%";
          item.style.height = ((end - start) / 14.4) + "%";
          item.style.insetInlineStart = (lane / lanes.length * 100) + "%";
          item.style.width = (100 / lanes.length) + "%";
          track.append(item);
        }
        group = [];
      }
      for (const item of slots) {
        if (item.start >= frontier) flush();
        group.push(item);
        frontier = Math.max(frontier, item.end);
      }
      flush();
      if (day === today) {
        const line = make("div", "", "calendar-now");
        line.setAttribute("aria-label", "Aktuelle Uhrzeit");
        line.style.top = minutes(berlinClock.format(new Date())) / 14.4 + "%";
        track.append(line);
      }
      tracks.append(track);
    }
    scroll.append(tracks);
    scroll.addEventListener("scroll", () => { weekTop = scroll.scrollTop; });
    root.append(scroll);
    return root;
  }
  function listItem(event) {
    const item = button("", () => open(event.id, true), "calendar-list-item");
    item.dataset.category = event.category;
    const text = make("span", "", "calendar-list-copy");
    text.append(make("strong", event.title), make("small", [timing(event), category(event.category)[0],
      ...(event.status === "private" ? ["Privat"] : event.status === "pending" ? ["Offener Vorschlag"] : event.status === "rejected" ? ["Abgelehnt"] : []),
      ...(page?.due?.includes(event.id) ? ["Erinnerung fällig"] : [])].join(" · ")));
    item.append(make("span", category(event.category)[1], "calendar-list-glyph"), text);
    if (page?.reminders?.[event.id] != null) {
      const indicator = make("span", "◷", "calendar-reminder-mark");
      indicator.title = "Erinnerung gesetzt";
      item.append(indicator);
    }
    return item;
  }
  function agendaView(from, to, events) {
    const root = make("div", "", "calendar-agenda");
    const groups = new Map();
    for (const entry of events.filter((event) => event.end >= from && event.day <= to)) {
      const start = entry.day < from ? from : entry.day;
      if (!groups.has(start)) groups.set(start, []);
      groups.get(start).push(entry);
    }
    for (const [day, list] of groups) {
      const group = make("section", "", "calendar-agenda-group");
      group.append(make("h3", fullDate.format(date(day)) + (day === today ? " · Heute" : "")));
      for (const item of list) {
        const row = listItem(item);
        if (item.day !== item.end) row.querySelector("small").append(" · " + dates(item));
        group.append(row);
      }
      root.append(group);
    }
    if (!groups.size) root.append(make("p", "In diesem Zeitraum stehen keine Termine an.", "calendar-empty"));
    return root;
  }
  function renderSummary(events) {
    const heading = make("h2", fullDate.format(date(selected)));
    const day = events.filter((event) => contains(event, selected));
    const coming = events.filter((event) => event.day > selected).slice(0, 6);
    const filter = make("select");
    filter.setAttribute("aria-label", "Kategorienfilter");
    filter.append(option("", "Alle Kategorien"), ...Object.entries(categories).map(([id, [label]]) => option(id, label)));
    filter.value = activeCategory;
    filter.id = "calendarCategoryFilter";
    filter.addEventListener("change", () => { activeCategory = filter.value; render("#calendarCategoryFilter"); });
    summary.replaceChildren(heading, filter, make("h3", "An diesem Tag"),
      ...(day.length ? day.map(listItem) : [make("p", "An diesem Tag gibt es keine Termine.", "calendar-empty")]),
      make("h3", "Bevorstehend"),
      ...(coming.length ? coming.map((item) => {
        const row = listItem(item);
        row.querySelector("small").prepend(shortDate.format(date(item.day)) + " · ");
        return row;
      }) : [make("p", "Keine weiteren Termine im sichtbaren Zeitraum.", "calendar-empty")]));
  }
  function render(focus) {
    if (!visible()) return;
    find(".calendar-period").textContent = period();
    for (const toggle of panel.querySelectorAll("[data-view]")) toggle.setAttribute("aria-pressed", String(toggle.dataset.view === mode));
    const [from, to] = range();
    const events = entries();
    canvas.replaceChildren(mode === "month" ? monthView(from, to, events) : mode === "week" ? weekView(from, events) : agendaView(from, to, events));
    clearInterval(weekClock);
    if (mode === "week") {
      canvas.querySelector(".calendar-week-scroll").scrollTop = weekTop;
      weekClock = setInterval(() => {
        const now = new Date();
        const day = clock.format(now);
        if (day !== today) { today = day; render(); return; }
        const line = canvas.querySelector(".calendar-now");
        if (line) line.style.top = minutes(berlinClock.format(now)) / 14.4 + "%";
      }, 30_000);
    }
    renderSummary(events);
    if (focus) panel.querySelector(focus)?.focus({ preventScroll: true });
  }
  async function refresh(text) {
    if (!visible()) return;
    const current = ++revision;
    const [from, end] = range();
    const ahead = shift(selected, 14);
    if (!page) canvas.textContent = "Termine werden geladen …";
    find(".calendar-period").textContent = period();
    const result = await chat.ask("calendarList", { from, to: end > ahead ? end : ahead });
    if (current !== revision || !visible()) return;
    if (result.error) {
      feedback(result.error);
      if (!page) canvas.replaceChildren(button("Erneut versuchen", () => void refresh()));
      return;
    }
    page = result;
    today = result.today || today;
    if (text !== undefined || result.truncated) feedback(text || "Der Zeitraum enthält zu viele Termine. Wähle eine kürzere Ansicht.");
    render();
  }

  function detailHeader(label) {
    const heading = make("h2", label);
    heading.id = "calendarDetailTitle";
    heading.tabIndex = -1;
    const header = make("header");
    const close = button("×", closeDetails, "calendar-control calendar-detail-close");
    close.setAttribute("aria-label", "Termindetails schließen");
    header.append(heading, close);
    return header;
  }
  function reminderField(event, value, due) {
    const label = make("label", "Persönliche Erinnerung", "calendar-field");
    const select = make("select");
    select.id = "calendarReminder";
    select.append(...reminders.map(([key, text]) => option(key, text)));
    syncReminder(select, value);
    const notice = make("p", due ? "Deine Erinnerung ist fällig." : "", "calendar-small-status");
    notice.setAttribute("role", "status");
    select.addEventListener("change", async () => {
      const selection = select.value;
      select.disabled = true;
      const result = await chat.ask("calendarReminder", { id: event.id, offset: selection === "off" ? null : selection === "0" || selection === "1" ? Number(selection) : selection });
      if (!select.isConnected) return;
      select.disabled = false;
      if (result.error) select.value = select.dataset.saved;
      else select.dataset.saved = selection;
      notice.textContent = result.error || "Erinnerung gespeichert.";
    });
    label.append(select);
    return [label, make("small", event.allDay ? "Bei ganztägigen Terminen gilt 08:00 Uhr (Berlin)." : ""), notice];
  }
  function syncReminder(select, value) {
    if (!select || select.disabled) return;
    const saved = String(value ?? "off");
    if ((value === 0 || value === 1) && ![...select.options].some(({ value }) => value === saved)) {
      select.append(option(saved, value === 0 ? "Am selben Tag, 08:00 Uhr (bestehend)" : "1 Tag vorher, 08:00 Uhr (bestehend)"));
    }
    select.value = select.dataset.saved = saved;
  }
  function renderDetails(event, result, focus) {
    showDetailSurface();
    const body = make("div", "", "calendar-detail-body");
    const badges = make("div", "", "calendar-detail-badges");
    badges.append(categoryLabel(event.category));
    badges.append(make("span", event.sourceType === "school_portal_manual" ? "Schülerportal" : "Cucuri", "calendar-source"));
    body.append(badges, make("p", dates(event) + " · " + timing(event), "calendar-detail-date"));
    if (!event.allDay && !event.endTime) body.append(make("small", "Endzeit nicht angegeben."));
    if (event.location) body.append(make("p", "Ort · " + event.location));
    if (event.details) body.append(make("p", event.details, "calendar-description"));
    if (event.uncertainEnd) body.append(make("small", "Der letzte angezeigte Ferientag ist belegt. Das tatsächliche Ende kann später liegen."));
    if (event.status === "private") body.append(make("small", "Privater Termin. Erinnerungen erscheinen nur in deinem Kalender."));
    if (["pending", "rejected"].includes(event.status)) body.append(make("p", event.status === "pending" ? "Vorschlag · noch offen" : "Vorschlag · abgelehnt", "calendar-source"));
    if (event.author) body.append(make("small", "Vorgeschlagen von " + event.author));
    if (["confirmed", "private"].includes(event.status)) body.append(...reminderField(event, result.reminder, result.due));
    const actions = make("div", "", "calendar-detail-actions");
    const admin = isAdmin() && event.status !== "private";
    if (event.status === "pending" && admin) {
      actions.append(button("Genehmigen", () => void mutate(event, "approve", true), "calendar-control calendar-primary"),
        button("Ablehnen", () => void mutate(event, "reject", true)));
    }
    if (admin || (event.own && ["private", "pending"].includes(event.status))) actions.append(button("Bearbeiten", () => edit(event)));
    if (admin || event.own && event.status !== "confirmed") {
      actions.append(button(event.status === "pending" && !admin ? "Zurückziehen" : "Entfernen",
        () => void mutate(event, admin ? "remove" : "withdraw", admin)));
    }
    body.append(actions);
    detail.replaceChildren(detailHeader(event.title), body);
    if (focus) detail.querySelector("h2")?.focus({ preventScroll: true });
  }
  async function loadDetails(id, focus = true) {
    const current = ++detailRevision;
    eventId = id;
    showDetailSurface();
    if (focus) detail.replaceChildren(detailHeader("Termindetails"), make("p", "Termin wird geladen …", "calendar-empty"));
    const result = await chat.ask("calendarList", { target: id });
    if (current !== detailRevision || !visible()) return;
    if (!result.event) {
      detailSignature = null;
      const error = result.error && /Verbindung|Antwort|Sitzung/.test(result.error) ? result.error : "Der Termin ist nicht mehr verfügbar.";
      detail.replaceChildren(detailHeader("Termindetails"), make("p", error, "calendar-empty"));
      detail.querySelector("h2")?.focus({ preventScroll: true });
      return;
    }
    if (focus && !contains(result.event, selected)) {
      selected = result.event.day;
      void refresh();
    }
    const signature = JSON.stringify(result.event);
    if (!focus && signature === detailSignature) {
      syncReminder(detail.querySelector("#calendarReminder"), result.reminder);
      if (result.due) {
        const status = detail.querySelector(".calendar-small-status");
        if (status) status.textContent = "Deine Erinnerung ist fällig.";
      }
      return;
    }
    detailSignature = signature;
    const restoreReminder = document.activeElement?.id === "calendarReminder";
    renderDetails(result.event, result, focus);
    if (restoreReminder && !focus) detail.querySelector("#calendarReminder")?.focus({ preventScroll: true });
  }
  async function mutate(event, action, admin) {
    const texts = { approve: "Diesen Vorschlag veröffentlichen?", reject: "Diesen Vorschlag ablehnen?",
      withdraw: "Diesen Termin entfernen?", remove: "Diesen Termin endgültig löschen?" };
    if (saving || !confirm(texts[action])) return;
    saving = true;
    const result = await chat.ask(admin ? "calendarAdminAction" : "calendarSave", { action, id: event.id, confirm: true });
    saving = false;
    if (!visible()) return;
    if (result.error) feedback(result.error);
    else {
      if (action === "remove" || action === "withdraw") closeDetails();
      else void loadDetails(event.id, false);
      void refresh("Kalender aktualisiert.");
    }
  }
  function eventFields(event = {}, review = false) {
    const grid = make("div", "", "calendar-fields");
    const fields = {};
    for (const [name, label, type, max] of [
      ["title", "Titel", "text", 180], ["category", "Kategorie", "select"],
      ["day", "Startdatum", "date"], ["end", "Enddatum (einschließlich, optional)", "date"],
      ["allDay", "Ganztägig", "checkbox"], ["visibility", "Sichtbarkeit", "select"],
      ["time", "Startzeit", "time"], ["endTime", "Endzeit (optional)", "time"],
      ["location", "Ort (optional)", "text", 120], ["details", "Beschreibung (optional)", "textarea", 1000],
    ]) {
      if (name === "visibility" && review) continue;
      const wrapper = make("label", label, "calendar-field calendar-field-" + name);
      const input = make(["select", "textarea"].includes(type) ? type : "input");
      if (input.tagName === "INPUT") input.type = type;
      if (max) input.maxLength = max;
      if (name === "category") input.append(...Object.entries(categories).map(([code, [text]]) => option(code, text)));
      if (name === "visibility") {
        input.append(option("class", "Klassentermin"), option("private", "Privat"));
        if (event.id) input.disabled = true;
      }
      if (name === "allDay") input.checked = event.allDay ?? !event.time;
      else input.value = event[name] ?? (name === "category" ? "other" : name === "day" ? selected : name === "visibility" ? "class" : "");
      input.required = ["title", "day"].includes(name);
      wrapper.append(input);
      fields[name] = input;
      grid.append(wrapper);
    }
    function synchronize() {
      const allDay = fields.allDay.checked;
      fields.time.disabled = fields.endTime.disabled = allDay;
      fields.time.required = !allDay;
      fields.end.min = fields.day.value;
    }
    fields.allDay.addEventListener("change", synchronize);
    fields.day.addEventListener("change", synchronize);
    synchronize();
    return { grid, read() {
      const result = Object.fromEntries(Object.entries(fields).map(([field, input]) => [field, field === "allDay" ? input.checked : input.value]));
      if (result.allDay) result.time = result.endTime = "";
      if (event.subject) result.subject = event.subject;
      return result;
    } };
  }
  function toolHeader(label) {
    const header = make("header", "", "calendar-tool-header");
    header.append(make("h2", label), button("Zurück zum Kalender", leaveTool));
    return header;
  }
  function edit(event = {}) {
    if (!showTool()) return;
    const label = event.id ? "Termin bearbeiten" : isAdmin() ? "Neuer Termin" : "Termin vorschlagen";
    const form = make("form", "", "calendar-editor");
    const fields = eventFields(event);
    const submit = make("button", "Speichern", "calendar-control calendar-primary");
    submit.type = "submit";
    const actions = make("div", "", "calendar-editor-actions");
    actions.append(button("Abbrechen", leaveTool), submit);
    form.append(fields.grid, actions);
    const select = fields.grid.querySelector(".calendar-field-visibility select");
    function labelSubmit() {
      submit.textContent = !event.id && select.value === "class" ? isAdmin() ? "Termin veröffentlichen" : "Vorschlag speichern" : "Änderungen speichern";
    }
    labelSubmit();
    select.addEventListener("change", labelSubmit);
    form.addEventListener("input", () => { dirty = true; });
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (saving) return;
      const values = fields.read();
      const last = values.end || values.day;
      if (last < values.day || (!values.allDay && values.endTime && last === values.day && values.endTime <= values.time)) {
        feedback("Prüfe Enddatum und Endzeit. Bei einem Termin über Mitternacht wähle den nächsten Tag.");
        return;
      }
      const fromAdmin = isAdmin() && values.visibility === "class";
      saving = submit.disabled = true;
      feedback();
      const result = await chat.ask(fromAdmin ? "calendarAdminAction" : "calendarSave", {
        ...values, ...(event.id && { id: event.id }),
        ...(fromAdmin && { action: event.id ? "edit" : "publish", confirm: true }),
      });
      if (!form.isConnected) return;
      saving = submit.disabled = false;
      if (result.error) { feedback(result.error); return; }
      dirty = false;
      selected = values.day;
      clearTool();
      if (event.id) void loadDetails(event.id, false);
      else title.focus({ preventScroll: true });
      void refresh(!fromAdmin && !event.id && values.visibility === "class" ? "Vorschlag gespeichert." : "Termin gespeichert.");
    });
    tool.replaceChildren(toolHeader(label), form);
    form.querySelector("input").focus({ preventScroll: true });
  }

  link.addEventListener("click", (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || link.hidden) return;
    event.preventDefault();
    if (visible()) {
      if (tool.hidden && !eventId) title.focus({ preventScroll: true });
      else if (eventId) closeDetails();
      else if (guard()) clearTool();
    } else open();
  });
  find("#calendarBack").addEventListener("click", (event) => { if (!(event.metaKey || event.ctrlKey)) { event.preventDefault(); goChat(); } });
  const voiceToggle = document.getElementById("voiceMobileToggle");
  const calendarVoice = find("#calendarVoice");
  calendarVoice.addEventListener("click", () => voiceToggle.click());
  new MutationObserver(() => calendarVoice.setAttribute("aria-expanded", voiceToggle.getAttribute("aria-expanded")))
    .observe(voiceToggle, { attributes: true, attributeFilter: ["aria-expanded"] });
  find(".calendar-create").addEventListener("click", () => edit());
  find(".calendar-prev").addEventListener("click", () => change(-1));
  find(".calendar-next").addEventListener("click", () => change(1));
  find(".calendar-today").addEventListener("click", () => { selected = clock.format(new Date()); void refresh(); });
  for (const toggle of panel.querySelectorAll("[data-view]")) toggle.addEventListener("click", () => {
    mode = toggle.dataset.view;
    render();
    void refresh();
  });
  find("#calendarImport").addEventListener("click", () => {
    if (!isAdmin() || !showTool()) return;
    openCalendarImport({ tool, make, button, eventFields, category, dates, timing, option, toolHeader,
      ask: chat.ask, feedback, dirty: (value) => { dirty = value; }, busy: (value) => { saving = value; }, categories });
  });
  backdrop.addEventListener("click", closeDetails);
  mobile.addEventListener("change", () => { if (eventId && tool.hidden) showDetailSurface(); });
  window.addEventListener("popstate", () => {
    if (route === location.pathname + location.search) return;
    if (visible() && !guard()) { history.pushState({}, "", route); return; }
    sync(true);
  });
  window.addEventListener("cucuri:before-navigate", (event) => {
    if (event.detail.source !== "calendar" && visible() && !guard()) event.preventDefault();
  });
  window.addEventListener("beforeunload", (event) => {
    if (visible() && (dirty || saving)) { event.preventDefault(); event.returnValue = ""; }
  });
  document.addEventListener("keydown", (event) => {
    if (!visible() || event.defaultPrevented || document.querySelector("dialog[open], .modal.active, #notificationsPanel:not([hidden])")) return;
    if (event.key === "Escape") {
      event.preventDefault();
      if (!tool.hidden) leaveTool();
      else if (eventId) closeDetails();
      else goChat();
    } else if (event.key === "Tab" && mobile.matches && eventId && tool.hidden) {
      const controls = [...detail.querySelectorAll("button:not(:disabled), select:not(:disabled)")];
      const first = controls[0], last = controls.at(-1), focused = document.activeElement;
      if (!first) return;
      if (event.shiftKey && (focused === first || !detail.contains(focused))) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (focused === last || !detail.contains(focused))) { event.preventDefault(); first.focus(); }
    }
  });
  socket.on("calendarChanged", () => {
    if (!visible()) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      void refresh();
      if (eventId && tool.hidden) void loadDetails(eventId, false);
    }, 180);
  });

  return { open, sync,
    reset() {
      page = null;
      selected = today = clock.format(new Date());
      mode = "month";
      activeCategory = "";
      weekTop = 7 * 44;
      clearInterval(weekClock);
      ++revision;
      hideDetail();
      clearTool();
      feedback();
      canvas.replaceChildren();
      summary.replaceChildren();
      panel.hidden = true;
      document.body.classList.remove("calendar-active");
      link.removeAttribute("aria-current");
    },
  };
}
