document.addEventListener("DOMContentLoaded", () => {
  const socket = io();
  const $ = (id) => document.getElementById(id);
  const authModal = $("authModal");
  const messages = $("messages"), onlineList = $("onlineList");
  const body = document.body;
  let sessionUsername = null;
  let sessionIsAdmin = false;
  let sessionVersion = 0;
  let silentLogin = false;
  let guestSlots = 0;
  const activeUser = () => sessionUsername;
  const moderation = attachCommunityModeration({ socket, activeUser, isAdmin: () => sessionIsAdmin });
  const communityChat = attachCommunityChat({
    socket, activeUser, isAdmin: () => sessionIsAdmin, show: moderation.show,
    load: (page) => updateChat(() => { page.messages.forEach(addMessage); setOlderChat(page.older); }),
    update: (change) => updateChat(change),
  });
  const chatSearch = attachChatSearch(communityChat);
  socket.on("communityFeatures", (features) => {
    for (const control of document.querySelectorAll("[data-community-feature]")) control.hidden = features[control.dataset.communityFeature] === false;
    body.classList.toggle("community-chat-disabled", features.chat === false);
    if (features.chat === false) communityChat.reset();
    if (features.search === false) chatSearch.reset();
    if (features.calendar === false) classCalendar.reset();
    else classCalendar.sync();
    if (features.games === false) gamesModule?.sync();
    else if (isGamesRoute()) syncGames();
  });
  const resetNotifications = attachNotifications({
    socket, activeUser, chat: communityChat, play: () => playSound("chat/received"),
    navigate: ({ target, kind }) => kind.startsWith("calendar") ? classCalendar.open(target) :
      kind === "gameInvite" ? openGames(target) : communityChat.jump(target),
  });
  const classCalendar = attachClassCalendar({ chat: communityChat, socket, activeUser, isAdmin: () => sessionIsAdmin });
  let gamesModule, loadGames;
  const isGamesRoute = () => /^\/games\/?$/i.test(location.pathname);
  async function withGames(action) {
    if (!activeUser() || $("communityGames").hidden) return;
    const version = sessionVersion;
    loadGames ??= new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "/community-games.js";
      script.onload = () => resolve(attachCommunityGames({
        chat: communityChat, socket, activeUser, play: (name, gain) => playSound("game/" + name, gain),
      }));
      script.onerror = () => { script.remove(); reject(new Error("Spiele konnten nicht geladen werden.")); };
      document.head.append(script);
    });
    try {
      gamesModule = await loadGames;
      if (version === sessionVersion && activeUser()) await action(gamesModule);
    } catch { loadGames = null; moderation.show("Spiele konnten nicht geladen werden."); }
  }
  function openGames(id) { return withGames((module) => module.open(id)); }
  function syncGames() {
    if (gamesModule) return gamesModule.sync();
    if (isGamesRoute() && activeUser()) void withGames((module) => module.sync());
  }
  $("communityGames").addEventListener("click", (event) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || !activeUser()) return;
    event.preventDefault();
    void openGames();
  });
  const chatHome = $("communityChatHome");
  function syncPrimaryNav() {
    if (/^\/(?:index\.html)?$/.test(location.pathname)) chatHome.setAttribute("aria-current", "page");
    else chatHome.removeAttribute("aria-current");
  }
  chatHome.addEventListener("click", (event) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || !activeUser()) return;
    event.preventDefault();
    if (location.pathname === "/" && !location.search) return;
    if (!window.dispatchEvent(new CustomEvent("cucuri:before-navigate", {
      cancelable: true, detail: { source: "navigation", url: "/" },
    }))) return;
    history.pushState(null, "", "/");
    window.dispatchEvent(new Event("cucuri:navigate"));
    $("messageInput").focus({ preventScroll: true });
  });
  window.addEventListener("popstate", () => { syncGames(); syncPrimaryNav(); });
  window.addEventListener("cucuri:navigate", () => { classCalendar.sync(); syncGames(); syncPrimaryNav(); });
  syncPrimaryNav();
  const wantsYouthLogin = new URLSearchParams(location.search).get("next") === "jugendwort";

  // ===== Profil-Konstanten (Spiegel der Server-Whitelists) =====
  const PROFILE_AVATARS = ["😀", "😎", "🤖", "👾", "🐱", "🦊", "🐼", "🚀", "⭐", "🎮", "🎧", "💜"];
  const PROFILE_COLORS = ["#79dce8", "#ffd166", "#ff8fa3", "#95d5b2", "#b8a9ff", "#ffa36b", "#7dd3fc", "#f472b6"];
  let currentProfile = null, selectedAvatar = null, selectedColor = null;

  function showTab(tab) {
    ["registerTab", "loginTab"].forEach((id) => $(id)?.classList.toggle("active", id === tab));
    if (authModal.classList.contains("active")) $(tab === "registerTab" ? "regUsername" : "loginUsername").focus();
  }
  $("switchToLogin")?.addEventListener("click", (e) => { e.preventDefault(); showTab("loginTab"); });
  $("switchToRegister")?.addEventListener("click", (e) => { e.preventDefault(); showTab("registerTab"); });
  function openAuth(tab = "loginTab") {
    if (activeUser()) return;
    if (body.classList.contains("is-guest")) {
      $("loginError").textContent = "";
      $("registerError").textContent = "";
    }
    body.classList.remove("is-guest");
    body.classList.add("auth-required");
    $("settingsModal").classList.remove("active");
    showTab(tab);
    authModal.classList.add("active");
    $(tab === "registerTab" ? "regUsername" : "loginUsername").focus();
  }
  function closeAuth() {
    endLoginPending();
    authModal.classList.remove("active");
    $("loginPassword").value = "";
    $("regPassword").value = "";
  }
  $("continueAsGuest").addEventListener("click", () => {
    if (loginPending) return;
    closeAuth();
    body.classList.remove("auth-required");
    body.classList.add("is-guest");
    renderGuestActivity(guestSlots);
    $("guestLogin").focus();
  });
  $("guestLogin")?.addEventListener("click", () => openAuth());
  $("guestRegister")?.addEventListener("click", () => openAuth("registerTab"));
  // Client-Validierung (nur UX — Security-Grenze ist der Server).
  const USERNAME_RE_CLIENT = /^[A-Za-z0-9_äöüÄÖÜß-]{3,20}$/;
  $("registerBtn")?.addEventListener("click", () => {
    const name = $("regUsername").value.trim();
    if (!USERNAME_RE_CLIENT.test(name)) { $("registerError").textContent = "Username: 3–20 Zeichen (Buchstaben, Zahlen, _, -, äöüß)."; return; }
    socket.emit("register", { username: name, password: $("regPassword").value.trim(), invitation: $("invitation").value.trim() });
  });
  // Login-UX: Loading-State + Doppelklick-Schutz (nur UI, Auth-Logik unberührt).
  // Stufentexte bei langsamer Verbindung (2s/5s), Client-Timeout entsperrt
  // nur den Button; Server-Antworten bleiben gültig.
  let loginPending = false, loginTimer = null, loginStage2 = null, loginStage5 = null;
  const LOGIN_CLIENT_TIMEOUT_MS = 45000;
  function clearLoginTimers() {
    [loginTimer, loginStage2, loginStage5].forEach((t) => { if (t) clearTimeout(t); });
    loginTimer = loginStage2 = loginStage5 = null;
  }
  function setLoginLoading(on) {
    const btn = $("loginBtn");
    $("continueAsGuest").disabled = on;
    if (btn) {
      btn.disabled = on;
      btn.textContent = on ? "Einloggen…" : "Einloggen";
      btn.classList.toggle("loading", on);
    }
    if (!on) clearLoginTimers();
  }
  function startLoginPending() {
    if (loginPending) return false;
    loginPending = true;
    setLoginLoading(true);
    loginStage2 = setTimeout(() => {
      if (!loginPending) return;
      const btn = $("loginBtn");
      if (btn) btn.textContent = "Verbindung wird hergestellt…";
    }, 2000);
    loginStage5 = setTimeout(() => {
      if (!loginPending) return;
      const btn = $("loginBtn");
      if (btn) btn.textContent = "Das dauert gerade etwas länger…";
    }, 5000);
    loginTimer = setTimeout(() => {
      if (!loginPending) return;
      loginPending = false;
      setLoginLoading(false);
      const le = $("loginError");
      if (le) le.textContent = "Server antwortet nicht – bitte erneut versuchen.";
    }, LOGIN_CLIENT_TIMEOUT_MS);
    return true;
  }
  function endLoginPending() { loginPending = false; setLoginLoading(false); }
  $("loginBtn")?.addEventListener("click", () => {
    if (!startLoginPending()) return;
    socket.emit("login", { username: $("loginUsername").value.trim(), password: $("loginPassword").value.trim(), remember: $("rememberMe").checked });
  });
  ["regUsername", "regPassword", "loginUsername", "loginPassword"].forEach((id) => $(id)?.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); $(id.startsWith("reg") ? "registerBtn" : "loginBtn")?.click(); } }));
  socket.on("registerSuccess", (result) => {
    $("regPassword").value = "";
    if (activeUser()) return;
    $("loginUsername").value = $("regUsername").value.trim();
    $("registerError").textContent = "";
    openAuth();
    $("loginError").textContent = result?.pending ? "Dein Konto wartet auf die manuelle Freigabe." : "Registriert. Du kannst dich jetzt anmelden.";
    playSound("ui/success");
  });
  socket.on("registerError", (message) => { $("registerError").textContent = message; playSound("ui/error"); });
  socket.on("loginError", (message) => {
    if (activeUser()) return;
    endLoginPending();
    const automatic = silentLogin;
    silentLogin = false;
    cucuriSession.clear();
    $("loginPassword").value = "";
    if (body.classList.contains("is-guest")) openAuth();
    $("loginError").textContent = message;
    if (!automatic) playSound("ui/error");
  });
  socket.on("disconnect", () => {
    const attempting = loginPending;
    const searching = chatSearch.isOpen();
    const readingNotifications = resetNotifications.isOpen();
    const gaming = gamesModule?.isOpen();
    silentLogin = false;
    guestSlots = 0;
    if (activeUser()) returnToLogin();
    else if (body.classList.contains("is-guest")) renderGuestActivity();
    endLoginPending();
    if (readingNotifications) $("loginError").textContent = "Verbindung zu den Benachrichtigungen verloren. Bitte erneut einloggen.";
    else if (gaming) $("loginError").textContent = "Verbindung zum Spiel verloren. Nach der Anmeldung kannst du zu deiner Lobby zurückkehren.";
    else if (attempting || searching) $("loginError").textContent = "Verbindung zum Chat verloren. Bitte erneut einloggen.";
  });
  socket.on("connect", () => {
    const session = cucuriSession.load();
    if (session) {
      silentLogin = true;
      startLoginPending();
      $("rememberMe").checked = session.remembered;
      socket.emit("loginWithToken", { username: session.username, token: session.token });
    } else if (wantsYouthLogin) openAuth();
  });
  socket.on("loginSuccess", ({ username, token, isAdmin, showUserLevels, remembered }) => {
    if (!username) return;
    endLoginPending();
    sessionUsername = username;
    sessionIsAdmin = isAdmin === true;
    sessionVersion++;
    guestSlots = 0;
    body.classList.remove("is-guest", "auth-required");
    messages.replaceChildren();
    setOlderChat();
    communityChat.reset();
    chatSearch.reset();
    resetNotifications();
    classCalendar.reset();
    gamesModule?.reset();
    closeAuth();
    setLevelVisibility(showUserLevels);
    cucuriSession.save(username, token, remembered ?? $("rememberMe").checked);
    soundboard.render();
    classCalendar.sync();
    syncGames();
    if (wantsYouthLogin) {
      const eventId = new URLSearchParams(location.search).get("event");
      location.replace("/Jugendwort/" + (/^[a-f0-9]{24}$/i.test(eventId || "") ? "?event=" + eventId : ""));
      return;
    }
    if (!silentLogin) playSound("ui/success");
    silentLogin = false;
    for (const id of ["logoutBtn", "profileBtn", "rankPill"]) $(id).classList.remove("hidden");
    $("adminToggle").classList.toggle("hidden", !sessionIsAdmin);
    $("messageInput").disabled = false;
    $("messageInput").placeholder = "Nachricht schreiben...";
  });
  socket.on("guestSession", () => {
    if (activeUser()) returnToLogin({ forget: true });
  });
  socket.on("guestActivity", ({ slots }) => {
    if (activeUser()) return;
    guestSlots = slots;
    if (body.classList.contains("is-guest")) renderGuestActivity(guestSlots);
  });
  $("logoutBtn")?.addEventListener("click", () => {
    const reportUnconfirmed = () => {
      if (!activeUser() && $("authModal").classList.contains("active")) {
        $("loginError").textContent = "Auf diesem Gerät abgemeldet. Der Server konnte den Sitzungswiderruf noch nicht bestätigen.";
      }
    };
    const connected = socket.connected;
    if (connected) socket.timeout(5000).emit("logout", (error, result) => {
      if (error || !result?.revoked) reportUnconfirmed();
    });
    returnToLogin({ forget: true });
    if (!connected) reportUnconfirmed();
    playSound("ui/click");
  });
  $("rankPill")?.addEventListener("click", () => {
    openProfile(activeUser());
  });
  const userLevels = new Map();

  function renderGuestActivity(slots = 0) {
    messages.replaceChildren();
    if (!Number.isInteger(slots) || slots <= 0) {
      const empty = document.createElement("p");
      empty.className = "guest-empty";
      empty.textContent = "Hier erscheint anonymisierte Chat-Aktivität.";
      messages.append(empty);
      return;
    }
    for (let i = 0; i < Math.min(slots, 8); i++) {
      const tile = document.createElement("div");
      tile.className = "message guest-chat-tile";
      tile.innerHTML = '<div class="msg-header"><span class="guest-chat-icon" aria-hidden="true">👤</span><strong>Unbekannter Benutzer</strong></div><div class="msg-text">Nachricht verborgen</div>';
      messages.append(tile);
    }
    scrollChatToEnd();
  }

  function returnToLogin({ forget = false } = {}) {
    sessionUsername = null;
    moderation.reset();
    sessionIsAdmin = false;
    sessionVersion++;
    silentLogin = false;
    guestSlots = 0;
    endLoginPending();
    if (forget) {
      cucuriSession.clear();
      if (socket.sendBuffer) socket.sendBuffer.length = 0;
    }
    try { localStorage.removeItem("cucuri_username"); } catch {}
    leaveVoice(false);
    for (const id of ["profileModal", "settingsModal"]) $(id).classList.remove("active");
      $("voiceMenu").classList.add("closed");
    $("voicePanelMobile").setAttribute("aria-hidden", "true");
    $("voiceMobileToggle").setAttribute("aria-expanded", "false");
    for (const id of ["logoutBtn", "profileBtn", "rankPill", "adminToggle", "profileEditFields", "profileAdminBadge", "profileBannedBadge"]) $(id).classList.add("hidden");
    for (const id of ["profileBioView", "profileProg", "profileMsg", "settingsMsg", "rankPill"]) $(id).replaceChildren();
    for (const id of ["profileBioInput", "messageInput", "loginUsername", "loginPassword", "regUsername", "regPassword"]) $(id).value = "";
    $("rankPill").style.borderColor = "";
    $("profileName").textContent = "Profil";
    $("profileName").style.color = "";
    $("profileAvatarBig").textContent = "👤";
    for (const picker of ["avatarGrid", "colorGrid"]) markSelected(picker, "");
    readyVoiceConfig = null;
    currentProfile = selectedAvatar = selectedColor = myProg = null;
    userLevels.clear();
    setLevelVisibility(false);
    onlineList.replaceChildren();
    $("messageInput").disabled = true;
    $("messageInput").placeholder = "Zum Schreiben anmelden…";
    messages.replaceChildren();
    setOlderChat();
    communityChat.reset();
    chatSearch.reset();
    resetNotifications();
    classCalendar.reset();
    gamesModule?.reset();
    $("loginError").textContent = "";
    $("registerError").textContent = "";
    openAuth();
  }

  let showUserLevels = false;
  function setLevelVisibility(enabled) {
    showUserLevels = enabled === true;
    document.body.classList.toggle("show-user-levels", showUserLevels);
    $("showUserLevels").checked = showUserLevels;
  }
  $("showUserLevels")?.addEventListener("change", (event) => {
    socket.emit("setLevelVisibility", event.target.checked);
  });
  socket.on("levelVisibility", (enabled) => { if (activeUser()) setLevelVisibility(enabled); });
  socket.on("levelVisibilityError", () => {
    setLevelVisibility(showUserLevels);
    $("settingsMsg").textContent = "Levelanzeige konnte nicht gespeichert werden.";
  });
  function setLevelBadge(badge, username) {
    const level = userLevels.get(username);
    badge.textContent = username !== activeUser() && Number.isInteger(level) ? "Lv. " + level : "";
  }
  function levelBadge(username) {
    const badge = document.createElement("span");
    badge.className = "user-level";
    badge.dataset.levelFor = username;
    setLevelBadge(badge, username);
    return badge;
  }
  function addNotice(data) {
    if (!["levelUp", "moderation", "announcement"].includes(data.kind)) return;
    if (data._id && Array.from(messages.children).some((entry) => entry.dataset.mid === data._id)) return;
    const node = document.createElement("div");
    node.className = "message server-notice";
    if (data._id) node.dataset.mid = data._id;
    node.innerHTML = '<div class="msg-header"><span class="server-notice-label">Systemmeldung</span><time class="msg-time"></time></div><div class="msg-text"></div>';
    if (data.kind === "announcement") {
      node.classList.add("server-announcement");
      node.querySelector(".server-notice-label").textContent = "Offizielle Ankündigung";
    }
    node.querySelector(".msg-time").textContent = data.timestamp || "";
    node.querySelector(".msg-text").textContent = data.kind === "announcement" ? data.msg : data.kind === "levelUp"
      ? data.subject + " hat Level " + data.level + " erreicht!"
      : data.subject + " wurde wegen Spam für 2 Minuten stummgeschaltet (Chat + Voice).";

    communityChat.add(node, data);
    appendChatEntry(node, data);
  }
  function addMessage(data) {
    if (data.kind) { addNotice(data); return; }
    const node = document.createElement("div");
    node.className = "message";
    if (data._id) node.dataset.mid = data._id;
    if (data.username === "System") node.classList.add("is-system");
    node.innerHTML = '<div class="msg-header"><span class="msg-avatar"></span><span class="msg-identity"><span class="msg-username"></span></span><time class="msg-time"></time></div><div class="msg-text"></div>';
    const name = node.querySelector(".msg-username");
    name.textContent = data.username;
    name.dataset.username = data.username;
    node.dataset.author = data.username;
    const identity = name.parentElement;
    if (data.isAdmin || data.senderBanned) {
      node.classList.add(data.isAdmin ? "is-admin" : "is-banned");
      const badge = document.createElement("span");
      badge.className = data.isAdmin ? "rank-badge" : "rank-badge rank-badge--banned";
      badge.textContent = data.isAdmin ? "Admin" : "Gebannt";
      identity.append(badge);
    } else if (data.color) {
      name.style.color = data.color;
    }
    if (data.username !== "System") identity.append(levelBadge(data.username));
    node.querySelector(".msg-avatar").textContent = data.avatar || "";
    node.querySelector(".msg-time").textContent = data.timestamp || "";
    node.querySelector(".msg-text").textContent = data.msg;

    if (!communityChat.add(node, data)) moderation.addReport(node, data);
    else node.hidden = moderation.blocked(data.username);
    appendChatEntry(node, data);
  }
  const berlinDate = new Intl.DateTimeFormat("de-DE", { dateStyle: "full", timeZone: "Europe/Berlin" });
  const berlinDay = new Intl.DateTimeFormat("sv-SE", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "Europe/Berlin" });
  const olderChat = $("loadOlderChat");
  let olderCursor;
  function appendChatEntry(node, data) {
    const id = typeof data._id === "string" && /^[0-9a-f]{24}$/i.test(data._id) ? data._id : "";
    if (id && messages.querySelector(`.message[data-mid="${id}"]`)) return;
    const sentAt = id ? parseInt(id.slice(0, 8), 16) * 1000 : data.sentAt;
    if (Number.isFinite(sentAt)) {
      node.dataset.sentAt = sentAt;
      node.dataset.day = berlinDay.format(sentAt);
    }
    const next = [...messages.querySelectorAll(".message")].find((entry) => Number(entry.dataset.sentAt) > sentAt ||
      (id && Number(entry.dataset.sentAt) === sentAt && entry.dataset.mid > id));
    messages.insertBefore(node, next || null);
  }
  function refreshChatDays() {
    messages.querySelectorAll(".chat-date").forEach((separator) => separator.remove());
    const seen = new Set();
    for (const entry of messages.querySelectorAll(".message[data-day]:not([hidden])")) {
      const { day, sentAt } = entry.dataset;
      if (seen.has(day)) continue;
      seen.add(day);
      const separator = document.createElement("div");
      separator.className = "chat-date";
      const time = document.createElement("time");
      time.dateTime = day;
      time.textContent = berlinDate.format(Number(sentAt));
      separator.append(time);
      entry.before(separator);
    }
  }
  function updateChat(change, follow = false) {
    const bounds = messages.getBoundingClientRect();
    const anchor = [...messages.querySelectorAll(".message:not([hidden])")]
      .find((entry) => entry.getBoundingClientRect().bottom > bounds.top);
    const offset = anchor?.getBoundingClientRect().top;
    change();
    refreshChatDays();
    if (follow) scrollChatToEnd();
    else if (anchor?.isConnected && !anchor.hidden) messages.scrollTop += anchor.getBoundingClientRect().top - offset;
  }
  const nearChatEnd = () => messages.scrollHeight - messages.clientHeight - messages.scrollTop <= 24;
  function setOlderChat(cursor) {
    olderCursor = cursor;
    olderChat.hidden = !cursor;
    olderChat.disabled = false;
  }
  olderChat.addEventListener("click", () => {
    if (!activeUser() || !olderCursor || olderChat.disabled) return;
    const version = sessionVersion;
    olderChat.disabled = true;
    socket.timeout(7000).emit("loadOlderHistory", { before: olderCursor }, (error, page) => {
      if (version !== sessionVersion) return;
      if (error || page?.error || !page) {
        olderChat.disabled = false;
        moderation.show("Ältere Nachrichten konnten nicht geladen werden.");
        return;
      }
      updateChat(() => {
        page.messages.forEach(addMessage);
        setOlderChat(page.older);
      });
    });
  });
  function scrollChatToEnd() { messages.scrollTop = messages.scrollHeight; }
  socket.on("adminMessageDeleted", ({ id }) => {
    updateChat(() => [...messages.querySelectorAll(".message")].find((entry) => entry.dataset.mid === id)?.remove());
  });
  socket.on("blockedUsers", refreshChatDays);
  socket.on("loadHistory", (history, cursor, cleared) => {
    if (!activeUser()) return;
    setOlderChat(cursor);
    updateChat(() => {
      if (cleared) messages.replaceChildren();
      history.forEach(addMessage);
    }, true);
  });
  socket.on("chatMessage", (data) => {
    if (!activeUser()) return;
    updateChat(() => addMessage(data), !chatSearch.isHistorical() && (data.username === activeUser() || nearChatEnd()));
    if (data.username !== activeUser()) playSound("chat/received");
  });
  socket.on("chatNotice", (notice) => { if (activeUser()) updateChat(() => addNotice(notice), !chatSearch.isHistorical() && nearChatEnd()); });
  const sendMessage = async () => {
    if (!activeUser()) return openAuth();
    const input = $("messageInput");
    const text = input.value.trim();
    if (text && await communityChat.send(text)) { input.value = ""; playSound("chat/sent"); }
  };
  $("sendBtn")?.addEventListener("click", sendMessage);
  $("messageInput")?.addEventListener("keydown", (event) => {
    if (!communityChat.keys(event) && event.key === "Enter" && !event.isComposing) void sendMessage();
  });
  socket.on("updateUserList", ({ online, offline }) => {
    if (!activeUser() || !onlineList) return;
    onlineList.innerHTML = "";
    const norm = (e) => (typeof e === "string" ? { username: e } : e);
    const entries = [...(online || []).map((e) => [norm(e), true]), ...(offline || []).map((e) => [norm(e), false])];
    userLevels.clear();
    for (const [entry] of entries) userLevels.set(entry.username, entry.level);
    messages.querySelectorAll("[data-level-for]").forEach((badge) => setLevelBadge(badge, badge.dataset.levelFor));
    entries.forEach(([entry, isOnline]) => {
      const li = document.createElement("li");
      li.dataset.username = entry.username;
      li.classList.add("user-entry");
      if (!isOnline) li.classList.add("is-offline");
      if (entry.isAdmin) li.classList.add("is-admin");
      const dot = document.createElement("span");
      dot.className = "lobby-dot";
      dot.textContent = isOnline ? "🟢" : "🔴";
      li.append(dot);
      if (entry.avatar) {
        const av = document.createElement("span");
        av.className = "lobby-avatar";
        av.textContent = entry.avatar;
        li.append(av);
      }
      const nm = document.createElement("span");
      nm.textContent = entry.username;
      if (entry.color) nm.style.color = entry.color;
      li.append(nm, levelBadge(entry.username));
      if (entry.isAdmin) {
        const rank = document.createElement("span");
        rank.className = "rank-badge";
        rank.textContent = "Admin";
        li.append(rank);
      } else if (entry.rankName) {
        const rb = document.createElement("span");
        rb.className = "rank-badge rank-badge--metal";
        rb.textContent = `${RANK_EMOJI[entry.rankId] || "🎖"} ${entry.rankName}`;
        if (entry.rankColor) { rb.style.color = entry.rankColor; rb.style.borderColor = entry.rankColor; }
        li.append(rb);
      }
      if (entry.banned || entry.tempBanned) {
        li.classList.add("is-banned");
        nm.style.color = "#ff8d98";
        const ban = document.createElement("span");
        ban.className = "rank-badge rank-badge--banned";
        ban.textContent = "Gebannt";
        li.append(ban);
      }
      onlineList.appendChild(li);
    });
  });

  // Existing navigation and admin controls remain available alongside Voice.
  const gamesMenu = $("gamesMenu"), toggleGamesBtn = $("toggleGamesBtn");
  function showGameLinks(open, focus = false) {
    gamesMenu.hidden = !open;
    gamesMenu.inert = !open;
    toggleGamesBtn.setAttribute("aria-expanded", String(open));
    if (open) [...gamesMenu.querySelectorAll("a")].find((item) => item.getClientRects().length)?.focus();
    else if (focus) toggleGamesBtn.focus();
  }
  toggleGamesBtn.addEventListener("click", () => { showGameLinks(gamesMenu.hidden); playSound("ui/click"); });
  gamesMenu.addEventListener("click", (event) => {
    if (event.target.closest("a")) showGameLinks(false, true);
  });
  document.addEventListener("pointerdown", (event) => {
    if (!gamesMenu.hidden && !gamesMenu.contains(event.target) && !toggleGamesBtn.contains(event.target)) showGameLinks(false);
  });
  window.addEventListener("cucuri:navigate", () => showGameLinks(false));
  window.addEventListener("popstate", () => showGameLinks(false));
  const header = document.querySelector(".chat-header");
  new ResizeObserver(() => {
    body.style.setProperty("--header-bottom", header.offsetHeight + "px");
  }).observe(header);
  $("adminToggle").addEventListener("click", () => void moderation.openAdmin(Boolean(roomId && !joining)));
  // ===== Profil =====
  const profileModal = $("profileModal");
  const settingsModal = $("settingsModal");
  let profileTrigger, settingsTrigger;
  function profileMsg(text, isError = false) {
    const el = $("profileMsg");
    el.textContent = text || "";
    el.toggleAttribute("data-error", isError);
  }
  function markSelected(gridId, value) {
    for (const button of $(gridId).querySelectorAll("button")) {
      const selected = button.dataset.value === (value || "");
      button.classList.toggle("selected", selected);
      button.setAttribute("aria-pressed", String(selected));
    }
  }
  function buildPickers() {
    const ag = $("avatarGrid"), cg = $("colorGrid");
    if (ag && !ag.children.length) {
      const none = document.createElement("button");
      none.type = "button"; none.textContent = "✕"; none.title = "Kein Avatar"; none.dataset.value = "";
      none.addEventListener("click", () => { selectedAvatar = null; markSelected("avatarGrid", ""); });
      ag.appendChild(none);
      PROFILE_AVATARS.forEach((e) => {
        const b = document.createElement("button");
        b.type = "button"; b.textContent = e; b.dataset.value = e;
        b.addEventListener("click", () => { selectedAvatar = e; markSelected("avatarGrid", e); });
        ag.appendChild(b);
      });
    }
    if (cg && !cg.children.length) {
      const none = document.createElement("button");
      none.type = "button"; none.title = "Standardfarbe"; none.dataset.value = ""; none.style.background = "transparent"; none.textContent = "✕";
      none.addEventListener("click", () => { selectedColor = null; markSelected("colorGrid", ""); });
      cg.appendChild(none);
      PROFILE_COLORS.forEach((c) => {
        const b = document.createElement("button");
        b.type = "button"; b.title = c; b.dataset.value = c; b.style.background = c;
        b.addEventListener("click", () => { selectedColor = c; markSelected("colorGrid", c); });
        cg.appendChild(b);
      });
    }
  }
  function openProfile(username) {
    if (!username) return;
    if (!profileModal.classList.contains("active")) profileTrigger = document.activeElement;
    currentProfile = username;
    profileMsg("");
    $("profileName").textContent = username;
    $("profileAvatarBig").textContent = "👤";
    $("profileName").style.color = "";
    $("profileAdminBadge")?.classList.add("hidden");
    $("profileBannedBadge")?.classList.add("hidden");
    $("profileBioView").textContent = "Lädt …";
    $("profileEditFields")?.classList.add("hidden");
    profileModal?.classList.add("active");
    $("profileClose").focus({ preventScroll: true });
    socket.emit("getProfile", { username });
  }
  function renderProfileProgress(p) {
    const progEl = $("profileProg");
    if (progEl) {
      progEl.innerHTML = "";
      if (p.rankName) {
        const row = document.createElement("div");
        row.className = "profile-prog-row";
        const rb = document.createElement("span");
        rb.className = "rank-badge rank-badge--metal";
        rb.textContent = `${RANK_EMOJI[p.rankId] || "🎖"} ${p.rankName} • Level ${p.level}`;
        if (p.rankColor) { rb.style.color = p.rankColor; rb.style.borderColor = p.rankColor; }
        const xpTxt = document.createElement("span");
        xpTxt.className = "profile-prog-xp";
        xpTxt.textContent = `${p.xp} / ${p.nextLevelXp} XP`;
        row.append(rb, xpTxt);
        const bar = document.createElement("div");
        bar.className = "prog-bar";
        const fill = document.createElement("div");
        fill.className = "prog-fill";
        fill.style.width = `${Math.min(100, Math.round((100 * ((p.xp || 0) % 150)) / 150))}%`;
        bar.appendChild(fill);
        const next = document.createElement("span");
        next.className = "profile-prog-next";
        next.textContent = p.nextRank
          ? `Nächster Rang: ${p.nextRank.name} ab Level ${p.nextRank.minLevel}`
          : "Höchster Rang erreicht 💎";
        progEl.append(row, bar, next);
      }
    }
  }
  socket.on("profileData", (p) => {
    if (p?.ok && activeUser()) moderation.profile(p.username, p.isOwn);
    if (!activeUser()) return;
    if (!p || !p.ok || p.username !== currentProfile) { if (p && !p.ok) profileMsg(p.message || "Fehler.", true); return; }
    $("profileName").textContent = p.username;
    $("profileAvatarBig").textContent = p.avatar || "👤";
    $("profileName").style.color = p.color || "";
    $("profileAdminBadge")?.classList.toggle("hidden", !p.isAdmin);
    const banBadge = $("profileBannedBadge");
    if (banBadge) {
      const isBanned = Boolean(p.banned || p.tempBanned);
      banBadge.classList.toggle("hidden", !isBanned);
      if (isBanned) banBadge.textContent = "GEBANNT";
    }
    $("profileBioView").textContent = p.bio || "Noch keine Bio.";
    renderProfileProgress(p);
    const own = Boolean(p.isOwn);
    $("profileEditFields")?.classList.toggle("hidden", !own);
    if (own) {
      buildPickers();
      refreshSoundSettings();
      selectedAvatar = p.avatar || null;
      selectedColor = p.color || null;
      markSelected("avatarGrid", selectedAvatar || "");
      markSelected("colorGrid", selectedColor || "");
      $("profileBioInput").value = p.bio || "";
    }
  });
  socket.on("profileSaved", (res) => {
    if (!res?.ok) { playSound("ui/error"); return profileMsg(res?.message || "Fehler.", true); }
    playSound("ui/success");
    profileMsg("Gespeichert ✓");
    socket.emit("getProfile", { username: currentProfile });
  });
  $("profileBtn")?.addEventListener("click", () => { playSound("ui/open"); openProfile(activeUser()); });
  function returnFocus(trigger, fallback) {
    (trigger?.getClientRects().length ? trigger : fallback)?.focus({ preventScroll: true });
  }
  function closeProfile() {
    profileModal.classList.remove("active");
    returnFocus(profileTrigger, $("profileBtn"));
    playSound("ui/close");
  }
  $("profileClose").addEventListener("click", closeProfile);
  $("profileSaveBtn")?.addEventListener("click", () => {
    profileMsg("Speichert …");
    socket.emit("saveProfile", { bio: $("profileBioInput")?.value || "", color: selectedColor, avatar: selectedAvatar });
  });
  // Sound-Einstellungen (lokal, localStorage-Key cucuri_sound; kein Server).
  function openSettings() {
    settingsTrigger = profileModal.classList.contains("active") ? $("profileBtn") : document.activeElement;
    profileModal.classList.remove("active");
    refreshSoundSettings();
    soundboard.render();
    settingsModal.classList.add("active");
    $("settingsClose").focus();
  }
  function closeSettings(focus = true) {
    settingsModal.classList.remove("active");
    if (focus) returnFocus(settingsTrigger, activeUser() ? $("profileBtn") : $("guestSettings"));
  }
  $("guestSettings").addEventListener("click", openSettings);
  $("profileSettings").addEventListener("click", openSettings);
  $("settingsClose").addEventListener("click", () => closeSettings());
  $("openInboxSettings").addEventListener("click", () => { closeSettings(false); resetNotifications.openPreferences(); });
  $("openAccountProfile").addEventListener("click", () => {
    closeSettings(false);
    openProfile(activeUser());
    profileTrigger = $("profileBtn");
  });
  document.addEventListener("keydown", (event) => {
    if (document.querySelector("dialog[open]")) return;
    const modal = [settingsModal, profileModal, authModal].find((item) => item.classList.contains("active"));
    if (event.key === "Escape" && (modal === profileModal || modal === settingsModal || !gamesMenu.hidden)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (modal === settingsModal) closeSettings();
      else if (modal === profileModal) closeProfile();
      else showGameLinks(false, true);
    }
    if (event.key !== "Tab" || !modal) return;
    const controls = [...modal.querySelectorAll("button:not(:disabled), input:not(:disabled), textarea:not(:disabled), a[href], select:not(:disabled)")]
      .filter((item) => item.tabIndex >= 0 && item.getClientRects().length);
    const first = controls[0], last = controls.at(-1), active = document.activeElement;
    if (!modal.contains(active) || active === (event.shiftKey ? first : last)) {
      event.preventDefault();
      (event.shiftKey ? last : first)?.focus();
    }
  }, true);
  document.addEventListener("click", (event) => {
    const locked = event.target.closest("[data-guest-lock]");
    if (activeUser() || !locked?.matches("a, button")) return;
    event.preventDefault();
    openAuth();
  });
  function refreshSoundSettings() {
    const s = SoundManager.getSettings();
    const set = (id, v) => { const el = $(id); if (el) el.value = String(Math.round(v * 100)); };
    const en = $("soundEnabled"); if (en) en.checked = s.enabled !== false;
    set("soundMaster", s.master); set("soundUI", s.ui); set("soundNotif", s.notification);
    set("soundVoice", s.voice);
  }
  function initSoundSettings() {
    if (initSoundSettings._done) return; initSoundSettings._done = true;
    const num = (id, fn) => { $(id)?.addEventListener("input", (e) => fn(Number(e.target.value) / 100)); };
    $("soundEnabled")?.addEventListener("change", (e) => SoundManager.setMuted(!e.target.checked));
    num("soundMaster", (v) => SoundManager.setMasterVolume(v));
    num("soundUI", (v) => SoundManager.setCategoryVolume("ui", v));
    num("soundNotif", (v) => SoundManager.setCategoryVolume("notification", v));
    num("soundVoice", (v) => SoundManager.setCategoryVolume("voice", v));
    refreshSoundSettings();
  }
  // HINWEIS: initSoundSettings() wird erst NACH dem SoundManager aufgerufen
  // (weiter unten) — sonst Temporal-Dead-Zone-ReferenceError, der das ganze
  // Init abbrechen und u.a. Login/Registrierung lahmlegen würde.
  // Klick auf Username (Chat) oder Lobby-Eintrag öffnet das Profil
  document.addEventListener("click", (event) => {
    if (event.target.closest("#profileModal")) return;
    const el = event.target.closest("[data-username]");
    if (!el || !activeUser()) return;
    const profName = el.dataset.username;
    if (profName && profName !== "System") openProfile(profName);
  });

  // ===== Sounds =====
  const SoundManager = (() => {
    const STORE_KEY = "cucuri_sound";
    const CATEGORIES = ["ui", "notification", "voice"];
    const DEFAULTS = { enabled: true, master: 0.8, ui: 0.8, notification: 0.7, voice: 0.7 };
    // name -> { file, category, cooldownMs, volume }
    const SOUNDS = {
      "ui/click":   { file: "audio/ui/click.wav",   category: "ui",           cooldown: 50,  volume: 0.8 },
      "ui/open":    { file: "audio/ui/open.wav",    category: "ui",           cooldown: 100, volume: 0.8 },
      "ui/close":   { file: "audio/ui/close.wav",   category: "ui",           cooldown: 100, volume: 0.8 },
      "ui/success": { file: "audio/ui/success.wav", category: "ui",           cooldown: 300, volume: 0.9 },
      "ui/level-up": { file: "audio/ui/success.wav", category: "ui",         cooldown: 0,   volume: 0.9 },
      "ui/error":   { file: "audio/ui/error.wav",   category: "ui",           cooldown: 300, volume: 0.9 },
      "chat/sent":     { file: "audio/chat/sent.wav",     category: "notification", cooldown: 100, volume: 0.8 },
      "chat/received": { file: "audio/chat/received.wav", category: "notification", cooldown: 100, volume: 1.0 },
      "voice/join":         { file: "audio/voice/join.wav",         category: "voice", cooldown: 1000, volume: 0.9 },
      "voice/leave":        { file: "audio/voice/leave.wav",        category: "voice", cooldown: 1000, volume: 0.9 },
      "voice/user_join":    { file: "audio/voice/user_join.wav",    category: "voice", cooldown: 300,  volume: 0.7 },
      "voice/user_leave":   { file: "audio/voice/user_leave.wav",   category: "voice", cooldown: 300,  volume: 0.7 },
      "voice/mute":         { file: "audio/voice/mute.wav",         category: "voice", cooldown: 150,  volume: 0.8 },
      "voice/unmute":       { file: "audio/voice/unmute.wav",       category: "voice", cooldown: 150,  volume: 0.8 },
      "voice/reconnecting": { file: "audio/voice/reconnecting.wav", category: "voice", cooldown: 2000, volume: 0.8 },
      "voice/disconnected": { file: "audio/voice/disconnected.wav", category: "voice", cooldown: 2000, volume: 0.9 },
    };
    for (const name of ["chess", "tile", "ship", "round", "correct", "finish"]) {
      SOUNDS["game/" + name] = { file: "/game-assets/" + name + ".wav", category: "ui", cooldown: 70, volume: .8, lazy: true };
    }
    const POOL_SIZE = 3;
    let settings = Object.assign({}, DEFAULTS);
    let unlocked = false;
    const lastPlay = new Map();   // name -> timestamp
    const pools = new Map();      // name -> Audio[]
    const poolIdx = new Map();    // name -> round-robin index
    const missingWarned = new Set();
    const clamp01 = (v) => Math.min(1, Math.max(0, Number(v) || 0));
    function hasAudio() { return typeof Audio !== "undefined"; }
    function loadSettings() {
      try {
        const raw = (typeof localStorage !== "undefined") && localStorage.getItem(STORE_KEY);
        if (!raw) return;
        const s = JSON.parse(raw);
        if (s && typeof s === "object") {
          if (typeof s.enabled === "boolean") settings.enabled = s.enabled;
          ["master", ...CATEGORIES].forEach((k) => {
            if (typeof s[k] === "number" && Number.isFinite(s[k])) settings[k] = clamp01(s[k]);
          });
        }
      } catch { /* kaputte Settings ignorieren, Defaults behalten */ }
    }
    function saveSettings() {
      try {
        if (typeof localStorage !== "undefined") localStorage.setItem(STORE_KEY, JSON.stringify(settings));
      } catch { /* Storage voll/blockiert → still weitermachen */ }
      window.dispatchEvent(new Event("cucuri:audio-settings"));
    }
    function poolFor(name, file) {
      let pool = pools.get(name);
      if (!pool) {
        pool = [];
        pools.set(name, pool);
        poolIdx.set(name, 0);
      }
      if (pool.length < POOL_SIZE && hasAudio()) {
        try {
          const el = new Audio(file);
          el.preload = "auto";
          el.addEventListener("error", () => {
            pools.set(name, []); // defekt → nicht erneut versuchen
            if (!missingWarned.has(name)) { missingWarned.add(name); try { console.warn("[sound] fehlt/defekt:", file); } catch {} }
          });
          pool.push(el);
        } catch { return null; }
      }
      if (!pool.length) return null;
      const i = poolIdx.get(name) || 0;
      poolIdx.set(name, (i + 1) % pool.length);
      return pool[i];
    }
    function play(name, gain = 1) {
      const def = SOUNDS[name];
      if (!def) return false;                    // unbekannt → still ignorieren
      if (!settings.enabled) return false;
      const now = Date.now();
      if (now - (lastPlay.get(name) || 0) < def.cooldown) return false; // Cooldown
      const vol = settings.master * (settings[def.category] ?? 1) * def.volume * clamp01(gain);
      if (!(vol > 0)) return false;
      if (!unlocked || !hasAudio()) return false; // vor User-Geste: überspringen
      const el = poolFor(name, def.file);
      if (!el) return false;
      try {
        el.volume = Math.min(1, vol);
        el.currentTime = 0;
        const p = el.play();
        if (p && typeof p.catch === "function") p.catch(() => {});
        lastPlay.set(name, now);
        return true;
      } catch { return false; }
    }
    function unlock() {
      if (unlocked) return;
      unlocked = true;
      Object.entries(SOUNDS).forEach(([name, def]) => { if (!def.lazy) poolFor(name, def.file); });
    }
    function bindUnlockOnce() {
      if (typeof document === "undefined" || bindUnlockOnce._done) return;
      bindUnlockOnce._done = true;
      ["pointerdown", "keydown", "touchstart"].forEach((ev) =>
        document.addEventListener(ev, unlock, { once: true, passive: true }),
      );
    }
    function getSettings() { return Object.assign({}, settings); }
    function setMasterVolume(v) { settings.master = clamp01(v); saveSettings(); }
    function setCategoryVolume(cat, v) {
      if (!CATEGORIES.includes(cat)) return;
      settings[cat] = clamp01(v); saveSettings();
    }
    function setMuted(m) { settings.enabled = !m; saveSettings(); }
    loadSettings();
    window.addEventListener("storage", (event) => {
      if (event.key === STORE_KEY) {
        loadSettings();
        window.dispatchEvent(new Event("cucuri:audio-settings"));
      }
    });
    bindUnlockOnce();
    return {
      play, unlock, getSettings, saveSettings, loadSettings,
      setMasterVolume, setCategoryVolume, setMuted,
      categories: CATEGORIES.slice(), defaults: Object.assign({}, DEFAULTS),
    };
  })();
  function playSound(name, gain) { SoundManager.play(name, gain); }
  initSoundSettings();
  let myProg = null; // { xp, level, rankName, rankColor, nextLevelXp, nextRank }
  function updateRankPill() {
    const el = $("rankPill");
    if (!el) return;
    if (!myProg) { el.classList.add("hidden"); return; }
    el.textContent = `${RANK_EMOJI[myProg.rankId] || "🎖"} ${myProg.rankName} • Lv ${myProg.level}`;
    el.style.borderColor = myProg.rankColor || "";
    el.classList.remove("hidden");
  }
  const RANK_EMOJI = { bronze: "🥉", silber: "🥈", gold: "🥇", platin: "💠", diamant: "💎", divo: "👑" };
  socket.on("xpUpdate", (prog) => {
    if (!activeUser() || !prog) return;
    const previousLevel = myProg?.level || 0;
    myProg = prog;
    updateRankPill();
    if (prog.playLevelUp && prog.level > previousLevel) playSound("ui/level-up");
    if (currentProfile === activeUser() && $("profileModal")?.classList.contains("active")) {
      renderProfileProgress(prog);
    }
  });
  // ===== Voice Chat (WebRTC + Socket.IO-Signaling) =====
  // Ein UI, zwei Ansichten: Das Desktop-Panel wird für Mobil geclont.
  // Damit keine doppelten IDs entstehen, werden sie im Klon entfernt und
  // alles per Klasse innerhalb der `.voice-panel`-Wurzeln abgefragt.
  const desktopVoice = $("voiceSidebar"), mobileVoice = $("voicePanelMobile"), mobileToggle = $("voiceMobileToggle");
  if (desktopVoice && mobileVoice) {
    const clone = desktopVoice.cloneNode(true);
    clone.removeAttribute("id");
    clone.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
    mobileVoice.appendChild(clone);
  }
  const voicePanels = () => document.querySelectorAll(".voice-panel");
  const voiceQuery = (sel) => { const out = []; voicePanels().forEach((p) => p.querySelectorAll(sel).forEach((el) => out.push(el))); return out; };
  const voiceStatusEls = () => voiceQuery(".voice-panel__status");
  const voiceDotEls = () => voiceQuery(".voice-dot");
  const voiceJoinBtns = () => voiceQuery(".voice-panel__actions .voice-action--primary");
  const voiceMuteBtns = () => voiceQuery(".voice-panel__actions .voice-action:not(.voice-action--primary):not(.voice-action--danger)");
  const voiceLeaveBtns = () => voiceQuery(".voice-panel__actions .voice-action--danger");
  const voiceLists = () => voiceQuery("ul.voice-members");
  const voiceCountEls = () => voiceQuery(".voice-panel__room small");
  const voiceAwareLinks = document.querySelectorAll("[data-preserve-voice]");
  function updateVoiceLinks() {
    for (const link of voiceAwareLinks) {
      if (roomId && !joining) {
        link.target = "_blank";
        link.rel = "noopener";
        link.title = "In neuem Tab öffnen";
      } else {
        link.removeAttribute("target");
        link.removeAttribute("rel");
        link.removeAttribute("title");
      }
    }
  }
  let stream = null, roomId = null, muted = false, joining = false, listenOnly = false;
  let selectedVoiceRoom;
  const roomPickers = voiceQuery(".voice-room-picker");
  function updateRoomPickers(rooms) {
    if (!rooms.some((room) => room._id === selectedVoiceRoom && !room.locked)) {
      selectedVoiceRoom = (rooms.find((room) => room.isDefault && !room.locked) || rooms.find((room) => !room.locked))?._id;
    }
    for (const label of roomPickers) {
      const select = label.querySelector("select");
      const options = rooms.map((room) => {
        const option = new Option(room.name + (room.locked ? " · gesperrt" : ""), room._id);
        option.disabled = room.locked;
        return option;
      });
      select.replaceChildren(...options);
      select.value = selectedVoiceRoom || "";
      label.hidden = rooms.length < 2;
    }
  }
  for (const label of roomPickers) {
    label.querySelector("select").addEventListener("change", (event) => {
      if (event.target.value === selectedVoiceRoom) return;
      selectedVoiceRoom = event.target.value;
      for (const picker of roomPickers) picker.querySelector("select").value = selectedVoiceRoom;
      if (joining || roomId) { leaveVoice(); joinVoice(); }
      else renderMembers();
    });
  }
  socket.on("loginSuccess", () => { if (activeUser()) socket.emit("getVoiceRooms"); });
  socket.on("voiceRoomsChanged", (rooms) => { if (activeUser()) updateRoomPickers(rooms); });
  let voiceAttempt = 0, voiceJoinTimer;
  // Voice-Feedback-State (nur UI-Sounds, kein WebRTC-Einfluss)
  let voiceJoinPlayed = false;       // Join-Sound genau einmal pro Beitritt
  let voiceMembersInit = false;      // erste Member-Liste still übernehmen
  const voicePrevMembers = new Set(); // Socket-IDs für Join/Leave-Diff
  const peers = new Map();
  const pendingVoiceIce = new Map();
  const peerDisconnectTimers = new Map();
  const peerNames = new Map();
  const peerMuted = new Map(); // socketId -> true (Stummschaltung der anderen)
  let readyVoiceConfig = null;
  const screenShare = attachScreenShare({
    socket, room: () => activeUser() && !joining && roomId, iceConfig: () => readyVoiceConfig, showFeedback: moderation.show,
  });
  const soundboard = attachSoundboard({
    socket, room: () => activeUser() && !joining && roomId, activeUser, blocked: moderation.blocked,
    settings: SoundManager.getSettings, ask: communityChat.ask,
  });
  socket.on("voiceConfig", (config) => { if (activeUser()) readyVoiceConfig = config; });
  function setVoiceStatus(text, connected = false) { voiceStatusEls().forEach((el) => (el.textContent = text)); voiceDotEls().forEach((dot) => dot.classList.toggle("connected", connected)); }
  function updateVoiceButtons() { const joined = Boolean(roomId) && !joining; voiceJoinBtns().forEach((b) => { b.textContent = joined ? (listenOnly ? "Verbunden (nur Zuhören)" : "Im Voice verbunden") : "Voice beitreten"; b.disabled = joining || joined; }); voiceMuteBtns().forEach((b) => { if (listenOnly) { b.textContent = "Nur Zuhören"; b.disabled = true; } else { b.textContent = muted ? "Mikro aktivieren" : "Mikro stumm"; b.disabled = !joined; } }); voiceLeaveBtns().forEach((b) => (b.disabled = !joined && !joining)); }
  function renderMembers(members = []) {
    const myId = socket.id;
    voiceLists().forEach((list) => {
      list.innerHTML = "";
      if (!members.length) list.innerHTML = '<li class="voice-members__empty">Noch niemand im Raum</li>';
      members.forEach((member) => {
        peerNames.set(member.socketId, member.username);
        const audio = document.querySelector(`audio[data-voice-peer="${member.socketId}"]`);
        if (audio) { audio.dataset.voiceUsername = member.username; audio.muted = moderation.blocked(member.username); }
        const isSelf = member.socketId && member.socketId === myId;
        const isMuted = isSelf ? (muted || listenOnly) : peerMuted.get(member.socketId) === true;
        const item = document.createElement("li");
        item.className = "voice-member" + (isMuted ? " is-muted" : "");
        item.dataset.socket = member.socketId;
        if (isSelf) item.dataset.mine = "1";
        item.innerHTML = `<span class="voice-member__avatar"></span><span class="voice-member__name"></span><span class="voice-member__state"></span>${isSelf ? '<span class="voice-member__you">Du</span>' : ""}`;
        const avEl = item.querySelector(".voice-member__avatar");
        avEl.textContent = member.avatar || (member.username || "?").slice(0, 1).toUpperCase();
        const nmEl = item.querySelector(".voice-member__name");
        nmEl.textContent = member.username;
        if (member.isAdmin) {
          item.classList.add("is-admin");
          const rank = document.createElement("span");
          rank.className = "rank-badge";
          rank.textContent = "Admin";
          nmEl.after(rank);
        } else {
          if (member.color) nmEl.style.color = member.color;
          if (member.rankName) {
            const rb = document.createElement("span");
            rb.className = "rank-badge rank-badge--metal";
            rb.textContent = `${RANK_EMOJI[member.rankId] || "🎖"} ${member.rankName}`;
            if (member.rankColor) { rb.style.color = member.rankColor; rb.style.borderColor = member.rankColor; }
            nmEl.after(rb);
          }
        }
        if (isMuted) item.querySelector(".voice-member__state").textContent = "🔇";
        list.appendChild(item);
      });
    });
    voiceCountEls().forEach((el) => (el.textContent = `${members.length} Teilnehmer`));
    // Join/Leave-Feedback: Diff gegen vorherige Liste (ohne Selbst, ohne Initial-Feuerwerk, nicht nach Leave).
    if (roomId) {
      const cur = new Set(members.filter((m) => m.socketId && m.socketId !== socket.id).map((m) => m.socketId));
      if (!voiceMembersInit) {
        voiceMembersInit = true;
      } else {
        let joined = false, left = false;
        cur.forEach((id) => { if (!voicePrevMembers.has(id)) joined = true; });
        voicePrevMembers.forEach((id) => { if (!cur.has(id)) left = true; });
        if (joined) playSound("voice/user_join");
        if (left) playSound("voice/user_leave");
      }
      voicePrevMembers.clear();
      cur.forEach((id) => voicePrevMembers.add(id));
    }
  }
  // Sprechanzeige: misst pro Stream die Lautstärke und markiert den Eintrag.
  let voiceAudioCtx = null;
  const speakingMonitors = new Map(); // key ("local" | socketId) -> { timer, src }
  function speakingSelector(key) { return key === "local" ? ".voice-member[data-mine=\"1\"]" : `.voice-member[data-socket="${key}"]`; }
  function startSpeakingMonitor(mediaStream, key) {
    try {
      voiceAudioCtx = voiceAudioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (voiceAudioCtx.state === "suspended") voiceAudioCtx.resume().catch(() => {});
      stopSpeakingMonitor(key);
      const src = voiceAudioCtx.createMediaStreamSource(mediaStream);
      const analyser = voiceAudioCtx.createAnalyser();
      analyser.fftSize = 512;
      src.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const timer = setInterval(() => {
        analyser.getByteTimeDomainData(data);
        let peak = 0;
        for (let i = 0; i < data.length; i++) { const v = Math.abs(data[i] - 128) / 128; if (v > peak) peak = v; }
        const active = peak > 0.12 && (key === "local" ? !muted : true);
        document.querySelectorAll(speakingSelector(key)).forEach((li) => li.classList.toggle("speaking", active));
      }, 200);
      speakingMonitors.set(key, { timer, src });
    } catch (e) { console.warn("Sprechanzeige deaktiviert:", e); }
  }
  function stopSpeakingMonitor(key) { const mon = speakingMonitors.get(key); if (!mon) return; clearInterval(mon.timer); try { mon.src.disconnect(); } catch {} speakingMonitors.delete(key); document.querySelectorAll(speakingSelector(key)).forEach((li) => li.classList.remove("speaking")); }
  // Das Mikrofon wird erst bei ausdrücklicher Voice-Interaktion angefragt.
  async function ensureMic() {
    if (!activeUser()) return false;
    const attempt = voiceAttempt;
    if (stream) return true;
    if (!window.isSecureContext) { setVoiceStatus("Mikrofon braucht localhost oder HTTPS"); return false; }
    if (!navigator.mediaDevices?.getUserMedia) { setVoiceStatus("Browser unterstützt kein Mikrofon"); return false; }
    try {
      setVoiceStatus("Mikrofon wird angefragt …");
      const acquired = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      if (attempt !== voiceAttempt || !activeUser()) {
        acquired.getTracks().forEach((track) => track.stop());
        return false;
      }
      stream = acquired;
      muted = false;
      startSpeakingMonitor(stream, "local");
      setVoiceStatus("Mikrofon bereit – trete dem Voice bei");
      updateVoiceButtons();
      return true;
    } catch (error) {
      if (attempt !== voiceAttempt) return false;
      console.warn("Mikrofon-Fehler:", error?.name, error?.message, error);
      stream = null;
      const kind = error?.name || "";
      if (kind === "NotFoundError" || kind === "OverconstrainedError")
        setVoiceStatus("Kein Mikrofon gefunden – Gerät anschließen / OS-Freigabe prüfen (Klick für Retry)");
      else if (kind === "NotReadableError")
        setVoiceStatus("Mikrofon von anderer App belegt (Klick für Retry)");
      else if (kind === "AbortError")
        setVoiceStatus("Anfrage abgebrochen – klicke zum Wiederholen");
      else if (kind === "SecurityError")
        setVoiceStatus("Nur über localhost/HTTPS möglich");
      else
        setVoiceStatus("Mikrofon blockiert – Adressleisten-Symbol prüfen (Klick für Retry)");
      return false;
    }
  }
  function closePeer(id) {
    clearTimeout(peerDisconnectTimers.get(id));
    peerDisconnectTimers.delete(id);
    const peer = peers.get(id);
    peers.delete(id);
    if (peer) {
      peer.onconnectionstatechange = peer.onicecandidate = peer.ontrack = null;
      peer.close();
    }
    pendingVoiceIce.delete(id);
    stopSpeakingMonitor(id);
    document.querySelector(`audio[data-voice-peer="${id}"]`)?.remove();
  }
  function peerFor(id) {
    const peer = new RTCPeerConnection(readyVoiceConfig);
    if (stream) stream.getTracks().forEach((track) => peer.addTrack(track, stream));
    peer.onicecandidate = ({ candidate }) => {
      if (candidate && socket.connected && peers.get(id) === peer) socket.emit("iceCandidate", { targetId: id, candidate });
    };
    peer.onconnectionstatechange = () => {
      if (peers.get(id) !== peer) return;
      clearTimeout(peerDisconnectTimers.get(id));
      peerDisconnectTimers.delete(id);
      if (peer.connectionState === "connected") setVoiceStatus("Mit der Lobby verbunden", true);
      else if (peer.connectionState === "failed") { setVoiceStatus("Verbindung fehlgeschlagen – bitte erneut beitreten"); playSound("voice/disconnected"); closePeer(id); }
      else if (peer.connectionState === "disconnected") {
        peerDisconnectTimers.set(id, setTimeout(() => {
          if (peers.get(id) === peer && peer.connectionState === "disconnected") {
            closePeer(id);
            setVoiceStatus("Verbindung unterbrochen – bitte erneut beitreten");
          }
        }, 5000));
      }
    };
    peer.ontrack = ({ streams }) => {
      if (!activeUser() || peers.get(id) !== peer) return;
      let audio = document.querySelector(`audio[data-voice-peer="${id}"]`);
      if (!audio) { audio = document.createElement("audio"); audio.autoplay = true; audio.playsInline = true; audio.dataset.voicePeer = id; document.body.appendChild(audio); }
      audio.dataset.voiceUsername = peerNames.get(id) || "";
      audio.muted = moderation.blocked(audio.dataset.voiceUsername);
      audio.srcObject = streams[0];
      startSpeakingMonitor(streams[0], id);
    };
    return peer;
  }
  async function setVoiceRemote(id, peer, description) {
    await peer.setRemoteDescription(description);
    if (!activeUser() || peers.get(id) !== peer) return;
    const candidates = pendingVoiceIce.get(id) || [];
    pendingVoiceIce.delete(id);
    for (const candidate of candidates) await peer.addIceCandidate(candidate);
  }
  function voicePeerError(id, error) {
    console.warn("Voice-Verbindung fehlgeschlagen:", error.message);
    closePeer(id);
    if (roomId) setVoiceStatus("Voice-Verbindung fehlgeschlagen – bitte erneut beitreten");
  }
  async function joinVoice() {
    if (!activeUser() || !socket.connected || roomId || joining) return;
    const attempt = ++voiceAttempt;
    joining = true;
    voiceJoinPlayed = false;
    voiceMembersInit = false;
    updateVoiceButtons();
    playSound("voice/reconnecting");
    const micReady = stream || await ensureMic();
    if (attempt !== voiceAttempt || !activeUser()) return;
    listenOnly = !micReady;
    setVoiceStatus(listenOnly ? "Verbinde (nur Zuhören) …" : "Verbinde mit der Lobby …");
    socket.emit("getVoiceRooms");
    voiceJoinTimer = setTimeout(() => {
      if (attempt !== voiceAttempt) return;
      leaveVoice();
      setVoiceStatus("Keine Antwort – erneut auf Beitreten klicken");
      playSound("voice/disconnected");
    }, 8000);
  }
  function leaveVoice(notify = true) {
    if (notify && (roomId || joining) && socket.connected) socket.emit("leaveVoiceRoom");
    voiceAttempt++;
    clearTimeout(voiceJoinTimer);
    peers.forEach((_, id) => closePeer(id));
    pendingVoiceIce.clear();
    stopSpeakingMonitor("local");
    if (voiceAudioCtx && voiceAudioCtx.state !== "closed") voiceAudioCtx.close().catch(() => {});
    voiceAudioCtx = null;
    stream?.getTracks().forEach((track) => track.stop());
    stream = null; roomId = null; muted = false; joining = false; listenOnly = false;
    updateVoiceLinks();
    screenShare.reset();
    soundboard.render();
    voiceJoinPlayed = false; voiceMembersInit = false; voicePrevMembers.clear();
    peerMuted.clear();
    peerNames.clear();
    setVoiceStatus("Bereit zum Beitreten");
    updateVoiceButtons();
    renderMembers();
  }
  socket.on("voiceRoomsList", (rooms) => {
    if (!activeUser()) return;
    updateRoomPickers(rooms);
    if (!joining || roomId) return;
    const room = rooms.find((item) => item._id === selectedVoiceRoom && !item.locked);
    if (!room) {
      leaveVoice();
      setVoiceStatus("Lobby ist noch nicht verfügbar");
      return;
    }
    roomId = room._id;
    updateVoiceButtons();
    socket.emit("joinVoiceRoom", { roomId });
  });
  socket.on("voicePresence", ({ roomId: updatedRoom, members }) => {
    if (activeUser() && (!(roomId || selectedVoiceRoom) || updatedRoom === (roomId || selectedVoiceRoom))) renderMembers(members);
  });
  socket.on("voicePeers", async (ids) => {
    if (!activeUser() || !roomId || !readyVoiceConfig) return;
    clearTimeout(voiceJoinTimer);
    joining = false;
    updateVoiceLinks();
    screenShare.render();
    soundboard.render();
    const version = voiceAttempt;
    setVoiceStatus(listenOnly ? "Mit der Lobby verbunden (nur Zuhören)" : "Mit der Lobby verbunden", true);
    updateVoiceButtons();
    if (!voiceJoinPlayed) { voiceJoinPlayed = true; playSound("voice/join"); }
    for (const id of ids) {
      if (version !== voiceAttempt) return;
      try {
        if (peers.has(id)) continue;
        const peer = peerFor(id);
        peers.set(id, peer);
        if (listenOnly) peer.addTransceiver("audio", { direction: "recvonly" });
        const offer = await peer.createOffer();
        await peer.setLocalDescription(offer);
        if (version === voiceAttempt && peers.get(id) === peer) socket.emit("offer", { targetId: id, offer });
      } catch (error) { if (version === voiceAttempt) voicePeerError(id, error); }
    }
  });
  socket.on("offer", async ({ fromId, offer }) => {
    if (!activeUser() || !roomId || !readyVoiceConfig) return;
    const version = voiceAttempt;
    try {
      const peer = peers.get(fromId) || peerFor(fromId);
      peers.set(fromId, peer);
      await setVoiceRemote(fromId, peer, offer);
      const answer = await peer.createAnswer();
      await peer.setLocalDescription(answer);
      if (version === voiceAttempt && peers.get(fromId) === peer) socket.emit("answer", { targetId: fromId, answer });
    } catch (error) { if (version === voiceAttempt) voicePeerError(fromId, error); }
  });
  socket.on("answer", async ({ fromId, answer }) => {
    const peer = peers.get(fromId);
    if (!peer) return;
    try { await setVoiceRemote(fromId, peer, answer); }
    catch (error) { if (peers.get(fromId) === peer) voicePeerError(fromId, error); }
  });
  socket.on("iceCandidate", async ({ fromId, candidate }) => {
    if (!roomId || !candidate) return;
    const peer = peers.get(fromId);
    if (!peer?.remoteDescription) {
      const candidates = pendingVoiceIce.get(fromId) || [];
      if (candidates.length < 32 && (candidates.length || pendingVoiceIce.size < 64)) {
        candidates.push(candidate);
        pendingVoiceIce.set(fromId, candidates);
      }
      return;
    }
    try { await peer.addIceCandidate(candidate); }
    catch (error) { if (peers.get(fromId) === peer) voicePeerError(fromId, error); }
  });
  socket.on("userLeftVoice", ({ socketId }) => { peerMuted.delete(socketId); closePeer(socketId); });
  socket.on("voiceMuteState", ({ socketId, muted: isMuted }) => {
    if (isMuted) peerMuted.set(socketId, true); else peerMuted.delete(socketId);
    document.querySelectorAll(`.voice-member[data-socket="${socketId}"]`).forEach((li) => {
      li.classList.toggle("is-muted", isMuted);
      const st = li.querySelector(".voice-member__state");
      if (st) st.textContent = isMuted ? "🔇" : "";
    });
  });
  socket.on("voiceError", (message) => { leaveVoice(); setVoiceStatus(message); playSound("voice/disconnected"); });
  socket.on("voiceKicked", ({ message }) => { leaveVoice(); setVoiceStatus(message || "Aus dem Voice entfernt."); playSound("voice/disconnected"); });
  function toggleMute() {
    if (!stream || !roomId) return;
    muted = !muted;
    stream.getAudioTracks().forEach((track) => (track.enabled = !muted));
    if (roomId) socket.emit("voiceMuteState", { muted });
    playSound(muted ? "voice/mute" : "voice/unmute");
    // Eigener Eintrag sofort rot markieren (Server meldet es nur den anderen).
    document.querySelectorAll('.voice-member[data-mine="1"]').forEach((li) => {
      li.classList.toggle("is-muted", muted);
      const st = li.querySelector(".voice-member__state");
      if (st) st.textContent = muted ? "🔇" : "";
    });
    updateVoiceButtons();
  }
  // Button-Tooltips mit Kürzel-Hinweis
  voiceJoinBtns().forEach((b) => (b.title = "Beitreten / Verlassen (Taste V)"));
  voiceMuteBtns().forEach((b) => (b.title = "Stumm schalten (Taste M)"));
  voiceLeaveBtns().forEach((b) => (b.title = "Verlassen (Taste V)"));
  document.addEventListener("click", (event) => {
    const button = event.target.closest(".voice-panel__actions .voice-action");
    if (!button || button.disabled) return;
    if (button.classList.contains("voice-action--primary")) joinVoice();
    else if (button.classList.contains("voice-action--danger")) { if (roomId) playSound("voice/leave"); leaveVoice(); }
    else toggleMute();
  });
  // V = Lobby beitreten/verlassen, M = Mikro stumm/aktiv.
  document.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const t = event.target;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
    if (!activeUser()) return;
    const key = event.key?.toLowerCase();
    if (key === "v") {
      event.preventDefault();
      if (roomId || joining) { playSound("voice/leave"); leaveVoice(); }
      else joinVoice();
    }
    else if (key === "m") { event.preventDefault(); toggleMute(); }
  });
  const voiceMenu = $("voiceMenu");
  mobileToggle?.addEventListener("click", () => {
    playSound("ui/click");
    const closed = voiceMenu.classList.toggle("closed");
    mobileVoice.setAttribute("aria-hidden", String(closed));
    mobileToggle.setAttribute("aria-expanded", String(!closed));
  });
  window.addEventListener("beforeunload", () => leaveVoice());
  if (wantsYouthLogin && !cucuriSession.load()) openAuth();
});
