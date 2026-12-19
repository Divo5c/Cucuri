function attachCommunityGames({ chat, socket, activeUser, play }) {
  const panel = document.getElementById("gamesPanel");
  const trigger = document.getElementById("communityGames");
  const main = panel.querySelector(".games-content");
  const status = panel.querySelector("[role=status]");
  const title = document.getElementById("gamesTitle");
  const back = panel.querySelector(".games-back");
  const gamePath = "/games";
  const media = "/game-assets/";
  const catalog = {
    chess: { name: "Schach", players: "2 Personen", category: "Strategie", description: "Zug für Zug zur besseren Stellung. Klassisches Schach mit optionaler Bedenkzeit.",
      rules: "Weiß beginnt. Setze den gegnerischen König matt. Rochade, En passant, Umwandlung und Remis werden serverseitig geprüft." },
    four: { name: "Vier gewinnt", players: "2 Personen", category: "Taktik", description: "Ein Stein, eine Spalte. Wer zuerst vier verbindet, gewinnt.",
      rules: "Wähle abwechselnd eine freie Spalte. Vier eigene Steine waagerecht, senkrecht oder diagonal ergeben den Sieg. Ein volles Brett ohne Reihe endet unentschieden." },
    drawing: { name: "Zeichnen & Raten", players: "2–8 Personen", category: "Party", description: "Eine Person zeichnet, die anderen erraten den Begriff.",
      rules: "Wähle als zeichnende Person einen Begriff und skizziere ihn ohne den Begriff zu verraten. Richtige und schnelle Tipps bringen Punkte. Alle kommen zweimal an die Reihe." },
    ships: { name: "Schiffe versenken", players: "2 Personen", category: "Taktik", description: "Platziere deine Flotte und finde die Schiffe auf der Gegenseite.",
      rules: "Platziere fünf Schiffe ohne Überlappung, bestätige deine Flotte und wähle abwechselnd ein unbekanntes Feld. Wer alle gegnerischen Schiffe versenkt, gewinnt." },
    ttt: { name: "Tic-Tac-Toe", players: "2 Personen", category: "Casual", description: "Drei Zeichen, eine Reihe. Eine kurze Runde für zwischendurch.",
      rules: "Setzt abwechselnd X und O. Drei eigene Zeichen waagerecht, senkrecht oder diagonal gewinnen. Ist das Brett voll, kann die Partie unentschieden enden." },
  };
  const pieceNames = { k: "König", q: "Dame", r: "Turm", b: "Läufer", n: "Springer", p: "Bauer" };
  const moveActions = { chess: "chess", ttt: "tile", four: "tile", ships: "ship" };
  const lobbyId = (id) => typeof id === "string" && /^[a-f0-9]{24}$/i.test(id);
  const known = (type) => Object.hasOwn(catalog, type);
  const show = () => !panel.hidden;
  const currentUrl = () => location.pathname + location.search;
  const inGames = () => /^\/games\/?$/i.test(location.pathname);
  const lobbyUrl = (id) => gamePath + "?lobby=" + id;
  const titleOf = (type) => catalog[type]?.name || "Mehrspieler";
  const pictures = new Map();
  const make = (tag, text, css = "") => {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (css) node.className = css;
    return node;
  };
  function button(text, fn, css = "game-control") {
    const node = make("button", text, css);
    node.type = "button";
    node.addEventListener("click", fn);
    return node;
  }
  function field(label, element) {
    const node = make("label", label, "game-field");
    node.append(element);
    return node;
  }
  function select(options, current) {
    const box = make("select");
    for (const [value, name] of options) {
      const option = make("option", name);
      option.value = value;
      box.append(option);
    }
    if (current != null) box.value = current;
    return box;
  }
  function cover(type, eager = false) {
    if (!pictures.has(type)) {
      const image = make("img", null, "game-cover");
      image.src = media + type + ".svg";
      image.alt = "";
      image.decoding = "async";
      pictures.set(type, image);
    }
    const image = pictures.get(type).cloneNode();
    image.loading = eager ? "eager" : "lazy";
    return image;
  }
  function pieceIcon(type, color) {
    const ns = "http://www.w3.org/2000/svg";
    const icon = document.createElementNS(ns, "svg");
    const use = document.createElementNS(ns, "use");
    icon.setAttribute("class", "chess-piece " + (color === "b" ? "black" : "white"));
    icon.setAttribute("viewBox", "0 0 48 48");
    icon.setAttribute("aria-hidden", "true");
    use.setAttribute("href", media + "pieces.svg#" + type);
    icon.append(use);
    return icon;
  }
  let game, page = "hub", url, routeState, generation = 0, selected, flip, vertical, ship = 0, enemyBoard = false;
  let promotion, guessText = "", pointing = null, drawingQueue = Promise.resolve(), noticeTimer, timer, timeOffset;
  let hiddenCanvas = false, drawingPrefs = { color: "#111827", size: 7 }, category = "", roomList, roomType, inviteName = "";
  let roomRevision = 0;
  let pending = false, transition, roster = false;
  let audioEnabled = true, volume = .35;
  try {
    audioEnabled = localStorage.getItem("cucuri-game-audio") !== "off";
    const existing = localStorage.getItem("cucuri-game-volume");
    if (existing !== null && Number.isFinite(Number(existing))) volume = Math.min(1, Math.max(0, Number(existing)));
  } catch {}
  function store(key, value) { try { localStorage.setItem(key, value); } catch {} }
  function message(text, error = false) {
    status.textContent = text || "";
    status.hidden = !text;
    status.classList.toggle("game-error", error);
  }
  function audioControl() {
    const menu = make("details", null, "game-settings");
    menu.append(make("summary", "Spielton"));
    const input = make("input");
    input.type = "checkbox"; input.checked = audioEnabled;
    const gain = make("input");
    gain.type = "range"; gain.min = 0; gain.max = 100; gain.value = Math.round(volume * 100);
    gain.disabled = !audioEnabled;
    input.addEventListener("change", () => { audioEnabled = input.checked; gain.disabled = !audioEnabled; store("cucuri-game-audio", audioEnabled ? "on" : "off"); });
    gain.addEventListener("input", () => { volume = +gain.value / 100; store("cucuri-game-volume", String(volume)); });
    menu.append(field("Spieltöne ein", input), field("Spielelautstärke", gain));
    return menu;
  }
  function heading(text, focus = false) {
    title.textContent = text;
    back.hidden = page === "hub";
    if (focus) title.focus({ preventScroll: true });
  }
  function details(text, caption = "Spielregeln") {
    const element = make("details", null, "game-rules");
    element.append(make("summary", caption), make("p", text));
    return element;
  }
  function guard() {
    if (pending) return false;
    return !show() || page !== "game" || game?.phase !== "playing" ||
      confirm("Diese Ansicht verlassen? Die Partie läuft weiter. Du kannst im Games Hub wieder einsteigen.");
  }
  function stopWork() {
    clearInterval(timer);
    clearTimeout(noticeTimer);
    pointing = null;
    generation++;
  }
  function hide() {
    if (panel.hidden) return;
    stopWork();
    url = undefined;
    panel.hidden = true;
    document.body.classList.remove("games-active");
    trigger.removeAttribute("aria-current");
  }
  function drawSound(previous, next) {
    if (!audioEnabled || !show() || page !== "game" || previous.id !== next.id) return;
    let soundEvent;
    if (next.phase === "finished" && previous.phase !== "finished") soundEvent = "finish";
    else if (next.match !== previous.match || next.state?.round !== previous.state?.round) soundEvent = "round";
    else if (next.type === "drawing" && next.state?.guessed?.length > previous.state?.guessed?.length) soundEvent = "correct";
    else if (next.type === "ships" && (next.state?.incoming.length !== previous.state?.incoming.length ||
      next.state?.outgoing.length !== previous.state?.outgoing.length)) soundEvent = "ship";
    else if (next.state?.last != null && JSON.stringify(next.state.last) !== JSON.stringify(previous.state?.last)) soundEvent = moveActions[next.type];
    if (soundEvent) play(soundEvent, volume);
  }
  function setGame(next, live = false) {
    if (!next || game?.id === next.id && next.version < game.version) return false;
    const previous = game;
    if (!previous || previous.id !== next.id || previous.match !== next.match) {
      selected = null; promotion = null; vertical = false; ship = 0; enemyBoard = false; guessText = "";
      pointing = null; hiddenCanvas = false; roster = false; transition = undefined;
      if (previous?.id !== next.id) { flip = false; inviteName = ""; }
    }
    if (next.phase !== "playing") promotion = null;
    const changed = !previous || previous.id !== next.id || next.version > previous.version;
    if (live && changed && previous && previous.id === next.id) {
      if (["ttt", "four"].includes(next.type) && previous.match === next.match && next.state?.last != null &&
          previous.state?.board?.[next.state.last] === null) transition = next.state.last;
      drawSound(previous, next);
    }
    game = next;
    timeOffset = next.now - Date.now();
    return changed;
  }
  async function act(action, data = {}) {
    if (!game || !show() || page !== "game" || !socket.connected || pending) return false;
    const id = game.id, stamp = generation;
    if (action !== "stroke") { pending = true; main.setAttribute("aria-busy", "true"); }
    const result = await chat.ask("gameAct", { id, version: game.version, action, ...data });
    if (action !== "stroke") { pending = false; main.removeAttribute("aria-busy"); }
    if (stamp !== generation || game?.id !== id) return !result.error;
    if (result.game && setGame(result.game, true) && !pointing) render();
    if (result.error) {
      message(result.error, true);
      if (action === "stroke" && !pointing) void resumeDrawing(id);
    } else message("");
    return !result.error;
  }
  function routeTo(target, { replace = false } = {}) {
    if (target === currentUrl()) { if (!show()) void sync(); return; }
    if (!window.dispatchEvent(new CustomEvent("cucuri:before-navigate", {
      cancelable: true, detail: { source: "games", url: target },
    }))) return;
    history[replace ? "replaceState" : "pushState"](null, "", target);
    void sync();
    window.dispatchEvent(new Event("cucuri:navigate"));
  }
  function open(id) {
    if (!activeUser() || trigger.hidden) return;
    const target = lobbyId(id) ? lobbyUrl(id) : gamePath;
    if (target === currentUrl()) return sync();
    if (!guard()) return;
    routeTo(target);
  }
  function goChat() {
    if (!guard()) return;
    routeTo("/", { replace: true });
  }
  function goHub() { if (guard()) routeTo(gamePath, { replace: true }); }
  function goType(type) { routeTo(gamePath + "?spiel=" + type); }
  async function sync() {
    if (!inGames() || !activeUser() || trigger.hidden) { hide(); return; }
    if (show() && url === currentUrl()) return;
    stopWork();
    url = currentUrl();
    routeState = history.state;
    const stamp = generation;
    panel.hidden = false;
    document.body.classList.add("games-active");
    trigger.setAttribute("aria-current", "page");
    window.scrollTo(0, 0);
    message();
    const params = new URLSearchParams(location.search);
    const requested = params.get("lobby");
    if (lobbyId(requested)) { await resolveLobby(requested, stamp); return; }
    if (known(params.get("neu"))) create(params.get("neu"));
    else if (known(params.get("spiel"))) gameOverview(params.get("spiel"));
    else hub();
  }
  async function resolveLobby(id, stamp) {
    page = "lobby";
    heading("Lobby");
    main.replaceChildren(make("p", "Lobby wird geladen …", "game-empty"));
    const result = await chat.ask("gameView", { id });
    if (stamp !== generation) return;
    if (result.game) {
      page = "game";
      setGame(result.game);
      render(true);
      return;
    }
    const found = await chat.ask("gameHub");
    if (stamp !== generation) return;
    const room = found.rooms?.find((lobby) => lobby.id === id);
    if (!room) {
      heading("Lobby nicht verfügbar", true);
      const note = make("div", null, "game-empty");
      note.append(make("p", "Die Lobby wurde geschlossen, die Einladung ist abgelaufen oder du hast keinen Zugriff mehr."),
        make("p", "Nach einem Serverneustart beginnen neue Lobbys ohne den vorherigen Spielstand."),
        button("Zum Games Hub", goHub));
      main.replaceChildren(note);
      return;
    }
    heading(room.title, true);
    main.replaceChildren(roomRow(room));
  }
  async function join(room, control) {
    if (pending) return;
    pending = control.disabled = true;
    const stamp = generation;
    const result = await chat.ask(room.own ? "gameView" : "gameJoin", { id: room.id });
    pending = false;
    if (stamp !== generation) return;
    if (!result.game) {
      message(result.error || "Die Lobby ist voll, geschlossen oder nicht mehr zugänglich.", true);
      control.disabled = false;
      return;
    }
    setGame(result.game);
    if (currentUrl() === lobbyUrl(room.id)) {
      page = "game";
      render(true);
    } else routeTo(lobbyUrl(room.id));
  }
  const stateLabel = (phase) => ({ waiting: "Offen", playing: "Läuft", finished: "Beendet" }[phase] || "Offen");
  function roomRow(room) {
    const row = make("article", null, "game-room-row");
    row.append(cover(room.type));
    const copy = make("div", null, "game-room-copy");
    copy.append(make("h3", room.title), make("p", [titleOf(room.type), room.hostName && "Host " + room.hostName,
      room.private ? "Privat" : "Klassenöffentlich", room.invited && "Eingeladen"].filter(Boolean).join(" · ")));
    const action = button(room.own ? "Wiedereinsteigen" : room.size >= room.capacity ? "Voll" : "Beitreten", () => void join(room, action),
      room.own ? "game-control game-primary" : "game-control");
    action.setAttribute("aria-label", room.title + " · " + room.size + "/" + room.capacity + " · " + action.textContent);
    action.disabled = !room.own && (room.size >= room.capacity || room.phase !== "waiting");
    row.append(copy, make("span", room.size + "/" + room.capacity + " · " + stateLabel(room.phase), "game-room-count"), action);
    return row;
  }
  async function refreshRooms() {
    const view = roomList, type = roomType, stamp = generation;
    if (!view?.isConnected || !["hub", "overview"].includes(page)) return;
    const revision = ++roomRevision;
    const result = await chat.ask("gameHub");
    if (stamp !== generation || revision !== roomRevision || !view.isConnected || view !== roomList) return;
    if (result.error) {
      view.replaceChildren(make("p", result.error, "game-empty"), button("Erneut versuchen", () => void refreshRooms()));
      return;
    }
    const rooms = (result.rooms || []).filter((row) => (!type || row.type === type) && known(row.type));
    const previous = view.querySelector(":focus");
    const focus = previous?.getAttribute("aria-label");
    const owned = rooms.filter((row) => row.own);
    const open = rooms.filter((row) => !row.own);
    const elements = [];
    if (owned.length) elements.push(make("h3", "Deine Lobbys", "game-room-heading"), ...owned.map(roomRow));
    if (open.length) elements.push(make("h3", "Offene Lobbys und Einladungen", "game-room-heading"), ...open.map(roomRow));
    if (!rooms.length) elements.push(make("p", type ? "Für dieses Spiel ist gerade keine Lobby offen." : "Derzeit gibt es keine offenen Lobbys.", "game-empty"));
    view.replaceChildren(...elements);
    if (focus) [...view.querySelectorAll("button")].find((item) => item.getAttribute("aria-label") === focus)?.focus({ preventScroll: true });
    const resume = main.querySelector(".game-quick-resume");
    if (resume) {
      resume.replaceChildren();
      const last = owned.find(({ phase }) => phase === "playing") || owned[0];
      if (last) {
        const control = button("Zurück zu " + last.title, () => void join(last, control), "game-control");
        resume.append(control);
      }
    }
  }
  function lobbyList(type = "") {
    roomType = type;
    const block = make("section", null, "game-room-section");
    block.append(make("h2", "Lobbys"));
    roomList = make("div", null, "game-room-list");
    roomList.append(make("p", "Lobbys werden geladen …", "game-empty"));
    block.append(roomList);
    return block;
  }
  function feature(type, forHub) {
    const data = catalog[type];
    const section = make("section", null, "game-feature " + type);
    const body = make("div", null, "game-feature-copy");
    const start = button(forHub ? "Spielen" : "Lobby erstellen", () =>
      forHub ? goType(type) : routeTo(gamePath + "?neu=" + type), "game-control game-primary");
    body.append(make("p", data.category + " · " + data.players, "game-meta"), make("h2", data.name), make("p", data.description), start);
    section.append(cover(type, true), body);
    return section;
  }
  function hub() {
    page = "hub";
    heading("Games Hub", true);
    const introduction = make("div", null, "game-hub-intro");
    const resume = make("div", null, "game-quick-resume");
    introduction.append(make("p", "Mehrspieler-Spiele für eure Klasse."), resume);
    const library = make("section", null, "game-library");
    const header = make("header");
    const filters = make("div", null, "game-filters");
    filters.setAttribute("role", "group");
    filters.setAttribute("aria-label", "Spielekategorien");
    const grid = make("div", null, "game-cards");
    const categories = ["", "Strategie", "Party", "Taktik", "Casual"];
    const toggles = categories.map((kind) => button(kind || "Alle Spiele", () => {
      category = kind;
      applyFilter();
    }));
    const cards = Object.entries(catalog).map(([type, data]) => {
      const tile = make("article", null, "game-card " + type);
      tile.dataset.category = data.category;
      const link = button("", () => goType(type), "game-cover-link");
      link.setAttribute("aria-label", data.name);
      link.append(cover(type), make("span", data.name, "game-card-title"));
      tile.append(link, make("p", data.category + " · " + data.players, "game-meta"));
      return tile;
    });
    function applyFilter() {
      toggles.forEach((toggle, index) => toggle.setAttribute("aria-pressed", String(categories[index] === category)));
      cards.forEach((card) => { card.hidden = Boolean(category && card.dataset.category !== category); });
    }
    filters.append(...toggles);
    header.append(make("h2", "Spielebibliothek"), filters);
    grid.append(...cards);
    library.append(header, grid);
    const classic = make("a", "Lokales Minispiel öffnen", "game-classic");
    classic.href = "/spiel.html";
    classic.target = "_blank";
    classic.rel = "noopener";
    const bottom = make("div", null, "game-hub-tools");
    bottom.append(classic, audioControl());
    main.replaceChildren(introduction, feature("chess", true), library, lobbyList(), bottom);
    applyFilter();
    void refreshRooms();
  }
  function gameOverview(type) {
    page = "overview";
    heading(titleOf(type), true);
    main.replaceChildren(feature(type, false), details(catalog[type].rules), lobbyList(type));
    void refreshRooms();
  }
  function create(type) {
    page = "create";
    heading("Lobby erstellen", true);
    const form = make("form", null, "game-create");
    const name = make("input");
    name.required = true;
    name.maxLength = 45;
    name.value = titleOf(type);
    const visibility = select([["class", "Klassenöffentlich"], ["private", "Privat · nur mit Einladung"]]);
    const minutes = select([["0", "Ohne Zeitlimit"], ["5", "5 Minuten"], ["10", "10 Minuten"], ["15", "15 Minuten"]]);
    const seconds = make("input");
    Object.assign(seconds, { type: "number", min: 45, max: 120, value: 75, required: true });
    const hints = make("input");
    hints.type = "checkbox"; hints.checked = true;
    const invite = make("input");
    invite.maxLength = 20;
    const save = make("button", "Lobby erstellen", "game-control game-primary");
    save.type = "submit";
    const actions = make("div", null, "game-actions");
    actions.append(button("Abbrechen", () => routeTo(gamePath + "?spiel=" + type, { replace: true })), save);
    const fields = make("div", null, "game-create-fields");
    fields.append(field("Lobbyname", name), field("Sichtbarkeit", visibility));
    if (type === "chess") fields.append(field("Bedenkzeit pro Person", minutes));
    if (type === "drawing") fields.append(field("Sekunden pro Runde", seconds), field("Buchstabenhinweis", hints));
    fields.append(field("Benutzername für Einladung (optional)", invite));
    form.append(make("h2", titleOf(type)), make("p", "Klassenöffentliche Lobbys sind für angemeldete Klassenmitglieder sichtbar."), fields, actions);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (pending) return;
      pending = save.disabled = true;
      const stamp = generation;
      const result = await chat.ask("gameCreate", { type, title: name.value, private: visibility.value === "private",
        minutes: Number(minutes.value), seconds: Number(seconds.value), hints: hints.checked });
      if (result.game && invite.value.trim()) {
        const response = await chat.ask("gameInvite", { id: result.game.id, username: invite.value.trim() });
        inviteName = response.error ? invite.value.trim() : "";
        queuedMessage = response.error || "Einladung gesendet.";
      }
      pending = false;
      if (stamp !== generation) return;
      save.disabled = false;
      if (!result.game) { message(result.error, true); return; }
      routeTo(lobbyUrl(result.game.id), { replace: true });
    });
    const layout = make("div", null, "game-create-layout");
    layout.append(cover(type, true), form);
    main.replaceChildren(layout);
    name.focus({ preventScroll: true });
  }
  let queuedMessage = "";
  function description(game) {
    if (game.type === "chess") return game.settings.minutes ? game.settings.minutes + " Min. Bedenkzeit pro Person" : "Ohne Zeitlimit";
    if (game.type === "drawing") return game.settings.seconds + " Sek. pro Runde · Hinweise " + (game.settings.hints ? "ein" : "aus");
    return "Klassische Regeln";
  }
  const initials = (name) => [...name].slice(0, 2).join("").toUpperCase();
  function playerLine(player, label, active = false) {
    const row = make("div", null, "game-player");
    row.classList.toggle("game-turn", active);
    const avatar = make("span", player.avatar || initials(player.name), "game-avatar");
    avatar.setAttribute("aria-hidden", "true");
    const copy = make("div");
    copy.append(make("strong", player.name + (player.you ? " (du)" : "")),
      make("small", [label, player.host && "Host", player.left ? "Lobby verlassen" : player.connected === false && "Verbindung getrennt"].filter(Boolean).join(" · ")));
    row.append(avatar, copy);
    return row;
  }
  function playerList(waiting = false) {
    const people = make("div", null, "game-players");
    const active = game.phase === "playing" ? game.state?.turn ?? game.state?.drawer : -1;
    game.players.forEach((player, index) => {
      let label = waiting ? player.ready ? "Bereit" : "Wartet" :
        game.type === "ttt" ? index === 0 ? "Spielt X" : "Spielt O" : game.type === "four" ? index === 0 ? "Gelb" : "Rot" : "";
      if (game.state?.scores) label = game.state.scores[index] + " Punkte" + (game.state.guessed.includes(index) ? " · Erraten" : "");
      people.append(playerLine(player, label, index === active));
    });
    if (waiting) for (let i = game.players.length; i < game.capacity; i++) {
      const row = make("div", "Freier Platz", "game-seat-empty");
      people.append(row);
    }
    return people;
  }
  function lobbyBanner() {
    const section = make("div", null, "game-lobby-banner " + game.type);
    const copy = make("div");
    copy.append(make("p", game.private ? "Private Lobby" : "Klassenöffentliche Lobby", "game-meta"),
      make("h2", titleOf(game.type)), make("p", game.players.filter((user) => !user.left).length + " von " + game.capacity + " Plätzen"),
      make("p", description(game)));
    section.append(cover(game.type, true), copy);
    return section;
  }
  function leave() {
    if (game.phase === "playing" && !confirm("Partie verlassen? Dein Ausstieg beendet die laufende Partie für diese Lobby.")) return;
    void act("leave");
  }
  function waiting() {
    const area = make("section", null, "game-waiting");
    const roster = make("div", null, "game-lobby-roster");
    const actions = make("div", null, "game-actions");
    const self = game.players.find(({ you }) => you);
    actions.append(button(self?.ready ? "Bereit zurücknehmen" : "Bereit", () => void act("ready"), "game-control game-primary"));
    if (game.host) {
      const start = button("Spiel starten", () => void act("start"));
      start.disabled = !game.canStart;
      actions.append(start);
    }
    actions.append(button("Lobby verlassen", leave));
    roster.append(make("h2", "Teilnehmer"), playerList(true), actions);
    if (game.host) {
      const form = make("form", null, "game-invite");
      const username = make("input");
      username.maxLength = 20; username.required = true; username.placeholder = "Benutzername"; username.value = inviteName;
      username.dataset.focus = "invite-name";
      username.addEventListener("input", () => { inviteName = username.value; });
      const invite = make("button", "Einladen", "game-control");
      form.append(field("Gezielt einladen", username), invite);
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (invite.disabled) return;
        invite.disabled = true;
        const id = game.id;
        const result = await chat.ask("gameInvite", { id, username: username.value.trim() });
        invite.disabled = false;
        if (game?.id !== id) return;
        if (!result.error) { inviteName = ""; username.value = ""; }
        message(result.error || "Einladung gesendet.", Boolean(result.error));
      });
      roster.append(form);
    }
    area.append(lobbyBanner(), roster);
    return area;
  }
  function lineBoard() {
    const { board, turn, line, last } = game.state;
    const four = game.type === "four";
    const area = make("section", null, "line-stage " + game.type);
    const grid = make("div", null, "line-board " + game.type);
    const width = four ? 7 : 3;
    const height = four ? 6 : 3;
    function preview(column) {
      const row = grid.querySelectorAll(".line-cell");
      const landing = board.reduce((found, value, i) => value === null && i % width === column ? i : found, -1);
      row.forEach((element, index) => {
        element.classList.toggle("column-active", index % width === column);
        element.classList.toggle("landing", landing === index && column >= 0);
      });
    }
    board.forEach((piece, index) => {
      const column = four ? index % 7 : index;
      const label = four ? "Spalte " + (column + 1) + ", Reihe " + (Math.floor(index / 7) + 1) +
        (piece === null ? "" : piece === 0 ? ", Gelb" : ", Rot") : "Feld " + (index + 1) + (piece === null ? "" : piece === 0 ? ", X" : ", O");
      const cell = button("", () => void act("move", { cell: column }), "line-cell");
      cell.dataset.piece = piece ?? "empty";
      cell.dataset.focus = "line-" + index;
      cell.setAttribute("aria-label", label);
      cell.disabled = game.phase !== "playing" || turn !== game.seat || (four ? board[column] !== null : piece !== null);
      cell.classList.toggle("winning", line?.includes(index) || false);
      cell.classList.toggle("last", index === last);
      if (index === transition) {
        cell.classList.add("placing");
        cell.style.setProperty("--fall-rows", String(Math.floor(index / width) + 1));
      }
      if (four && index >= 7) cell.tabIndex = -1;
      if (four && !cell.disabled) {
        cell.addEventListener("pointerenter", () => preview(column));
        cell.addEventListener("focus", () => preview(column));
        cell.addEventListener("blur", () => preview(-1));
      }
      grid.append(cell);
    });
    grid.addEventListener("pointerleave", () => preview(-1));
    if (line?.length && !four) {
      const ns = "http://www.w3.org/2000/svg";
      const graphic = document.createElementNS(ns, "svg"), segment = document.createElementNS(ns, "line");
      const sorted = [...line].sort((a, b) => a - b);
      graphic.setAttribute("viewBox", "0 0 300 300");
      graphic.setAttribute("class", "line-win-segment");
      graphic.setAttribute("aria-hidden", "true");
      for (const [i, index] of [sorted[0], sorted.at(-1)].entries()) {
        segment.setAttribute("x" + (i + 1), index % width * (300 / width) + 150 / width);
        segment.setAttribute("y" + (i + 1), Math.floor(index / width) * (300 / height) + 150 / height);
      }
      graphic.append(segment);
      grid.append(graphic);
    }
    area.append(grid);
    return area;
  }
  const fleetNames = ["Träger", "Kreuzer", "Zerstörer", "U-Boot", "Patrouillenboot"];
  const fleetLengths = [5, 4, 3, 3, 2];
  function shipBoards() {
    const state = game.state;
    const ready = state.ready.every(Boolean);
    const finished = game.phase !== "playing";
    const placing = !state.ready[game.seat] && !finished;
    const wrapper = make("section", null, "ship-stage");
    if (placing) {
      const tools = make("div", null, "fleet-tools");
      const choices = make("div", null, "fleet-ships");
      fleetLengths.forEach((size, index) => {
        const name = fleetNames[index] + " · " + size;
        const pick = button(name, () => { ship = index; render(); });
        pick.dataset.focus = "fleet-ship-" + index;
        pick.classList.toggle("fleet-placed", Boolean(state.fleet[index]));
        pick.setAttribute("aria-pressed", String(ship === index));
        choices.append(pick);
      });
      const rotate = button(vertical ? "Drehen · senkrecht" : "Drehen · waagerecht", () => { vertical = !vertical; render(); });
      rotate.dataset.focus = "fleet-rotate";
      const confirmFleet = button("Flotte bestätigen", () => void act("confirmFleet"), "game-control game-primary");
      confirmFleet.disabled = !fleetLengths.every((_, index) => state.fleet[index]?.length);
      tools.append(make("h3", "Flotte platzieren"), choices,
        rotate, button("Zufällig platzieren", () => void act("random")), confirmFleet);
      wrapper.append(tools);
    } else if (!ready && !finished) wrapper.append(make("p", "Deine Flotte steht. Warte auf die Bestätigung der Gegenseite.", "game-empty"));
    const boards = make("div", null, "fleet-pair");
    boards.classList.toggle("fleet-setup", !ready && !finished);
    function board(enemy) {
      const section = make("section", null, "fleet-section " + (enemy === enemyBoard ? "mobile-current" : ""));
      const head = make("header");
      head.append(make("h3", enemy ? "Gegnerisches Feld" : "Eigene Flotte"));
      if (ready) head.append(make("small", (state.remaining?.[enemy ? 1 : 0] ?? 5) + " Schiffe übrig"));
      const grid = make("div", null, "fleet-board");
      grid.append(make("span"));
      for (let column = 0; column < 10; column++) grid.append(make("span", String.fromCharCode(65 + column)));
      const marks = new Map((enemy ? state.outgoing : state.incoming).map(({ cell, mark }) => [cell, mark]));
      const cells = [];
      function placement(start) {
        const size = fleetLengths[ship];
        const positions = Array.from({ length: size }, (_, index) => start + index * (vertical ? 10 : 1));
        const fits = (vertical ? Math.floor(start / 10) : start % 10) + size <= 10 &&
          !positions.some((pos) => state.fleet.some((shipCells, index) => index !== ship && shipCells?.includes(pos)));
        const shown = positions.filter((pos) => pos < 100 && (vertical || Math.floor(pos / 10) === Math.floor(start / 10)));
        return { fits, shown };
      }
      function paintPlacement(index) {
        for (const node of cells) node.classList.remove("fleet-preview", "fleet-invalid");
        if (index < 0) return;
        const { fits, shown } = placement(index);
        for (const pos of shown) cells[pos]?.classList.add(fits ? "fleet-preview" : "fleet-invalid");
      }
      for (let index = 0; index < 100; index++) {
        if (index % 10 === 0) grid.append(make("span", Math.floor(index / 10) + 1));
        const mark = marks.get(index);
        const occupied = !enemy && state.fleet.some((shipCells) => shipCells?.includes(index));
        const fire = () => {
          if (enemy) { void act("fire", { cell: index }); return; }
          if (!placement(index).fits) {
            paintPlacement(index);
            message("Das Schiff passt hier nicht. Wähle eine freie Position im Raster.", true);
            return;
          }
          void act("place", { cell: index, ship, vertical });
        };
        const cell = button(mark === "miss" ? "•" : mark === "hit" ? "×" : mark === "sunk" ? "◆" : "", fire,
          "fleet-cell " + (mark || (occupied ? "vessel" : "water")));
        const coordinate = String.fromCharCode(65 + index % 10) + (Math.floor(index / 10) + 1);
        cell.dataset.focus = (enemy ? "enemy-" : "fleet-") + coordinate;
        cell.setAttribute("aria-label", coordinate + (mark ? ": " + { miss: "Wasser", hit: "Treffer", sunk: "Versenkt" }[mark] : ""));
        cell.disabled = finished || (enemy ? (!ready || state.turn !== game.seat || Boolean(mark)) : state.ready[game.seat]);
        if (!enemy && !cell.disabled) {
          cell.addEventListener("pointerenter", () => paintPlacement(index));
          cell.addEventListener("focus", () => paintPlacement(index));
          cell.addEventListener("blur", () => paintPlacement(-1));
        }
        cells.push(cell);
        grid.append(cell);
      }
      grid.addEventListener("pointerleave", () => paintPlacement(-1));
      section.append(head, grid);
      return section;
    }
    if (!ready && !finished) enemyBoard = false;
    boards.append(board(false), board(true));
    if (ready) {
      const switcher = button(enemyBoard ? "Eigene Flotte anzeigen" : "Gegnerisches Feld anzeigen",
        () => { enemyBoard = !enemyBoard; render(); }, "game-control fleet-switch");
      switcher.dataset.focus = "fleet-switch";
      wrapper.append(switcher);
    }
    wrapper.append(boards);
    if (ready) wrapper.append(make("p", "● Fehlschuss · × Treffer · ◆ Versenkt", "fleet-legend"));
    return wrapper;
  }
  function chessBoard() {
    const state = game.state;
    const area = make("section", null, "chess-game");
    const core = make("div", null, "chess-core");
    const darkBottom = Boolean((game.seat === 1) !== flip);
    const board = make("div", null, "chess-board");
    function move(to) {
      if (!selected) return;
      const from = selected;
      const moves = state.legal.filter((item) => item.from === from && item.to === to);
      if (!moves.length) return;
      const options = moves.flatMap((item) => item.promotion ? [item.promotion] : []);
      if (options.length) {
        promotion = { from, to, options };
        render();
        main.querySelector(".chess-promotion button")?.focus({ preventScroll: true });
        return;
      }
      selected = null;
      void act("move", { from, to });
    }
    for (let row = 0; row < 8; row++) for (let column = 0; column < 8; column++) {
      const [r, c] = darkBottom ? [7 - row, 7 - column] : [row, column];
      const piece = state.board[r][c];
      const square = String.fromCharCode(97 + c) + (8 - r);
      const isTarget = state.legal.some(({ from, to }) => from === selected && to === square);
      const movable = state.legal.some(({ from }) => from === square);
      const cell = button("", () => {
        if (promotion || game.phase !== "playing") return;
        if (isTarget) move(square);
        else if (movable) { selected = selected === square ? null : square; render(); }
      }, "chess-cell");
      cell.dataset.focus = "chess-" + square;
      cell.classList.toggle("dark", (row + column) % 2 === 1);
      cell.classList.toggle("selected", square === selected);
      cell.classList.toggle("legal", isTarget);
      if (isTarget && piece) cell.classList.add("capture");
      cell.classList.toggle("last", state.last?.from === square || state.last?.to === square);
      cell.classList.toggle("check", state.check && piece?.type === "k" && piece.color === (state.turn === 0 ? "w" : "b"));
      cell.setAttribute("aria-label", square + (piece ? " " + (piece.color === "w" ? "Weiß " : "Schwarz ") + pieceNames[piece.type] : ""));
      if (piece) cell.append(pieceIcon(piece.type, piece.color));
      if (row === 7) cell.append(make("small", square[0], "file-coordinate"));
      if (column === 0) cell.append(make("small", square[1], "rank-coordinate"));
      board.append(cell);
    }
    function tablePlayer(index) {
      const color = index === 0 ? "Weiß" : "Schwarz";
      const player = game.players[index] || { name: color };
      const row = playerLine(player, color, index === state.turn && game.phase === "playing");
      const clock = make("span", state.clocks ? "–:––" : "Ohne Uhr", "game-clock");
      clock.dataset.clock = index;
      clock.setAttribute("aria-label", "Uhr " + color);
      row.append(clock);
      const captured = state.captured.filter((item) => item.color === (index === 0 ? "b" : "w"));
      if (captured.length) {
        const line = make("div", null, "chess-captured");
        line.setAttribute("aria-label", "Geschlagen: " + captured.map(({ type }) => pieceNames[type]).join(", "));
        for (const piece of captured) line.append(pieceIcon(piece.type, piece.color));
        row.append(line);
      }
      return row;
    }
    core.append(tablePlayer(darkBottom ? 0 : 1), board, tablePlayer(darkBottom ? 1 : 0));
    if (promotion) {
      const picker = make("div", null, "chess-promotion");
      picker.setAttribute("role", "group");
      picker.setAttribute("aria-label", "Bauernumwandlung");
      picker.append(make("strong", "Bauernumwandlung"));
      for (const type of promotion.options) {
        const choice = button(pieceNames[type], () => {
          const { from, to } = promotion;
          promotion = selected = null;
          void act("move", { from, to, promotion: type });
        });
        choice.prepend(pieceIcon(type, game.seat === 1 ? "b" : "w"));
        picker.append(choice);
      }
      picker.append(button("Abbrechen", () => { promotion = null; render(); }));
      core.append(picker);
    }
    const aside = make("aside", null, "chess-tools");
    const moveList = make("ol", null, "chess-history");
    for (let index = 0; index < state.moves.length; index += 2) {
      const line = make("li");
      line.append(make("span", state.moves[index]), make("span", state.moves[index + 1] || ""));
      moveList.append(line);
    }
    aside.append(make("h3", "Zugverlauf"), state.moves.length ? moveList : make("p", "Noch keine Züge.", "game-empty"));
    const actions = make("div", null, "game-actions");
    const turn = button("Brett drehen", () => { flip = !flip; render(); });
    turn.dataset.focus = "chess-flip";
    actions.append(turn);
    if (game.phase === "playing") {
      actions.append(button("Remis anbieten", () => void act("offerDraw")), button("Aufgeben", () => {
        if (confirm("Partie aufgeben?")) void act("resign");
      }));
      if (state.offer !== undefined && state.offer !== game.seat) {
        actions.append(button("Remis annehmen", () => void act("acceptDraw")), button("Remis ablehnen", () => void act("declineDraw")));
      }
      if (state.canClaim || selected) actions.append(button("Remis beanspruchen", () => {
        if (state.canClaim) { void act("claimDraw"); return; }
        const to = prompt("Zielfeld des angekündigten Zuges")?.trim();
        if (to) void act("claimDraw", { from: selected, to });
      }));
    }
    aside.append(actions);
    area.append(core, aside);
    return area;
  }
  function paint(canvas, stroke) {
    const context = canvas.getContext("2d");
    context.strokeStyle = stroke.color;
    context.lineWidth = stroke.size;
    context.lineCap = context.lineJoin = "round";
    context.beginPath();
    stroke.points.forEach(([x, y], index) => context[index ? "lineTo" : "moveTo"](x * canvas.width / 1000, y * canvas.height / 1000));
    context.stroke();
  }
  async function resumeDrawing(id) {
    const stamp = generation;
    const result = await chat.ask("gameView", { id });
    if (stamp !== generation || game?.id !== id || !result.game) return;
    if (setGame(result.game, true) && !pointing) render();
  }
  function drawingBoard() {
    const state = game.state;
    const own = state.drawer === game.seat;
    const area = make("section", null, "drawing-game");
    const desk = make("div", null, "drawing-desk");
    const tools = make("div", null, "drawing-tools screen-dialog-actions");
    const canvas = make("canvas", null, "drawing-canvas");
    canvas.width = 700;
    canvas.height = 440;
    canvas.hidden = hiddenCanvas;
    canvas.setAttribute("aria-label", "Zeichenfläche");
    state.strokes.forEach((stroke) => paint(canvas, stroke));
    const clock = make("span", "", "drawing-clock");
    const head = make("div", null, "drawing-heading");
    const word = state.word ? "Wort · " + state.word : state.hint ? "Hinweis · " + state.hint :
      state.phase === "choose" ? "Der Begriff wird ausgewählt." :
      state.guessed.includes(game.seat) ? "Richtig geraten!" : "Errate den Begriff" + (state.wordLength ? " (" + state.wordLength + " Zeichen)" : "") + ".";
    head.append(make("strong", word), clock);
    desk.append(head);
    if (state.phase === "choose" && own && game.phase === "playing") {
      tools.append(make("p", "Wähle einen Begriff."));
      for (const [choice, word] of state.choices.entries()) tools.append(button(word, () => void act("choose", { choice })));
    }
    if (state.phase === "draw" && own && game.phase === "playing") {
      const colors = [["#111827", "Schwarz"], ["#facc15", "Gelb"], ["#e45665", "Rot"], ["#087ac1", "Blau"], ["#25a55d", "Grün"],
        ["#8b5cf6", "Lila"], ["#f78f32", "Orange"], ["#fff", "Radiergummi"]];
      const palette = make("div", null, "drawing-colors");
      palette.setAttribute("role", "group");
      palette.setAttribute("aria-label", "Farbe");
      for (const [color, label] of colors) {
        const swatch = button(color === "#fff" ? "Radiergummi" : "", () => {
          drawingPrefs.color = color;
          for (const node of palette.children) node.setAttribute("aria-pressed", String(node === swatch));
        }, "game-control drawing-swatch");
        swatch.dataset.focus = "color-" + label;
        if (color !== "#fff") swatch.style.setProperty("--swatch", color);
        swatch.setAttribute("aria-label", label);
        swatch.setAttribute("aria-pressed", String(drawingPrefs.color === color));
        palette.append(swatch);
      }
      const size = select([["3", "Dünn"], ["7", "Mittel"], ["14", "Dick"]], drawingPrefs.size);
      size.dataset.focus = "drawing-brush";
      size.addEventListener("change", () => { drawingPrefs.size = +size.value; });
      const enqueue = (action, data) => {
        drawingQueue = drawingQueue.then(() => matching() && act(action, data)).catch(() => {});
      };
      const undo = button("Rückgängig", () => enqueue("undo"));
      const clear = button("Leeren", () => { if (confirm("Die Zeichnung für alle leeren?")) enqueue("clear"); });
      undo.disabled = clear.disabled = !state.strokes.length;
      tools.append(palette, field("Pinselstärke", size), undo, clear);
      const point = (event) => {
        const bounds = canvas.getBoundingClientRect();
        const fit = (value) => Math.round(Math.min(1000, Math.max(0, 1000 * value)));
        return [fit((event.clientX - bounds.left) / bounds.width), fit((event.clientY - bounds.top) / bounds.height)];
      };
      const frame = { id: game.id, match: game.match, round: state.round, stamp: generation };
      const matching = () => game?.id === frame.id && game.match === frame.match && game.state?.round === frame.round &&
        game.state.phase === "draw" && generation === frame.stamp;
      const flush = (stroke) => {
        if (stroke.points.length < 2) return;
        const data = { color: stroke.color, size: stroke.size, points: stroke.points.slice(0, 32) };
        stroke.points = [stroke.points.at(-1)];
        enqueue("stroke", data);
      };
      canvas.addEventListener("pointerdown", (event) => {
        if (pointing || pending || event.button > 0) return;
        canvas.setPointerCapture(event.pointerId);
        const first = point(event);
        pointing = { ...drawingPrefs, points: [first, first], sent: Date.now() };
        paint(canvas, pointing);
      });
      canvas.addEventListener("pointermove", (event) => {
        if (!pointing || !canvas.hasPointerCapture(event.pointerId)) return;
        const previous = pointing.points.at(-1), next = point(event);
        if (previous[0] === next[0] && previous[1] === next[1]) return;
        if (pointing.points.length < 32) pointing.points.push(next);
        else pointing.points[31] = next;
        paint(canvas, { ...pointing, points: [previous, next] });
        if (Date.now() - pointing.sent >= 310) { flush(pointing); pointing.sent = Date.now(); }
      });
      function endDrawing() {
        if (!pointing) return;
        flush(pointing);
        pointing = null;
        drawingQueue.then(() => { if (matching() && !pointing) render(); });
      }
      canvas.addEventListener("pointerup", endDrawing);
      canvas.addEventListener("pointercancel", endDrawing);
      canvas.addEventListener("lostpointercapture", endDrawing);
    }
    desk.append(tools, canvas);
    if (hiddenCanvas) desk.append(make("p", "Die Zeichnung ist ausgeblendet.", "game-empty"));
    const sidebar = make("aside", null, "drawing-chat");
    sidebar.append(make("h3", "Ratechat"));
    const guesses = make("ul", null, "game-guesses");
    async function report(kind, guess) {
      const reason = prompt("Warum möchtest du diesen Spielinhalt melden?")?.trim();
      if (!reason) return;
      const result = await chat.ask("gameReport", { id: game.id, kind, guess, reason: reason.slice(0, 240) });
      message(result.error || "Meldung gesendet.", Boolean(result.error));
    }
    state.guesses.forEach((entry, guess) => {
      const item = make("li");
      item.append(make("strong", game.players[entry.player]?.name || "Mitglied"), make("span", entry.text));
      if (entry.player !== game.seat) item.append(button("Melden", () => void report("guess", guess)));
      guesses.append(item);
    });
    if (state.guessed.length) guesses.append(make("li", state.guessed.map((index) => game.players[index]?.name).filter(Boolean).join(", ") + " · richtig geraten", "drawing-correct"));
    if (!guesses.children.length) guesses.append(make("li", "Hier erscheinen die Tipps dieser Runde."));
    sidebar.append(guesses);
    if (!own && state.phase === "draw" && !state.guessed.includes(game.seat) && game.phase === "playing") {
      const form = make("form", null, "drawing-guess");
      const input = make("input");
      input.maxLength = 60;
      input.placeholder = "Dein Tipp";
      input.setAttribute("aria-label", "Dein Tipp");
      input.dataset.focus = "drawing-guess";
      input.value = guessText;
      input.addEventListener("input", () => { guessText = input.value; });
      form.append(input, make("button", "Raten", "game-control game-primary"));
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (pending || !guessText.trim()) return;
        const text = guessText;
        guessText = input.value = "";
        if (!await act("guess", { text })) {
          guessText = text;
          const current = main.querySelector(".drawing-guess input");
          if (current) current.value = text;
        }
      });
      sidebar.append(form);
    }
    const safety = make("div", null, "game-actions");
    safety.append(button(hiddenCanvas ? "Zeichnung einblenden" : "Zeichnung ausblenden", () => {
      hiddenCanvas = !hiddenCanvas; render();
    }));
    if (!own) safety.append(button("Zeichnung melden", () => void report("drawing")));
    sidebar.append(safety);
    area.append(desk, sidebar);
    return area;
  }
  function clocks() {
    if (!show() || page !== "game" || !game?.state) return;
    const state = game.state;
    const format = (seconds) => Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
    const now = Date.now() + timeOffset;
    for (const item of main.querySelectorAll("[data-clock]")) {
      const index = +item.dataset.clock;
      if (!state.clocks) continue;
      const elapsed = state.turn === index && game.phase === "playing" ? Math.max(0, now - game.now) : 0;
      const value = format(Math.max(0, Math.ceil((state.clocks[index] - elapsed) / 1000)));
      if (item.textContent !== value) item.textContent = value;
    }
    const drawing = main.querySelector(".drawing-clock");
    if (drawing) {
      const value = "Runde " + (state.round + 1) + "/" + (state.rounds || game.players.length * 2) +
        " · " + (game.phase === "finished" ? "Beendet" : format(Math.max(0, Math.ceil((state.deadline - now) / 1000))));
      if (drawing.textContent !== value) drawing.textContent = value;
    }
  }
  function resultCard() {
    const state = game.state;
    const reason = game.reason || state?.result?.reason || "Die Partie ist beendet.";
    const normal = ["Spielfeld voll", "Patt", "Remis vereinbart", "Remis beansprucht", "Remis mit angekündigtem Zug",
      "Unzureichendes Material", "Fünffache Stellungswiederholung", "75-Züge-Regel", "Zeit abgelaufen", "Alle Runden beendet"];
    const result = make("section", null, "game-result");
    const name = game.winnerName ? game.winnerName + " gewinnt" : normal.includes(reason) ? "Unentschieden" : "Spiel beendet";
    result.append(make("h2", name), make("p", reason));
    if (state?.scores) result.append(make("p", game.players.map((player, index) => player.name + " " + state.scores[index]).join(" · ")));
    else if (state?.moves?.length) result.append(make("p", state.moves.length + " Halbzüge"));
    const actions = make("div", null, "game-actions");
    const ready = game.players.filter(({ again }) => again).length;
    const active = game.players.filter(({ left }) => !left).length;
    const again = button(game.players.find(({ you }) => you)?.again ? "Revanche zugesagt" : "Revanche", () => void act("again"),
      "game-control game-primary");
    again.disabled = active < 2 || Boolean(game.players.find(({ you }) => you)?.again);
    actions.append(again, button(roster ? "Zum Ergebnis" : "Zur Lobby", () => { roster = !roster; render(); }), button("Zum Games Hub", goHub));
    if (ready) actions.append(make("span", ready + "/" + active + " bereit zur Revanche", "game-meta"));
    result.append(actions);
    return result;
  }
  function activeStatus() {
    const state = game.state;
    if (game.phase === "finished") return "Ergebnis";
    if (!state || game.phase === "waiting") return "Wartelobby";
    if (game.type === "ships" && !state.ready.every(Boolean)) return "Schiffe platzieren";
    if (game.type === "drawing") return game.players[state.drawer]?.name + " zeichnet";
    if (game.type === "chess" && state.check) return (game.players[state.turn]?.name || "Am Zug") + " steht im Schach";
    return state.turn === game.seat ? "Du bist am Zug" : (game.players[state.turn]?.name || "Gegenüber") + " ist am Zug";
  }
  function render(focus = false) {
    if (!game || !show() || page !== "game" || pointing) return;
    heading(game.title, focus);
    const previous = main.contains(document.activeElement) ? document.activeElement : null;
    const focusKey = previous?.dataset?.focus;
    const selection = previous instanceof HTMLInputElement && previous.selectionStart != null
      ? [previous.selectionStart, previous.selectionEnd, previous.selectionDirection] : null;
    const historyList = main.querySelector(".chess-history");
    const historyBottom = historyList && historyList.scrollHeight - historyList.clientHeight - historyList.scrollTop < 30;
    const historyTop = historyList?.scrollTop || 0;
    const oldRules = main.querySelector(".game-rules")?.open;
    const oldSound = main.querySelector(".game-settings")?.open;
    const toolbar = make("header", null, "game-match-toolbar");
    const type = make("div");
    type.append(make("strong", activeStatus()), make("span", titleOf(game.type), "game-meta"));
    const actions = make("div", null, "game-actions");
    const help = details(catalog[game.type].rules);
    help.open = Boolean(oldRules);
    const sound = audioControl();
    sound.open = Boolean(oldSound);
    actions.append(help, sound);
    if (game.phase !== "waiting") actions.append(button(game.phase === "playing" ? "Spiel verlassen" : "Lobby verlassen", leave));
    if (game.host && game.phase === "playing") actions.append(button("Spiel abbrechen", () => {
      if (confirm("Spiel für alle in der Lobby abbrechen?")) void act("abort");
    }));
    toolbar.append(type, actions);
    const body = [];
    if (game.phase === "waiting") body.push(waiting());
    else {
      if (game.phase === "finished") body.push(resultCard());
      if (roster) body.push(lobbyBanner(), playerList());
      else if (game.state) {
        if (game.type !== "chess") body.push(playerList());
        body.push(({ ttt: lineBoard, four: lineBoard, ships: shipBoards, chess: chessBoard, drawing: drawingBoard })[game.type]());
      }
    }
    main.replaceChildren(toolbar, ...body);
    transition = undefined;
    if (queuedMessage) { message(queuedMessage); queuedMessage = ""; }
    clearInterval(timer);
    if (game.phase === "playing" && (game.state?.clocks || game.type === "drawing")) timer = setInterval(clocks, 240);
    clocks();
    const log = main.querySelector(".chess-history");
    if (log) log.scrollTop = !historyList || historyBottom ? log.scrollHeight : historyTop;
    const restored = focusKey && [...main.querySelectorAll("[data-focus]")].find((item) => item.dataset.focus === focusKey && !item.disabled);
    if (restored) {
      restored.focus({ preventScroll: true });
      if (selection && restored instanceof HTMLInputElement) restored.setSelectionRange(...selection);
    }
  }
  socket.on("gameState", (value) => {
    if (game?.id !== value.id || !show() || page !== "game") return;
    if (setGame(value, true) && !pointing) render();
  });
  socket.on("gamePresence", ({ id, connected }) => {
    if (!show() || page !== "game" || game?.id !== id) return;
    for (const [index, player] of game.players.entries()) player.connected = connected[index] === true;
    if (!pointing) render();
  });
  socket.on("gameStroke", ({ id, version, stroke }) => {
    if (game?.id !== id || !show() || page !== "game" || game.type !== "drawing" || version <= game.version) return;
    if (version !== game.version + 1) { void resumeDrawing(id); return; }
    game.version = version;
    game.state.strokes.push(stroke);
    const canvas = main.querySelector("canvas");
    if (!pointing && canvas) paint(canvas, stroke);
  });
  socket.on("gameHubChanged", () => {
    if (!show() || !["hub", "overview", "lobby"].includes(page)) return;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => {
      if (page === "lobby" && !pending) void resolveLobby(new URLSearchParams(location.search).get("lobby"), generation);
      else void refreshRooms();
    }, 150);
  });
  socket.on("gameLeft", ({ id, reason }) => {
    if (game?.id !== id) return;
    game = null;
    if (show() && page === "game") {
      routeTo(gamePath, { replace: true });
      message(reason);
    }
  });

  panel.querySelector(".games-home").addEventListener("click", (event) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    goChat();
  });
  back.addEventListener("click", goHub);
  const voice = document.getElementById("voiceMobileToggle");
  const voiceButton = panel.querySelector(".games-voice");
  voiceButton.addEventListener("click", () => voice.click());
  const globalHeader = document.querySelector(".chat-header");
  new ResizeObserver(([entry]) => {
    panel.style.setProperty("--games-header", entry.target.offsetHeight + "px");
  }).observe(globalHeader);
  const syncVoice = () => voiceButton.setAttribute("aria-expanded", voice.getAttribute("aria-expanded"));
  syncVoice();
  new MutationObserver(syncVoice).observe(voice, { attributes: true, attributeFilter: ["aria-expanded"] });
  window.addEventListener("popstate", (event) => {
    if (!show() || url === currentUrl() || guard()) return;
    history.pushState(routeState, "", url);
    event.stopImmediatePropagation();
  }, true);
  window.addEventListener("cucuri:before-navigate", (event) => {
    if (event.detail.source !== "games" && !guard()) event.preventDefault();
  });
  document.addEventListener("click", (event) => {
    if (!show() || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest("a[href='/Jugendwort/'], #adminToggle, #logoutBtn");
    if (!link || link.target === "_blank" || guard()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  window.addEventListener("beforeunload", (event) => {
    if (!show() || page !== "game" || game?.phase !== "playing") return;
    event.preventDefault();
    event.returnValue = "";
  });
  document.addEventListener("keydown", (event) => {
    if (!show() || event.defaultPrevented || event.key !== "Escape" ||
        document.querySelector("dialog[open], .modal.active, #notificationsPanel:not([hidden])")) return;
    event.preventDefault();
    if (promotion) { promotion = null; render(); }
    else if (page === "hub") goChat();
    else goHub();
  });
  return { open, sync, isOpen: show, reset() {
    hide();
    game = null;
    pending = false;
    promotion = null;
    selected = null;
    queuedMessage = inviteName = guessText = "";
    category = "";
    main.replaceChildren();
    message();
  } };
}
