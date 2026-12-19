function attachCommunityChat({ socket, activeUser, isAdmin, show, load, update }) {
  const $ = (id) => document.getElementById(id);
  const messages = $("messages"), input = $("messageInput"), preview = $("chatCompose"), names = $("mentionNames");
  const menu = $("chatActionMenu"), picker = $("chatReactionMenu");
  const pins = $("chatPinsPanel"), pinTrigger = $("chatPins"), pinItems = pins.querySelector(".chat-pins-list");
  const emojis = [
    ["👍", "Daumen hoch"], ["❤️", "Herz"], ["😂", "Lachen"], ["🎉", "Feiern"], ["😮", "Überrascht"], ["💡", "Idee"],
    ["🙌", "Jubel"], ["✨", "Funkeln"], ["🔥", "Feuer"], ["✅", "Erledigt"], ["👀", "Augen"], ["🤝", "Einverstanden"],
  ];
  const paths = {
    react: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM8 14a4 4 0 0 0 8 0M9 10h.01M15 10h.01",
    reply: "m10 17-6-5 6-5v4h5a5 5 0 0 1 5 5v2m-10-1v-3",
    more: "M5 12h.01M12 12h.01M19 12h.01",
    pin: "m16 3 5 5-3 1-3 4v3l-2 2-7-7 2-2h3l4-3 1-3ZM9 15l-5 5",
    edit: "m4 16 11-11 4 4L8 20H4v-4Zm9-9 4 4",
    delete: "M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5",
    flag: "M5 21V4m0 1c6-4 8 4 14 0v9c-6 4-8-4-14 0",
    close: "m6 6 12 12M18 6 6 18",
  };
  let editing, replying, timer, suggestions = [], selection = 0, overlay, pointer, positionFrame, pinRevision = 0, pinTimer;
  let highlighted, highlightTimer;
  const rowFor = (id) => [...messages.querySelectorAll(".message[data-mid]")].find((row) => row.dataset.mid === id);
  function button(label, fn, className = "") {
    const node = document.createElement("button");
    node.type = "button";
    node.textContent = label;
    node.className = className;
    if (fn) node.addEventListener("click", fn);
    return node;
  }
  function icon(name) {
    const namespace = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(namespace, "svg");
    const shape = document.createElementNS(namespace, "path");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    shape.setAttribute("d", paths[name]);
    svg.append(shape);
    return svg;
  }
  function iconButton(label, name, fn, withText = false) {
    const node = button("", fn, withText ? "chat-menu-btn" : "chat-icon-btn");
    node.append(icon(name));
    if (withText) node.append(document.createTextNode(label));
    node.setAttribute("aria-label", label);
    if (!withText) node.title = label;
    return node;
  }
  function ask(event, payload) {
    if (!activeUser() || !socket.connected) return Promise.resolve({ error: "Verbindung zum Chat fehlt." });
    const user = activeUser();
    return new Promise((resolve) => socket.timeout(6000).emit(event, payload, (error, value) =>
      resolve(user !== activeUser() ? { error: "Die Sitzung hat sich geändert." } :
        error || !value ? { error: "Keine Antwort vom Chat." } : value)));
  }
  async function mutate(data, success) {
    const result = await ask("chatMutate", data);
    if (result.error) show(result.error);
    else if (success) show(success);
    return !result.error;
  }
  function place() {
    if (!overlay) return;
    const { surface, anchor, point, row } = overlay;
    const box = anchor.getBoundingClientRect();
    const scroller = messages.getBoundingClientRect();
    if (!anchor.isConnected || (row && (row.hidden || box.bottom <= scroller.top || box.top >= scroller.bottom))) {
      closeOverlay();
      return;
    }
    const viewport = window.visualViewport;
    const left = (viewport?.offsetLeft || 0) + 10;
    const top = (viewport?.offsetTop || 0) + 10;
    const right = left + (viewport?.width || document.documentElement.clientWidth) - 20;
    const bottom = top + (viewport?.height || window.innerHeight) - 20;
    const x = point ? box.left + point.x : box.left;
    const upper = point ? box.top + point.y : box.top;
    const lower = point ? upper : box.bottom;
    const below = bottom - lower - 6, above = upper - top - 6;
    const opensBelow = surface.scrollHeight + 2 <= below || below >= above;
    surface.style.maxHeight = Math.max(48, opensBelow ? below : above) + "px";
    const size = surface.getBoundingClientRect();
    surface.style.left = Math.max(left, Math.min(x, right - size.width)) + "px";
    surface.style.top = Math.max(top, Math.min(opensBelow ? lower + 6 : upper - size.height - 6, bottom - size.height)) + "px";
  }
  function schedulePosition() {
    if (!overlay || positionFrame) return;
    positionFrame = requestAnimationFrame(() => { positionFrame = 0; place(); });
  }
  function closeOverlay(restoreFocus = false) {
    if (!overlay) return;
    const { surface, trigger, row } = overlay;
    overlay = null;
    if (surface.hidePopover && surface.matches(":popover-open")) surface.hidePopover();
    surface.hidden = true;
    trigger?.setAttribute("aria-expanded", "false");
    row?.classList.remove("chat-actions-open");
    if (surface === pins) { pinRevision++; clearTimeout(pinTimer); }
    if (restoreFocus && trigger?.isConnected) trigger.focus({ preventScroll: true });
  }
  function openOverlay(surface, anchor, trigger, { row, point } = {}) {
    if (overlay?.surface === surface && overlay.trigger === trigger && !point) {
      closeOverlay(true);
      return false;
    }
    closeOverlay();
    overlay = { surface, anchor, trigger, row, point };
    row?.classList.add("chat-actions-open");
    trigger?.setAttribute("aria-expanded", "true");
    surface.style.maxHeight = "";
    surface.hidden = false;
    surface.showPopover?.();
    place();
    return true;
  }
  function clearHighlight() {
    clearTimeout(highlightTimer);
    highlighted?.classList.remove("chat-highlight", "chat-search-highlight");
    highlighted = null;
  }
  async function jump(id, { search = false, beforeScroll, stillCurrent = () => true } = {}) {
    closeOverlay();
    const fail = (error) => search ? { error } : show(error);
    let node = rowFor(id);
    if (search || !node || node.hidden) {
      const result = await ask("chatTarget", search ? { id, search: true } : { id });
      if (!stillCurrent()) return {};
      if (result.error) return fail(result.error);
      load(result);
      node = rowFor(id);
    }
    if (!node || node.hidden) return fail("Die Nachricht ist nicht mehr verfügbar.");
    beforeScroll?.();
    const area = messages.getBoundingClientRect(), target = node.getBoundingClientRect();
    messages.scrollTop += target.top - area.top - (messages.clientHeight - target.height) / 2;
    clearHighlight();
    highlighted = node;
    node.classList.toggle("chat-search-highlight", search);
    node.classList.add("chat-highlight");
    highlightTimer = setTimeout(clearHighlight, search ? 2000 : 1100);
    if (!search || !$("chatSearchPanel").contains(document.activeElement)) node.focus({ preventScroll: true });
    return { ok: true };
  }
  function excerpt(username, text) {
    const content = document.createElement("span");
    content.className = "chat-excerpt";
    const author = document.createElement("strong"), body = document.createElement("span");
    author.textContent = username;
    body.textContent = text;
    content.append(author, body);
    return content;
  }
  function clearDraft() {
    if (!replying) return;
    replying = null;
    update(() => { preview.hidden = true; preview.replaceChildren(); });
  }
  function showDraft(data) {
    replying = data._id;
    update(() => {
      preview.hidden = false;
      preview.replaceChildren(excerpt("Antwort an " + data.username, data.msg.slice(0, 100)),
        iconButton("Abbrechen", "close", () => { clearDraft(); input.focus({ preventScroll: true }); }));
    });
  }
  function startReply(data) {
    closeOverlay();
    showDraft(data);
    input.focus({ preventScroll: true });
  }
  function cancelEdit(restoreFocus = true) {
    if (!editing) return;
    const { row, form, text } = editing;
    editing = null;
    update(() => {
      form.remove();
      text.hidden = false;
      row.classList.remove("chat-editing");
      row.style.removeProperty("--chat-edit-width");
    });
    if (restoreFocus && row.isConnected) row.querySelector(".chat-more")?.focus({ preventScroll: true });
  }
  function startEdit(row, data) {
    closeOverlay();
    cancelEdit(false);
    const text = row.querySelector(".msg-text");
    const width = row.getBoundingClientRect().width;
    const form = document.createElement("form"), field = document.createElement("textarea");
    form.className = "chat-inline-edit";
    field.value = data.msg;
    field.maxLength = 200;
    field.rows = Math.max(2, Math.min(7, Math.ceil(text.getBoundingClientRect().height / 20)));
    field.setAttribute("aria-label", "Nachricht bearbeiten");
    const controls = document.createElement("div");
    controls.className = "chat-edit-controls";
    const save = button("Speichern", null, "chat-primary");
    save.type = "submit";
    controls.append(button("Abbrechen", () => cancelEdit(), "chat-secondary"), save);
    form.append(field, controls);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const current = editing;
      if (!field.value.trim() || save.disabled) return field.focus();
      save.disabled = true;
      if (await mutate({ id: data._id, action: "edit", text: field.value }) && editing === current) cancelEdit();
      save.disabled = false;
    });
    editing = { row, form, text };
    update(() => {
      row.style.setProperty("--chat-edit-width", width + "px");
      row.classList.add("chat-editing");
      text.hidden = true;
      text.after(form);
    });
    field.focus({ preventScroll: true });
    field.setSelectionRange(field.value.length, field.value.length);
  }
  function add(row, data) {
    if (!data._id || (!data.kind && !Object.hasOwn(data, "own"))) return false;
    row.classList.add("chat-entry");
    row.tabIndex = -1;
    const identity = row.querySelector(".msg-identity");
    const avatar = row.querySelector(".msg-avatar");
    if (identity && avatar) {
      const author = document.createElement("span");
      author.className = "chat-author";
      avatar.before(author);
      author.append(avatar, identity);
    }
    if (!data.kind || isAdmin()) {
      row.classList.add("chat-actionable");
      const toolbar = document.createElement("div");
      toolbar.className = "chat-toolbar";
      toolbar.setAttribute("role", "group");
      toolbar.setAttribute("aria-label", "Aktionen zur Nachricht");
      const more = iconButton("Nachrichtenaktionen", "more", () => openActions(row, more));
      more.classList.add("chat-more");
      more.setAttribute("aria-controls", menu.id);
      more.setAttribute("aria-expanded", "false");
      if (!data.kind) {
        row.classList.add("chat-entry-message");
        const reaction = iconButton("Reagieren", "react", () => openReactions(row));
        reaction.setAttribute("aria-controls", picker.id);
        reaction.setAttribute("aria-expanded", "false");
        toolbar.append(reaction, iconButton("Antworten", "reply", () => startReply(row.communityMessage)));
      }
      toolbar.append(more);
      row.append(toolbar);
    }
    paint(row, data);
    return true;
  }
  function paint(row, data) {
    const text = row.querySelector(".msg-text");
    const previous = row.communityMessage;
    if ((previous?.reactionRevision ?? 0) > (data.reactionRevision ?? 0)) {
      data = { ...data, reactions: previous.reactions, reactionRevision: previous.reactionRevision };
    }
    row.communityMessage = { ...data, msg: data.msg ?? text.textContent };
    text.textContent = row.communityMessage.msg;
    const header = row.querySelector(".msg-header");
    const mark = header.querySelector(".chat-pin-mark");
    if (data.pinned && !mark) {
      const pin = document.createElement("span");
      pin.className = "chat-pin-mark";
      pin.title = "Angepinnt";
      pin.setAttribute("aria-label", "Angepinnt");
      pin.append(icon("pin"));
      header.append(pin);
    } else if (!data.pinned) mark?.remove();
    const edited = header.querySelector(".chat-edited");
    if (data.editedAt && !edited) {
      const label = document.createElement("span");
      label.className = "chat-edited";
      label.textContent = "Bearbeitet";
      header.append(label);
    } else if (!data.editedAt) edited?.remove();
    if (JSON.stringify(previous?.reply) !== JSON.stringify(data.reply)) {
      row.querySelector(".chat-quote")?.remove();
      if (data.reply) {
        const quote = button("", () => jump(data.reply.id), "chat-quote");
        if (data.reply.unavailable) quote.textContent = "Nachricht nicht verfügbar";
        else quote.append(excerpt(data.reply.username, data.reply.text));
        quote.disabled = Boolean(data.reply.unavailable);
        text.before(quote);
      }
    }
    let reactions = row.querySelector(".chat-reacts");
    const votes = data.reactions || [];
    if (!votes.length) {
      if (reactions?.contains(document.activeElement)) row.querySelector(".chat-more")?.focus({ preventScroll: true });
      reactions?.remove();
      return;
    }
    if (!reactions) {
      reactions = document.createElement("div");
      reactions.className = "chat-reacts";
      reactions.setAttribute("aria-label", "Reaktionen");
      row.insertBefore(reactions, row.querySelector(".chat-toolbar"));
    }
    const existing = new Map([...reactions.children].map((chip) => [chip.dataset.emoji, chip]));
    votes.forEach(({ emoji, count, own }, index) => {
      const chip = existing.get(emoji) || button("", (event) => react(row, emoji, event.currentTarget), "chat-chip");
      chip.dataset.emoji = emoji;
      chip.textContent = emoji + " " + count;
      const label = emojis.find(([value]) => value === emoji)?.[1] || emoji;
      chip.setAttribute("aria-label", label + ", " + count + (count === 1 ? " Reaktion" : " Reaktionen"));
      chip.setAttribute("aria-pressed", String(own));
      if (reactions.children[index] !== chip) reactions.insertBefore(chip, reactions.children[index] || null);
      existing.delete(emoji);
    });
    for (const chip of existing.values()) {
      if (document.activeElement === chip) row.querySelector(".chat-more")?.focus({ preventScroll: true });
      chip.remove();
    }
  }
  async function react(row, emoji, trigger) {
    const data = row.communityMessage;
    const active = !data.reactions?.find((item) => item.emoji === emoji)?.own;
    if (trigger.disabled) return;
    trigger.disabled = true;
    const current = overlay;
    if (await mutate({ id: data._id, action: "react", emoji, active }) && overlay === current && current?.surface === picker) closeOverlay(true);
    trigger.disabled = false;
  }
  function openReactions(row) {
    const reaction = row.querySelector('[aria-controls="chatReactionMenu"]');
    const anchor = reaction?.getClientRects().length ? reaction : row.querySelector(".chat-more");
    const title = document.createElement("p"), grid = document.createElement("div");
    title.className = "chat-menu-label";
    title.textContent = "Reagieren";
    grid.className = "chat-emoji-grid";
    function render(expanded) {
      grid.replaceChildren(...emojis.slice(0, expanded ? emojis.length : 6).map(([emoji, label]) => {
        const choice = button(emoji, (event) => react(row, emoji, event.currentTarget), "chat-emoji");
        choice.setAttribute("aria-label", label);
        choice.title = label;
        choice.setAttribute("aria-pressed", String(Boolean(row.communityMessage.reactions?.find((item) => item.emoji === emoji)?.own)));
        return choice;
      }));
      if (expanded) {
        extra.remove();
        grid.children[6]?.focus({ preventScroll: true });
        place();
      }
    }
    const extra = button("Weitere Emojis", () => render(true), "chat-secondary");
    render(false);
    picker.replaceChildren(title, grid, extra);
    if (openOverlay(picker, anchor, anchor, { row })) grid.firstElementChild?.focus({ preventScroll: true });
  }
  function confirmDelete(row, data) {
    const title = document.createElement("strong"), summary = document.createElement("p");
    title.textContent = "Nachricht löschen?";
    summary.className = "chat-delete-preview";
    summary.textContent = data.msg;
    const confirmButton = button("Löschen", async () => {
      confirmButton.disabled = true;
      if (!await mutate({ id: data._id, action: data.own ? "delete" : "moderateDelete" }, "Nachricht gelöscht.")) confirmButton.disabled = false;
      else if (overlay?.row === row) closeOverlay();
    }, "chat-danger");
    const controls = document.createElement("div");
    controls.className = "chat-edit-controls";
    const cancel = button("Abbrechen", () => closeOverlay(true), "chat-secondary");
    controls.append(cancel, confirmButton);
    menu.replaceChildren(title, summary, controls);
    place();
    cancel.focus({ preventScroll: true });
  }
  function reportMessage(data) {
    const label = document.createElement("label"), field = document.createElement("textarea");
    label.textContent = "Warum möchtest du die Nachricht melden?";
    field.maxLength = 240;
    field.rows = 3;
    label.append(field);
    const controls = document.createElement("div");
    controls.className = "chat-edit-controls";
    controls.append(button("Abbrechen", () => closeOverlay(true), "chat-secondary"), button("Melden", () => {
      if (!field.value.trim()) return field.focus();
      socket.emit("reportMessage", { messageId: data._id, reason: field.value.trim() });
      closeOverlay(true);
    }, "chat-primary"));
    menu.replaceChildren(label, controls);
    place();
    field.focus({ preventScroll: true });
  }
  function openActions(row, trigger, point) {
    const data = row.communityMessage;
    if (!data || row.hidden) return;
    const actions = [];
    if (!data.kind) actions.push(iconButton("Reagieren", "react", () => openReactions(row), true),
      iconButton("Antworten", "reply", () => startReply(data), true));
    if (data.own) actions.push(iconButton("Bearbeiten", "edit", () => startEdit(row, data), true));
    if (!data.own && !data.kind) actions.push(iconButton("Melden", "flag", () => reportMessage(data), true));
    if (isAdmin()) actions.push(iconButton(data.pinned ? "Pin entfernen" : "Anpinnen", "pin", async () => {
      closeOverlay(true);
      await mutate({ id: data._id, action: "pin", pinned: !data.pinned }, data.pinned ? "Pin entfernt." : "Nachricht angepinnt.");
    }, true));
    if (data.own || isAdmin()) {
      const remove = iconButton("Löschen", "delete", () => confirmDelete(row, data), true);
      remove.classList.add("chat-menu-danger");
      actions.push(remove);
    }
    menu.replaceChildren(...actions);
    if (openOverlay(menu, point ? row : trigger, trigger, { row, point })) actions[0]?.focus({ preventScroll: true });
  }
  function updateRefs(data) {
    for (const row of messages.querySelectorAll(".chat-entry-message")) {
      const entry = row.communityMessage;
      if (entry?.reply?.id !== data._id) continue;
      paint(row, { ...entry, reply: data.msg ? { id: data._id, username: data.username, text: data.msg.slice(0, 100) } : { unavailable: true } });
    }
  }
  function schedulePins() {
    if (overlay?.surface !== pins) return;
    clearTimeout(pinTimer);
    pinTimer = setTimeout(showPins, 140);
  }
  socket.on("chatEntryChanged", (data) => {
    if (!activeUser()) return;
    const row = rowFor(data._id);
    update(() => {
      if (row) paint(row, data);
      updateRefs(data);
    });
    if (replying === data._id && data.msg) showDraft(data);
    if (data.pinned) schedulePins();
  });
  socket.on("adminMessageDeleted", ({ id }) => {
    update(() => updateRefs({ _id: id }));
    if (replying === id) clearDraft();
    if (editing?.row.dataset.mid === id) cancelEdit(false);
    if (overlay?.row?.dataset.mid === id) closeOverlay();
    if ([...pinItems.children].some((item) => item.dataset.mid === id)) schedulePins();
  });
  socket.on("blockedUsers", (blocked) => {
    update(() => {
      for (const row of messages.querySelectorAll(".chat-entry-message")) {
        const entry = row.communityMessage;
        if (blocked.includes(entry?.reply?.username)) paint(row, { ...entry, reply: { unavailable: true } });
      }
    });
    if (overlay?.row?.hidden) closeOverlay();
    schedulePins();
  });
  socket.on("loadHistory", (_rows, _cursor, cleared) => {
    if (cleared) { if (overlay?.row) closeOverlay(); clearDraft(); cancelEdit(false); schedulePins(); }
  });
  function pointAt(row, x, y) {
    const bounds = row.getBoundingClientRect();
    return { x: x - bounds.left, y: y - bounds.top };
  }
  const actionable = (node) => !document.body.classList.contains("community-chat-disabled") && node.closest(".chat-actionable");
  messages.addEventListener("contextmenu", (event) => {
    const row = actionable(event.target);
    if (!row || event.target.closest("textarea, input") || window.getSelection()?.isCollapsed === false) return;
    event.preventDefault();
    const point = event.clientX || event.clientY ? pointAt(row, event.clientX, event.clientY) : undefined;
    openActions(row, row.querySelector(".chat-more"), point);
  });
  function cancelPointer() {
    clearTimeout(pointer?.timer);
    pointer = null;
  }
  messages.addEventListener("pointerdown", (event) => {
    cancelPointer();
    const row = actionable(event.target);
    if (!row || event.pointerType !== "touch" || event.target.closest("button, textarea, input, a")) return;
    const { clientX: x, clientY: y } = event;
    pointer = { x, y, timer: setTimeout(() => {
      if (row.isConnected && !row.hidden) openActions(row, row.querySelector(".chat-more"), pointAt(row, x, y));
      pointer = null;
    }, 500) };
  });
  messages.addEventListener("pointermove", (event) => {
    if (pointer && Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > 10) cancelPointer();
  });
  for (const event of ["pointerup", "pointercancel"]) document.addEventListener(event, cancelPointer);
  document.addEventListener("pointerdown", (event) => {
    if (overlay && !overlay.surface.contains(event.target) && !overlay.trigger?.contains(event.target)) closeOverlay();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      if (overlay) { event.preventDefault(); closeOverlay(true); }
      else if (editing && editing.form.contains(event.target)) { event.preventDefault(); cancelEdit(); }
      return;
    }
    if (!overlay?.surface.contains(event.target) || event.target.matches("textarea,input")) return;
    if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    const buttons = [...overlay.surface.querySelectorAll("button:not(:disabled)")];
    if (!buttons.length) return;
    const current = buttons.indexOf(document.activeElement);
    const step = ["ArrowDown", "ArrowRight"].includes(event.key) ? 1 : -1;
    const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (current + step + buttons.length) % buttons.length;
    event.preventDefault();
    buttons[next].focus();
  });
  messages.addEventListener("scroll", schedulePosition, { passive: true });
  window.addEventListener("resize", schedulePosition);
  window.visualViewport?.addEventListener("resize", schedulePosition);
  window.visualViewport?.addEventListener("scroll", schedulePosition);
  function token() {
    return /(?:^|\s)@([\p{L}\p{N}_-]{1,20})$/u.exec(input.value.slice(0, input.selectionStart));
  }
  function choose(name) {
    const match = token();
    if (!match) return;
    const end = input.selectionStart;
    input.setRangeText("@" + name + " ", end - match[1].length - 1, end, "end");
    suggestions = [];
    renderNames();
    input.focus();
  }
  function renderNames() {
    names.replaceChildren(...suggestions.map((name, index) => {
      const node = button("@" + name, () => choose(name));
      node.id = "mention-option-" + index;
      node.tabIndex = -1;
      node.setAttribute("role", "option");
      node.setAttribute("aria-selected", String(index === selection));
      return node;
    }));
    names.hidden = !suggestions.length;
    input.setAttribute("aria-expanded", String(!names.hidden));
    if (names.hidden) input.removeAttribute("aria-activedescendant");
    else input.setAttribute("aria-activedescendant", "mention-option-" + selection);
  }
  input.addEventListener("input", () => {
    clearTimeout(timer);
    const match = token();
    if (!match) { suggestions = []; renderNames(); return; }
    timer = setTimeout(async () => {
      const { names: values } = await ask("chatNames", { prefix: match[1] });
      if (token()?.[1] !== match[1]) return;
      suggestions = values || [];
      selection = 0;
      renderNames();
    }, 250);
  });
  function keys(event) {
    if (names.hidden) {
      if (event.key === "Escape" && replying && !event.defaultPrevented) { clearDraft(); return true; }
      return false;
    }
    if (["ArrowDown", "ArrowUp"].includes(event.key)) {
      selection = (selection + suggestions.length + (event.key === "ArrowDown" ? 1 : -1)) % suggestions.length;
      renderNames();
    } else if (event.key === "Enter") choose(suggestions[selection]);
    else if (event.key === "Escape") { suggestions = []; renderNames(); }
    else return false;
    event.preventDefault();
    return true;
  }
  async function showPins() {
    const attempt = ++pinRevision;
    const result = await ask("chatPins");
    if (attempt !== pinRevision || overlay?.surface !== pins) return;
    const focused = document.activeElement?.dataset.mid;
    pinItems.replaceChildren(...(result.rows || []).map(({ id, username, text }) => {
      const item = button("", () => jump(id), "chat-pin-item");
      item.dataset.mid = id;
      item.append(icon("pin"), excerpt(username, text));
      return item;
    }));
    if (!result.rows?.length) pinItems.textContent = result.error || "Keine angepinnten Nachrichten.";
    if (focused) [...pinItems.children].find((item) => item.dataset.mid === focused)?.focus({ preventScroll: true });
    place();
  }
  pinTrigger.addEventListener("click", () => {
    if (!openOverlay(pins, pinTrigger, pinTrigger)) return;
    pinItems.textContent = "Pins werden geladen …";
    pins.querySelector(".chat-pins-close").focus({ preventScroll: true });
    void showPins();
  });
  pins.querySelector(".chat-pins-close").addEventListener("click", () => closeOverlay(true));
  socket.on("chatPinsChanged", schedulePins);
  return {
    add, jump, ask, keys, socket, activeUser, update,
    reset() {
      clearTimeout(timer);
      clearHighlight();
      cancelPointer();
      clearDraft();
      cancelEdit(false);
      suggestions = [];
      renderNames();
      closeOverlay();
    },
    send(text) {
      socket.emit("chatMessage", replying ? { text, replyTo: replying } : text);
      clearDraft();
      return true;
    },
  };
}
function showCommunityDialog(dialog) {
  if (dialog.open) return;
  const state = { ...history.state, cucuriDialog: dialog.id };
  if (history.state?.cucuriDialog) history.replaceState(state, "");
  else history.pushState(state, "");
  dialog.addEventListener("close", () => {
    if (history.state?.cucuriDialog === dialog.id) history.back();
  }, { once: true });
  dialog.showModal();
}
window.addEventListener("popstate", () => {
  for (const id of ["soundboardPanel"]) {
    const dialog = document.getElementById(id);
    if (dialog?.open && history.state?.cucuriDialog !== id) dialog.close();
  }
});
