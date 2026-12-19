function attachChatSearch(chat) {
  const $ = (id) => document.getElementById("chatSearch" + id);
  const control = $(""), pane = $("Panel"), scroll = $("Scroll"), quick = $("Quick");
  const openButton = $("Open"), term = $("Term"), order = $("Order"), clear = $("Clear");
  const results = $("Results"), status = $("Status"), count = $("Count"), more = $("More");
  const filterForm = $("FilterForm"), filters = $("Filters"), chips = $("Chips"), latest = $("Latest");
  const fields = { author: $("Author"), from: $("From"), to: $("To") };
  const chatContainer = document.getElementById("chatContainer");
  const messages = document.getElementById("messages");
  const wide = matchMedia("(min-width: 1360px)");
  const date = new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Berlin" });
  const calendarDay = new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeZone: "UTC" });
  const filterLabels = { author: "Autor", from: "Von", to: "Bis" };
  const fold = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const word = /[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu;
  let applied = {}, cursor, timer, authorTimer, revision = 0, authorRevision = 0, jumpRevision = 0;
  let savedScroll = 0, previousFocus, refreshOnOpen = false;
  quick.parentElement.querySelector("kbd").textContent = /Mac/.test(navigator.platform) ? "⌘ K" : "Ctrl K";

  function element(tag, label, className) {
    const node = document.createElement(tag);
    node.textContent = label;
    if (className) node.className = className;
    if (tag === "button") node.type = "button";
    return node;
  }

  function viewport() {
    if (pane.hidden || wide.matches) return;
    if (!window.visualViewport) return;
    pane.style.setProperty("--search-height", window.visualViewport.height + "px");
    pane.style.setProperty("--search-top", window.visualViewport.offsetTop + "px");
  }
  function position() {
    const top = pane.hidden ? savedScroll : scroll.scrollTop;
    const focused = pane.contains(document.activeElement) ? document.activeElement : null;
    chat.update(() => {
      if (wide.matches) {
        chatContainer.insertBefore(pane, chatContainer.querySelector(".sidebar"));
        pane.removeAttribute("role");
        pane.removeAttribute("aria-modal");
      } else {
        document.body.append(pane);
        pane.setAttribute("role", "dialog");
        pane.setAttribute("aria-modal", "true");
      }
    });
    if (!pane.hidden) {
      scroll.scrollTop = top;
      viewport();
      if (focused || !wide.matches) (focused || term).focus({ preventScroll: true });
    }
  }
  function expanded(expand) {
    openButton.setAttribute("aria-expanded", String(expand));
    openButton.setAttribute("aria-label", expand ? "Chat-Suche schließen" : "Chat durchsuchen");
  }
  function open() {
    if (!chat.activeUser() || control.hidden) return;
    if (pane.hidden) {
      previousFocus = document.activeElement;
      chat.update(() => { pane.hidden = false; expanded(true); });
      scroll.scrollTop = savedScroll;
      viewport();
      if (refreshOnOpen) schedule(0);
    }
    term.focus({ preventScroll: true });
  }
  function close(restoreFocus = true) {
    if (pane.hidden) return;
    savedScroll = scroll.scrollTop;
    chat.update(() => { pane.hidden = true; expanded(false); });
    if (restoreFocus) {
      const fallback = wide.matches ? quick : openButton;
      const target = previousFocus instanceof HTMLElement && previousFocus !== document.body &&
        previousFocus.getClientRects().length && !pane.contains(previousFocus) ? previousFocus : fallback;
      target.focus({ preventScroll: true });
    }
  }
  function openFromQuick() {
    const { selectionStart, selectionEnd } = quick;
    open();
    if (document.activeElement === term) term.setSelectionRange(selectionStart, selectionEnd);
  }

  function excerpt(target, text, query) {
    const tokens = new Set(fold(query).match(word) || []);
    const matches = [...text.matchAll(word)].filter((match) => tokens.has(fold(match[0])));
    const first = matches[0]?.index || 0;
    const wordBoundary = text.lastIndexOf(" ", first - 18) + 1;
    const start = first > 36 ? (wordBoundary >= first - 36 ? wordBoundary : first) : 0;
    const end = Math.min(text.length, start + 145);
    let offset = start;
    if (start) target.append("…");
    for (const match of matches) {
      if (match.index + match[0].length > end) break;
      target.append(text.slice(offset, match.index), element("mark", match[0]));
      offset = match.index + match[0].length;
    }
    target.append(text.slice(offset, end));
    if (end < text.length) target.append("…");
  }
  function showCount(total) {
    count.hidden = !Number.isInteger(total);
    count.textContent = count.hidden ? "" : total + " Treffer";
    count.dataset.total = count.hidden ? "" : total;
  }
  function removeResult(row) {
    if (!row?.isConnected) return;
    row.remove();
    showCount(Math.max(0, Number(count.dataset.total) - 1));
  }
  async function jump(row, id) {
    const attempt = ++jumpRevision;
    const current = () => attempt === jumpRevision && !!chat.activeUser() && !pane.hidden && row.isConnected;
    const response = await chat.jump(id, {
      search: true,
      stillCurrent: current,
      beforeScroll() {
        latest.hidden = false;
        if (!wide.matches) close(false);
      },
    });
    if (response.error && current()) {
      if (response.error.includes("nicht verfügbar")) removeResult(row);
      status.textContent = response.error;
    }
  }
  function addResult(item, query) {
    const button = element("button", "", "chat-search-result");
    button.setAttribute("aria-description", "Zur Nachricht springen");
    button.dataset.mid = item.id;
    button.dataset.text = item.text;
    button.dataset.author = item.username;
    const avatar = element("span", item.avatar || item.username.slice(0, 2).toUpperCase(), "chat-search-avatar");
    avatar.setAttribute("aria-hidden", "true");
    const detail = element("span", "", "chat-search-detail");
    const header = element("span", "", "chat-search-result-heading");
    const time = element("time", date.format(new Date(item.at)));
    time.dateTime = item.at;
    header.append(element("strong", item.username), time);
    const snippet = element("span", "", "chat-search-excerpt");
    excerpt(snippet, item.text, query);
    detail.append(header, snippet);
    button.append(avatar, detail);
    button.addEventListener("click", () => void jump(button, item.id));
    results.append(button);
  }

  function schedule(delay = 300, keepResults = false) {
    clearTimeout(timer);
    refreshOnOpen = false;
    const attempt = ++revision;
    if (!keepResults) {
      scroll.scrollTop = savedScroll = 0;
      results.replaceChildren();
      showCount();
    }
    cursor = null;
    more.hidden = true;
    if (!term.value.trim() && !Object.values(applied).some(Boolean)) {
      status.textContent = "Gib einen Suchbegriff ein oder wähle einen Filter.";
      return;
    }
    status.textContent = "Suche läuft …";
    timer = setTimeout(() => void run(attempt, false, keepResults), delay);
  }
  async function run(attempt, append, keepScroll = false) {
    if (attempt !== revision || !chat.activeUser()) return;
    if (!chat.socket.connected) {
      status.textContent = "Die Verbindung zum Chat fehlt.";
      refreshOnOpen = true;
      return;
    }
    const query = term.value.trim();
    more.disabled = true;
    more.textContent = "Weitere Ergebnisse werden geladen …";
    if (append) status.textContent = "Weitere Ergebnisse werden geladen …";
    const data = await chat.ask("chatSearch", { term: query, ...applied, order: order.value, ...(append && { cursor }) });
    if (attempt !== revision) return;
    more.disabled = false;
    more.textContent = "Weitere Ergebnisse laden";
    if (data.error) {
      const retry = element("button", "Erneut versuchen", "voice-action");
      retry.addEventListener("click", () => {
        if (append) void run(++revision, true);
        else schedule(0, keepScroll);
      }, { once: true });
      status.replaceChildren(document.createTextNode(data.error + " "), retry);
      return;
    }
    const top = pane.hidden ? savedScroll : scroll.scrollTop;
    if (!append) results.replaceChildren();
    const seen = new Set([...results.children].map((row) => row.dataset.mid));
    for (const item of data.rows || []) if (!seen.has(item.id)) {
      seen.add(item.id);
      addResult(item, query);
    }
    if (keepScroll) {
      savedScroll = top;
      if (!pane.hidden) scroll.scrollTop = top;
    }
    cursor = data.cursor;
    more.hidden = !cursor;
    showCount(data.total);
    status.textContent = results.children.length ? "" : "Keine Nachrichten gefunden.";
  }
  function syncTerm(event) {
    (event.target === term ? quick : term).value = event.target.value;
    clear.hidden = !term.value;
    schedule();
  }
  function renderChips() {
    chips.replaceChildren();
    for (const [key, value] of Object.entries(applied)) {
      if (!value) continue;
      const label = filterLabels[key] + " " + (key === "author" ? value : calendarDay.format(new Date(value)));
      const chip = element("button", label + " ×", "chat-search-chip");
      chip.setAttribute("aria-label", "Filter entfernen: " + label);
      chip.addEventListener("click", () => {
        fields[key].value = "";
        delete applied[key];
        renderChips();
        filters.focus();
        schedule(0);
      });
      chips.append(chip);
    }
    chips.hidden = !chips.children.length;
  }
  function toggleFilters(open) {
    filters.setAttribute("aria-expanded", String(open));
    filterForm.hidden = !open;
    if (open) suggestAuthors();
  }
  function suggestAuthors() {
    const attempt = ++authorRevision;
    clearTimeout(authorTimer);
    $("Authors").replaceChildren();
    authorTimer = setTimeout(async () => {
      if (!chat.activeUser() || pane.hidden || filterForm.hidden || !chat.socket.connected) return;
      const { names = [] } = await chat.ask("chatSearchAuthors", { prefix: fields.author.value.trim() });
      if (attempt === authorRevision) $("Authors").replaceChildren(...names.map((name) => {
        const option = element("option", name);
        option.value = name;
        return option;
      }));
    }, 300);
  }

  $("Close").addEventListener("click", () => close());
  openButton.addEventListener("click", () => {
    if (pane.hidden) open();
    else {
      previousFocus = wide.matches ? quick : openButton;
      close();
    }
  });
  quick.addEventListener("click", openFromQuick);
  quick.addEventListener("keydown", (event) => {
    if (event.key === "Enter") { event.preventDefault(); open(); schedule(0); }
  });
  quick.addEventListener("input", (event) => {
    syncTerm(event);
    openFromQuick();
  });
  term.addEventListener("input", syncTerm);
  $("Query").addEventListener("submit", (event) => { event.preventDefault(); schedule(0); });
  clear.addEventListener("click", () => { term.value = ""; syncTerm({ target: term }); term.focus(); });
  order.addEventListener("change", () => schedule(0));
  more.addEventListener("click", () => { if (cursor && !more.disabled) void run(++revision, true); });
  filters.addEventListener("click", () => toggleFilters(filterForm.hidden));
  fields.author.addEventListener("input", suggestAuthors);
  filterForm.addEventListener("submit", (event) => {
    event.preventDefault();
    applied = Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, field.value.trim()]));
    toggleFilters(false);
    renderChips();
    filters.focus();
    schedule(0);
  });
  $("ResetFilters").addEventListener("click", () => { filterForm.reset(); applied = {}; renderChips(); schedule(0); suggestAuthors(); });
  latest.addEventListener("click", () => {
    latest.hidden = true;
    messages.scrollTop = messages.scrollHeight;
    messages.focus({ preventScroll: true });
  });
  messages.addEventListener("scroll", () => {
    if (messages.scrollHeight - messages.clientHeight - messages.scrollTop <= 24) latest.hidden = true;
  });
  document.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || document.body.matches(".calendar-active, .games-active") ||
        document.querySelector("dialog[open], .chat-flyout:not([hidden])")) return;
    if (event.key.toLowerCase() === "k" && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey &&
        chat.activeUser() && !control.hidden) {
      event.preventDefault();
      open();
    } else if (event.key === "Escape" && !pane.hidden) {
      event.preventDefault();
      close();
    } else if (event.key === "Tab" && !pane.hidden && !wide.matches) {
      const tabbable = [...pane.querySelectorAll("button:not(:disabled), input, select")].filter((node) => node.getClientRects().length);
      const first = tabbable[0], last = tabbable.at(-1), active = document.activeElement;
      if (event.shiftKey && (active === first || !pane.contains(active))) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (active === last || !pane.contains(active))) { event.preventDefault(); first.focus(); }
    }
  });

  function recheck() {
    if (pane.hidden) {
      refreshOnOpen = Boolean(term.value.trim() || Object.values(applied).some(Boolean));
      clearTimeout(timer);
      revision++;
    } else schedule(300, true);
  }
  chat.socket.on("adminMessageDeleted", ({ id }) => {
    removeResult([...results.children].find((row) => row.dataset.mid === id));
    recheck();
  });
  chat.socket.on("blockedUsers", () => {
    results.replaceChildren();
    showCount();
    recheck();
  });
  chat.socket.on("chatEntryChanged", (data) => {
    if (typeof data.msg === "string" &&
        [...results.children].some((row) => row.dataset.mid === data._id && row.dataset.text !== data.msg)) recheck();
  });
  chat.socket.on("updateUserList", ({ online = [], offline = [] }) => {
    if (!results.children.length) return;
    const banned = new Set([...online, ...offline].filter((user) => user.banned).map((user) => user.username));
    const stale = [...results.children].filter((row) => banned.has(row.dataset.author));
    for (const row of stale) removeResult(row);
    if (stale.length) { $("Authors").replaceChildren(); recheck(); }
  });
  chat.socket.on("loadHistory", (_rows, _cursor, cleared) => { if (cleared) { results.replaceChildren(); showCount(); recheck(); } });
  wide.addEventListener("change", position);
  window.visualViewport?.addEventListener("resize", viewport);
  window.visualViewport?.addEventListener("scroll", viewport);
  position();

  function reset() {
    close(false);
    clearTimeout(authorTimer);
    authorRevision++;
    jumpRevision++;
    savedScroll = 0;
    previousFocus = null;
    quick.value = term.value = "";
    clear.hidden = true;
    filterForm.reset();
    $("Authors").replaceChildren();
    toggleFilters(false);
    order.value = "new";
    applied = {};
    latest.hidden = true;
    renderChips();
    schedule();
  }
  reset();
  return { reset, isOpen: () => !pane.hidden, isHistorical: () => !latest.hidden };
}
