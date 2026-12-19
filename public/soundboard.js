function attachSoundboard({ socket, room, activeUser, blocked, settings, ask }) {
  const byId = new Map();
  const panel = document.getElementById("soundboardPanel");
  const backdrop = document.getElementById("soundboardBackdrop");
  const list = panel.querySelector(".soundboard-sounds");
  const empty = panel.querySelector(".soundboard-empty");
  const search = panel.querySelector("input[type=search]");
  const clear = panel.querySelector("[data-sb-clear]");
  const filters = panel.querySelector(".soundboard-filters");
  const preferences = panel.querySelector("#soundboardPreferences");
  const preferenceToggle = panel.querySelector("[data-sb-settings]");
  const level = panel.querySelector("input[type=range]");
  const mute = panel.querySelector("input[type=checkbox]");
  const output = panel.querySelector("output");
  const settingsLevel = document.getElementById("settingsSoundboardVolume");
  const settingsMute = document.getElementById("settingsSoundboardMute");
  const status = panel.querySelector("[role=status]");
  const [statusText, statusTimer] = status.children;
  const playback = panel.querySelector(".soundboard-playing");
  const modes = [...panel.querySelectorAll("[data-sb-mode]")];
  const toggles = [...document.querySelectorAll(".soundboard-toggle")];
  const voiceLabels = [...document.querySelectorAll(".voice-soundboard-playback")];
  const compact = matchMedia("(max-width: 680px), (max-width: 1024px) and (max-height: 540px) and (orientation: landscape)");
  const tiles = new Map();
  const favoritePending = new Set();
  const waveform = "M3 11v2m4-5v8m5-12v16m5-12v8m4-5v2";
  let anchor, category = "Alle", mode = "room", enabled = true, user, joined, access;
  let favorites = new Set(), preferenceVersion = -1;
  let audio, current, roomPlayback, roomTimer, cooldownTimer, requestPending, generation = 0;
  let waitUntil = 0, waitText = "", lastPreview = -Infinity, lastSequence = 0;
  const storeKey = () => "cucuri-soundboard:" + user;

  function glyph(shape) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    const path = document.createElementNS(ns, "path");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    path.setAttribute("d", shape);
    svg.append(path);
    return svg;
  }
  function button(className, label) {
    const node = document.createElement("button");
    node.type = "button";
    node.className = className;
    if (label) node.textContent = label;
    return node;
  }
  function reposition() {
    if (!anchor || panel.hidden) return;
    if (!anchor.getClientRects().length || anchor.closest("[aria-hidden='true']")) { close(false); return; }
    backdrop.hidden = !compact.matches;
    panel.setAttribute("aria-modal", String(compact.matches));
    if (compact.matches) return;
    const rect = anchor.getBoundingClientRect();
    const viewport = window.visualViewport;
    const left = viewport?.offsetLeft || 0, top = viewport?.offsetTop || 0;
    const right = left + (viewport?.width || innerWidth), bottom = top + (viewport?.height || innerHeight);
    const gap = 10;
    const width = panel.offsetWidth, height = panel.offsetHeight;
    const voiceLeft = anchor.closest(".voice-panel").getBoundingClientRect().left;
    const beside = voiceLeft - width - gap;
    const x = beside >= left + gap ? beside : Math.min(right - width - gap, rect.right + gap);
    const y = Math.min(bottom - height - gap, rect.top - 14);
    panel.style.setProperty("--sb-x", Math.max(left + gap, x) + "px");
    panel.style.setProperty("--sb-y", Math.max(top + gap, y) + "px");
  }
  function close(focus = true) {
    if (panel.hidden) return;
    const previous = anchor;
    anchor = null;
    panel.hidden = backdrop.hidden = true;
    if (current?.preview) stopAudio();
    for (const toggle of toggles) toggle.setAttribute("aria-expanded", "false");
    if (focus && previous?.getClientRects().length && !previous.closest("[aria-hidden='true']")) previous.focus();
  }
  function open(toggle) {
    if (!joined) return;
    if (anchor === toggle) { close(); return; }
    for (const item of toggles) item.setAttribute("aria-expanded", String(item === toggle));
    anchor = toggle;
    panel.hidden = false;
    setMode(mode);
    reposition();
    (compact.matches || !byId.size ? panel.querySelector("h2") : search).focus({ preventScroll: true });
  }
  function stopAudio() {
    const previous = audio;
    audio = current = null;
    if (previous) {
      previous.pause();
      previous.removeAttribute("src");
      previous.load();
    }
    announce();
  }
  function announce() {
    for (const label of voiceLabels) {
      label.hidden = !roomPlayback;
      if (roomPlayback) {
        const { name, sound } = roomPlayback;
        label.replaceChildren(glyph(waveform), document.createTextNode(name + " spielt „" + byId.get(sound).name + "“"));
      }
    }
    const playing = roomPlayback || current;
    playback.hidden = !playing;
    if (playing) playback.textContent = roomPlayback
      ? roomPlayback.name + " spielt „" + byId.get(roomPlayback.sound).name + "“"
      : "Vorschau · " + byId.get(playing.sound).name;
    updateTiles();
  }
  function stopRoom() {
    clearTimeout(roomTimer);
    roomPlayback = null;
    if (current && !current.preview) stopAudio();
    else announce();
  }
  function volume() {
    const base = settings();
    return !base.enabled || mute.checked ? 0 : Number(level.value) / 100 * base.master;
  }
  function applyVolume() {
    output.textContent = level.value + " %";
    settingsLevel.value = level.value;
    settingsMute.checked = mute.checked;
    if (audio && !volume()) stopAudio();
    else if (audio) audio.volume = volume();
  }
  function readLocal() {
    let saved;
    try { saved = JSON.parse(localStorage.getItem(storeKey())); } catch {}
    level.value = Number.isFinite(saved?.volume) ? Math.min(100, Math.max(0, saved.volume)) : 40;
    mute.checked = saved?.muted === true;
    applyVolume();
  }
  function save() {
    if (user) {
      try { localStorage.setItem(storeKey(), JSON.stringify({ volume: Number(level.value), muted: mute.checked })); } catch {}
    }
    applyVolume();
  }
  function setPreferences(value) {
    if (!activeUser() || value.version < preferenceVersion) return;
    preferenceVersion = value.version;
    favorites = new Set(value.favorites.filter((id) => byId.has(id)));
    updateTiles();
  }
  function updateStatus(text = "", seconds = 0) {
    const message = !enabled ? "Das Soundboard wurde deaktiviert." : mode === "room" && access && !access.allowed
      ? "Raumwiedergabe ist gesperrt." + (byId.size ? " Du kannst Sounds privat anhören." : "") : text;
    if (statusText.textContent !== message) statusText.textContent = message;
    statusTimer.hidden = !seconds || message !== text;
    if (!statusTimer.hidden) statusTimer.textContent = " · " + seconds + " s";
    status.hidden = !message;
    if (anchor) reposition();
  }
  function countdown(message, milliseconds) {
    waitUntil = Date.now() + milliseconds;
    waitText = message;
    clearTimeout(cooldownTimer);
    const tick = () => {
      const remaining = waitUntil - Date.now();
      if (remaining > 0) {
        if (mode === "room") updateStatus(waitText, Math.ceil(remaining / 1000));
        cooldownTimer = setTimeout(tick, Math.min(remaining, 1000));
      } else if (mode === "room") updateStatus();
    };
    tick();
  }
  function playSound(sound, preview) {
    if (!byId.has(sound)) return;
    if (!volume()) {
      if (preview) updateStatus("Das Soundboard ist stummgeschaltet.");
      return;
    }
    stopAudio();
    const instance = new Audio("/audio/soundboard/" + encodeURIComponent(sound));
    instance.preload = "auto";
    audio = instance;
    current = { sound, preview };
    instance.volume = volume();
    instance.addEventListener("ended", () => { if (audio === instance) stopAudio(); }, { once: true });
    const fail = (error) => {
      if (audio !== instance) return;
      stopAudio();
      updateStatus(error?.name === "NotAllowedError" ? "Der Browser hat Audio blockiert. Starte eine private Vorschau."
        : "Dieser Sound konnte nicht geladen werden.");
    };
    instance.addEventListener("error", fail, { once: true });
    instance.play().catch(fail);
    announce();
  }
  async function send(sound) {
    if (!byId.has(sound)) return;
    if (!joined || !enabled) { updateStatus("Das Soundboard ist gerade nicht verfügbar."); return; }
    if (mode === "preview") {
      if (roomPlayback) { updateStatus("Warte, bis der Sound im Raum zu Ende ist."); return; }
      const time = performance.now();
      if (time - lastPreview < 400 || current) return;
      lastPreview = time;
      updateStatus();
      playSound(sound, true);
      return;
    }
    if (access?.allowed === false) { updateStatus(); return; }
    if (!access || !socket.connected) { updateStatus("Die Verbindung zum Soundboard fehlt."); return; }
    if (requestPending || waitUntil > Date.now()) return;
    const version = generation;
    requestPending = true;
    const result = await ask("soundboardPlay", { sound });
    if (version !== generation) return;
    requestPending = false;
    if (Number.isFinite(result.retryMs)) countdown(result.error || "Nächster Sound", result.retryMs);
    else if (result.error) updateStatus(result.error);
  }
  function setMode(value) {
    if (value !== mode && current?.preview) stopAudio();
    mode = value;
    for (const control of modes) control.setAttribute("aria-pressed", String(control.dataset.sbMode === mode));
    const remaining = mode === "room" ? waitUntil - Date.now() : 0;
    updateStatus(remaining > 0 ? waitText : "", remaining > 0 ? Math.ceil(remaining / 1000) : 0);
    updateTiles();
  }
  function updateTiles() {
    const query = search.value.trim().toLocaleLowerCase("de");
    let count = 0;
    for (const { id, name, category: kind } of byId.values()) {
      const { tile, star, play } = tiles.get(id);
      const favorite = favorites.has(id);
      const visible = (category === "Alle" || category === "Favoriten" && favorite || category === kind) &&
        name.toLocaleLowerCase("de").includes(query);
      count += Number(visible);
      tile.hidden = !visible;
      tile.classList.toggle("is-playing", (roomPlayback || current)?.sound === id);
      star.setAttribute("aria-pressed", String(favorite));
      star.setAttribute("aria-label", favorite ? name + " aus Favoriten entfernen" : name + " zu Favoriten hinzufügen");
      star.disabled = !enabled || favoritePending.has(id);
      play.setAttribute("aria-label", name + (mode === "preview" ? " als Vorschau" : " im Raum abspielen"));
      play.setAttribute("aria-disabled", String(!enabled || mode === "room" && access?.allowed === false));
    }
    clear.hidden = !search.value;
    empty.hidden = count !== 0;
    empty.textContent = category === "Favoriten" && !query ? "Noch keine Favoriten. Markiere einen Sound mit dem Stern." : "Keine passenden Sounds.";
  }

  function setCatalog(clips) {
    byId.clear();
    tiles.clear();
    list.replaceChildren();
    filters.replaceChildren();
    category = "Alle";
    search.value = "";
    for (const clip of clips) byId.set(clip.id, clip);
    const unavailable = byId.size === 0;
    panel.querySelector(".soundboard-search").hidden = unavailable;
    panel.querySelector(".soundboard-library").hidden = unavailable;
    panel.querySelector(".soundboard-modes").hidden = unavailable;
    panel.querySelector(".soundboard-no-catalog").hidden = !unavailable;
    filters.hidden = unavailable;
    if (unavailable) return;

    for (const { id, name, color, icon } of byId.values()) {
      const tile = document.createElement("div");
      tile.className = "soundboard-tile";
      tile.style.setProperty("--tile", color || "var(--accent-pastel)");
      const play = button("soundboard-play");
      const caption = document.createElement("span");
      caption.textContent = name;
      play.append(glyph(icon || waveform), caption);
      play.addEventListener("click", () => void send(id));
      const star = button("soundboard-icon soundboard-star");
      star.append(glyph("m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2-5.5-2.9-5.5 2.9 1-6.2L3 9.6l6.2-.9L12 3Z"));
      star.addEventListener("click", async () => {
        if (favoritePending.has(id) || !enabled) return;
        const isFavorite = favorites.has(id);
        const focused = document.activeElement === star;
        const owner = user;
        favoritePending.add(id);
        const result = await ask("soundboardFavorite", { sound: id, favorite: !isFavorite });
        if (owner !== user) return;
        favoritePending.delete(id);
        if (result.error) updateStatus(result.error);
        else setPreferences(result);
        const replacement = tile.hidden ? filters.querySelector("[aria-pressed=true]") : star;
        if (!panel.hidden && focused && !tile.contains(document.activeElement)) replacement?.focus();
      });
      tile.append(play, star);
      list.append(tile);
      tiles.set(id, { tile, star, play });
    }
    for (const name of new Set(["Alle", "Favoriten", ...clips.map((clip) => clip.category)])) {
      const filter = button("", name);
      filter.setAttribute("aria-pressed", String(name === category));
      filter.addEventListener("click", () => {
        category = name;
        for (const item of filters.children) item.setAttribute("aria-pressed", String(item === filter));
        updateTiles();
      });
      filters.append(filter);
    }
    updateTiles();
  }

  function render() {
    const member = activeUser();
    if (member !== user) {
      user = member;
      preferenceVersion = -1;
      favorites = new Set();
      favoritePending.clear();
      clearTimeout(cooldownTimer);
      waitUntil = 0;
      lastPreview = -Infinity;
      if (user) readLocal();
      else {
        stopRoom();
        stopAudio();
        setCatalog([]);
      }
    }
    if (room() !== joined) {
      joined = room();
      access = null;
      lastSequence = 0;
      requestPending = false;
      generation++;
      stopRoom();
      close(false);
    }
    for (const control of toggles) {
      control.hidden = !joined;
      control.toggleAttribute("data-sb-unavailable", !enabled || access?.allowed === false);
    }
    updateTiles();
    if (anchor) updateStatus();
  }
  socket.on("soundboardCatalog", setCatalog);
  socket.on("soundboardPreferences", setPreferences);
  socket.on("soundboardState", (value) => {
    if (!joined || value.room !== joined) return;
    if (value.cancel) stopRoom();
    access = { ...value, offset: value.now - Date.now() };
    render();
  });
  socket.on("soundboardSound", (value) => {
    const { room: channel, sound, name, version, sequence, expiresAt } = value;
    if (!enabled || channel !== joined || access?.version !== version || access.roomDisabled || sequence <= lastSequence ||
        !byId.has(sound) || blocked(name)) return;
    const remaining = expiresAt - Date.now() - access.offset;
    if (remaining <= 0) return;
    lastSequence = sequence;
    stopRoom();
    roomPlayback = value;
    playSound(sound, false);
    announce();
    roomTimer = setTimeout(stopRoom, Math.min(remaining, 1550));
  });
  socket.on("soundboardStop", ({ room: channel, version, sequence }) => {
    if (channel === joined && version === access?.version && sequence === roomPlayback?.sequence) stopRoom();
  });
  socket.on("communityFeatures", (features) => {
    enabled = features.soundboard !== false;
    if (!enabled) { stopRoom(); stopAudio(); }
    render();
  });
  for (const toggle of toggles) toggle.addEventListener("click", () => open(toggle));
  panel.querySelector("[data-sb-close]").addEventListener("click", () => close());
  backdrop.addEventListener("click", () => close());
  preferenceToggle.addEventListener("click", () => {
    preferences.hidden = !preferences.hidden;
    preferenceToggle.setAttribute("aria-expanded", String(!preferences.hidden));
    reposition();
  });
  search.addEventListener("input", updateTiles);
  clear.addEventListener("click", () => { search.value = ""; updateTiles(); search.focus(); });
  for (const control of modes) control.addEventListener("click", () => setMode(control.dataset.sbMode));
  level.addEventListener("input", save);
  mute.addEventListener("change", save);
  settingsLevel.addEventListener("input", () => { level.value = settingsLevel.value; save(); });
  settingsMute.addEventListener("change", () => { mute.checked = settingsMute.checked; save(); });
  window.addEventListener("storage", (event) => {
    if (user && event.key === storeKey()) readLocal();
  });
  window.addEventListener("cucuri:audio-settings", applyVolume);
  window.addEventListener("resize", reposition);
  window.addEventListener("scroll", reposition, { passive: true });
  window.visualViewport?.addEventListener("resize", reposition);
  new ResizeObserver(reposition).observe(panel);
  const drawer = document.getElementById("voicePanelMobile");
  new MutationObserver(reposition).observe(drawer, { attributes: true, attributeFilter: ["aria-hidden"] });
  window.addEventListener("cucuri:navigate", () => close(false));
  window.addEventListener("popstate", () => close(false));
  document.addEventListener("pointerdown", (event) => {
    if (anchor && !panel.contains(event.target) && !event.target.closest(".soundboard-toggle")) close(false);
  }, true);
  document.addEventListener("keydown", (event) => {
    if (panel.hidden) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopImmediatePropagation();
      close();
    } else if (event.key === "Tab" && compact.matches) {
      const controls = [...panel.querySelectorAll("button:not(:disabled), input")].filter((item) => item.getClientRects().length);
      const first = controls[0], last = controls.at(-1), focused = document.activeElement;
      if (!panel.contains(focused) || focused === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    }
  }, true);
  render();
  return { render };
}
