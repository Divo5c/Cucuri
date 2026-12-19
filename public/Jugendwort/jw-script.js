(() => {
  const $ = (id) => document.getElementById(id);
  const futureId = new URLSearchParams(location.search).get("event");
  const future = /^[a-f0-9]{24}$/i.test(futureId || "");
  const api = future ? "/api/jugendwort/events/" + futureId : "/api/jugendwort";
  if (future) $("poll-login").href = "/?next=jugendwort&event=" + futureId;
  const list = $("candidate-list");
  const controls = $("submit-vote");
  const stateLabel = $("ballot-status");
  const number = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 1 });
  const names = new Intl.ListFormat("de-DE", { style: "long", type: "conjunction" });
  const twoDigits = new Intl.NumberFormat("de-DE", { minimumIntegerDigits: 2, useGrouping: false });
  const deadlineLabel = new Intl.DateTimeFormat("de-DE", {
    timeZone: "Europe/Berlin", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", timeZoneName: "short",
  });
  const candidates = new Map();

  let event, saved = null, draft = null, clock, authenticated = false;
  let refreshing = false, saving = false, renderedResult = false, revealTimer;
  let nextCheck = 0, voteRevision = 0;

  function feedback(text, state = "") {
    stateLabel.textContent = text;
    stateLabel.dataset.state = state;
  }

  function showGate(message = "Melde dich bei Cucuri an, um die Abstimmung zu öffnen.") {
    clearTimeout(revealTimer);
    event = clock = saved = draft = null;
    authenticated = renderedResult = false;
    candidates.clear();
    for (const id of ["candidate-list", "result-list", "confetti"]) $(id).replaceChildren();
    for (const id of ["poll-class", "poll-school-year", "archive-title", "archive-winner", "archive-detail", "poll-deadline", "result-title", "result-total", "winner-label", "winner-detail", "ballot-status"]) $(id).textContent = "";
    document.title = "Jugendwort · Cucuri";
    for (const clockField of document.querySelectorAll("[data-clock]")) clockField.textContent = "–";
    $("result").classList.remove("reveal");
    $("standings").hidden = true;
    for (const id of ["poll-hero", "poll-archive", "ballot", "result"]) $(id).hidden = true;
    $("gate-message").textContent = message;
    $("poll-gate").hidden = false;
    $("future-polls").hidden = true;
    $("future-links").replaceChildren();
  }

  async function loadFutureLinks(headers, token) {
    try {
      const response = await fetch("/api/jugendwort/events", { headers, cache: "no-store" });
      if (!response.ok) return;
      const events = (await response.json()).filter((value) => value._id !== futureId);
      if (cucuriSession.load()?.token !== token || !authenticated) return;
      const links = events.map((value) => {
        const link = document.createElement("a");
        link.href = "?event=" + encodeURIComponent(value._id);
        link.textContent = value.title;
        link.className = "ghost";
        return link;
      });
      if (future) {
        const primary = document.createElement("a");
        primary.href = "/Jugendwort/";
        primary.textContent = "Jugendwort der 8c";
        primary.className = "ghost";
        links.unshift(primary);
      }
      $("future-links").replaceChildren(...links);
      $("future-polls").hidden = links.length === 0;
    } catch {}
  }

  function buildCandidates(words) {
    for (const { id, name } of words) {
      const card = document.createElement("label");
      card.className = "candidate";
      const radio = document.createElement("input");
      radio.type = "radio";
      radio.name = "candidate";
      radio.value = id;
      const title = document.createElement("span");
      title.textContent = name;
      const mark = document.createElement("span");
      mark.className = "candidate-mark";
      mark.setAttribute("aria-hidden", "true");
      mark.textContent = "✓";
      card.append(radio, title, mark);
      list.append(card);
      candidates.set(id, { name, card, radio });
    }
  }

  function remaining() {
    return clock ? Math.max(0, (event?.beforeStart ? clock.start : clock.end) - clock.server - (performance.now() - clock.received)) : 0;
  }

  function updateClock() {
    if (!clock) return;
    let seconds = Math.ceil(remaining() / 1000);
    const units = { days: 86400, hours: 3600, minutes: 60, seconds: 1 };
    for (const [unit, scale] of Object.entries(units)) {
      const value = Math.floor(seconds / scale);
      const element = document.querySelector(`[data-clock="${unit}"]`);
      const display = unit === "days" ? String(value) : twoDigits.format(value);
      if (element.textContent !== display) element.textContent = display;
      seconds %= scale;
    }
  }

  function updateBallot() {
    const canVote = authenticated && event && !event.closed && !event.beforeStart && remaining() > 0;
    list.disabled = !canVote || saving;
    controls.hidden = !authenticated;
    controls.disabled = !canVote || saving || !draft || draft === saved;
    controls.textContent = saving ? "Wird gespeichert …" : saved ? "Änderung speichern" : "Stimme speichern";
    for (const [id, { card, radio }] of candidates) {
      radio.checked = id === draft;
      card.classList.toggle("saved", id === saved);
    }
  }

  function revealOnce() {
    const key = "cucuri_jw_revealed_" + event.id;
    try {
      if (localStorage.getItem(key)) return false;
      localStorage.setItem(key, "1");
    } catch { return false; }
    return !matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function celebrate() {
    $("result").classList.add("reveal");
    const layer = $("confetti");
    for (let i = 0; i < 22; i++) {
      const piece = document.createElement("i");
      piece.style.setProperty("--x", (12 + (i * 13) % 76) + "%");
      piece.style.setProperty("--drift", ((i * 19) % 130 - 65) + "px");
      piece.style.setProperty("--delay", ((i % 6) * 55) + "ms");
      layer.append(piece);
    }
    try {
      const settings = JSON.parse(localStorage.getItem("cucuri_sound") || "{}");
      const volume = (value) => Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : .8;
      if (settings?.enabled !== false) {
        const sound = new Audio("/audio/ui/success.wav");
        sound.volume = volume(settings?.master) * volume(settings?.ui);
        if (sound.volume > 0) sound.play().catch(() => {});
      }
    } catch {}
    revealTimer = setTimeout(() => { $("standings").hidden = false; }, 800);
    setTimeout(() => layer.replaceChildren(), 2100);
  }

  function showResult(result) {
    if (!result) { showGate("Das Endergebnis ist gerade nicht erreichbar."); return; }
    $("ballot").hidden = true;
    $("result").hidden = false;
    $("clock-label").textContent = "Abstimmung beendet";
    $("event-intro").textContent = "Hier findest du das Endergebnis der Abstimmung.";
    if (renderedResult) return;
    renderedResult = true;
    const winners = result.winners.map((id) => candidates.get(id).name);
    $("winner-label").textContent = winners.length > 1 ? "Geteilter erster Platz" : (event.title || "Jugendwort der " + event.className);
    $("result-title").textContent = winners.length ? names.format(winners) : "Keine Stimmen abgegeben";
    $("winner-detail").textContent = saved ? "Deine Stimme: " + candidates.get(saved).name : "Die Abstimmung ist abgeschlossen.";
    $("result-total").textContent = number.format(result.total) + (result.total === 1 ? " abgegebene Stimme" : " abgegebene Stimmen");
    for (const item of result.standings) {
      const row = document.createElement("li");
      row.classList.toggle("first", result.winners.includes(item.id));
      const word = document.createElement("strong");
      word.textContent = item.name;
      const amount = document.createElement("span");
      amount.className = "result-amount";
      amount.textContent = number.format(item.votes) + (item.votes === 1 ? " Stimme" : " Stimmen") + " · " + number.format(item.percent) + " %";
      const meter = document.createElement("div");
      meter.className = "result-meter";
      meter.setAttribute("aria-hidden", "true");
      const bar = document.createElement("span");
      bar.style.width = item.percent + "%";
      meter.append(bar);
      row.append(word, amount, meter);
      $("result-list").append(row);
    }
    if (winners.length && revealOnce()) celebrate();
    else $("standings").hidden = false;
  }

  async function refresh() {
    if (refreshing || saving) return;
    refreshing = true;
    const revision = voteRevision;
    nextCheck = performance.now() + 30_000;
    try {
      const session = cucuriSession.load();
      if (!session) { showGate(); return; }
      const headers = { Authorization: "Bearer " + session.token };
      const [publicResponse, ballotResponse] = await Promise.all([
        fetch(api, { headers, cache: "no-store" }),
        fetch(api + "/ballot", { headers, cache: "no-store" }),
      ]);
      if (cucuriSession.load()?.token !== session.token) { showGate(); return; }
      if (publicResponse.status === 401 || ballotResponse.status === 401) {
        cucuriSession.clear();
        showGate();
        return;
      }
      if (!publicResponse.ok) throw new Error("Status nicht verfügbar");
      if (!ballotResponse.ok) throw new Error("Stimme nicht verfügbar");
      const meta = await publicResponse.json();
      const ballot = await ballotResponse.json();
      if (revision !== voteRevision) return;
      if (cucuriSession.load()?.token !== session.token) { showGate(); return; }
      const state = ballot;
      if (!event) {
        buildCandidates(meta.candidates);
        $("poll-lead").textContent = meta.title || "Jugendwort";
        $("poll-class").textContent = meta.className ? "der " + meta.className : "";
        $("poll-school-year").textContent = meta.schoolYear ? "Schuljahr " + meta.schoolYear : "";
        $("archive-title").textContent = "Archiv · " + meta.archive.id.split("-").at(-1);
        $("archive-winner").textContent = meta.archive.name;
        $("archive-detail").textContent = "Gewinner der früheren Abstimmung · " + number.format(meta.archive.votes) + " Stimmen";
        document.title = (meta.title || "Jugendwort der " + meta.className) + " · Cucuri";
      }
      const waiting = !future && state.published === false;
      event = { ...meta, closed: state.closed, beforeStart: waiting || Boolean(state.beforeStart), waiting };
      authenticated = true;
      if (future || !$("future-links").children.length) void loadFutureLinks(headers, session.token);
      const edited = draft !== saved;
      saved = ballot?.selection ?? null;
      if (!edited || !authenticated) draft = saved;
      clock = waiting ? null : { start: Date.parse(state.opensAt), end: Date.parse(state.closesAt), server: Date.parse(state.serverNow), received: performance.now() };
      $("poll-clock").hidden = waiting;
      $("event-intro").textContent = waiting ? "Die Abstimmung startet mit ihrer Freigabe." : "Wähle deinen Favoriten und speichere deine Stimme.";
      $("poll-deadline").textContent = waiting ? "" : deadlineLabel.format(event.beforeStart ? clock.start : clock.end);
      $("clock-label").textContent = event.beforeStart ? "Die Abstimmung beginnt in" : "Die Abstimmung endet in";
      $("poll-gate").hidden = true;
      $("poll-hero").hidden = $("poll-archive").hidden = false;
      $("ballot").hidden = event.closed;
      updateClock();
      updateBallot();
      if (event.closed) showResult(ballot?.result);
      else if (waiting) feedback("Die Abstimmung wurde noch nicht freigegeben.");
      else if (event.beforeStart) feedback("Die Stimmabgabe öffnet zum angekündigten Start.");
      else if (saved) feedback("Deine Stimme: " + candidates.get(saved).name, "saved");
      else feedback("Wähle ein Wort und speichere deine Stimme.");
    } catch {
      if (!event) showGate("Die Abstimmung ist gerade nicht erreichbar. Wir versuchen es erneut.");
      if (!event || !event.closed) feedback("Die Abstimmung ist gerade nicht erreichbar. Wir versuchen es erneut.", "error");
      nextCheck = performance.now() + 2500;
    } finally { refreshing = false; }
  }

  list.addEventListener("change", (event) => {
    draft = event.target.value;
    updateBallot();
  });

  $("ballot-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const session = cucuriSession.load();
    if (!session || controls.disabled || !remaining()) return;
    saving = true;
    voteRevision++;
    updateBallot();
    let refreshAfter = false;
    try {
      const response = await fetch(api + "/ballot", {
        method: "PUT",
        headers: { Authorization: "Bearer " + session.token, "Content-Type": "application/json" },
        body: JSON.stringify({ candidateId: draft }),
      });
      const reply = await response.json();
      if (!response.ok) {
        refreshAfter = response.status === 401 || response.status === 409;
        feedback(reply.error || "Die Stimme konnte nicht gespeichert werden.", "error");
        return;
      }
      const updated = Boolean(saved);
      saved = draft = reply.selection;
      feedback((updated ? "Stimme geändert: " : "Stimme gespeichert: ") + candidates.get(saved).name, "saved");
    } catch {
      feedback("Die Stimme konnte nicht gespeichert werden. Versuche es erneut.", "error");
    } finally {
      saving = false;
      updateBallot();
      if (refreshAfter) refresh();
    }
  });

  addEventListener("storage", (event) => {
    if (event.key !== "cucuri_session") return;
    if (!cucuriSession.load()) showGate();
    refresh();
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
  setInterval(() => {
    updateClock();
    if (event && !event.waiting && !event.closed && remaining() <= 0) {
      list.disabled = controls.disabled = true;
      if (nextCheck > performance.now() + 2500) nextCheck = performance.now();
    }
    if (performance.now() >= nextCheck) refresh();
  }, 250);
  refresh();
})();
