document.addEventListener("DOMContentLoaded", () => {
  const socket = io();
  const $ = (id) => document.getElementById(id);
  const authModal = $("authModal"), chatContainer = $("chatContainer");
  const messages = $("messages"), onlineList = $("onlineList");
  const currentUser = () => localStorage.getItem("cucuri_username");
  // Identität DIESES Tabs (localStorage teilen sich alle Tabs -> pro Tab merken)
  let sessionUsername = null;
  let silentLogin = false; // Token-Auto-Login (Reconnect/Reload): kein Success-Sound
  const activeUser = () => sessionUsername || currentUser();
  const PUBLIC_WORLD_ENABLED = false;
  const isWorldAllowed = () => PUBLIC_WORLD_ENABLED || activeUser() === "Divo";

  // ===== Profil-Konstanten (Spiegel der Server-Whitelists) =====
  const PROFILE_AVATARS = ["😀", "😎", "🤖", "👾", "🐱", "🦊", "🐼", "🚀", "⭐", "🎮", "🎧", "💜"];
  const PROFILE_COLORS = ["#79dce8", "#ffd166", "#ff8fa3", "#95d5b2", "#b8a9ff", "#ffa36b", "#7dd3fc", "#f472b6"];
  let currentProfile = null, selectedAvatar = null, selectedColor = null;
  // Online-Liste für Profil-Farben/Avatare (Welt-Spieler)
  let lastOnline = [];

  function showTab(tab) { ["registerTab", "loginTab"].forEach((id) => $(id)?.classList.toggle("active", id === tab)); }
  $("switchToLogin")?.addEventListener("click", (e) => { e.preventDefault(); showTab("loginTab"); });
  $("switchToRegister")?.addEventListener("click", (e) => { e.preventDefault(); showTab("registerTab"); });
  $("closeBtn")?.addEventListener("click", () => authModal?.classList.remove("active"));
  // Client-Validierung (nur UX — Security-Grenze ist der Server).
  const USERNAME_RE_CLIENT = /^[A-Za-z0-9_äöüÄÖÜß-]{3,20}$/;
  $("registerBtn")?.addEventListener("click", () => {
    const name = $("regUsername").value.trim();
    if (!USERNAME_RE_CLIENT.test(name)) { $("registerError").textContent = "Username: 3–20 Zeichen (Buchstaben, Zahlen, _, -, äöüß)."; return; }
    socket.emit("register", { username: name, password: $("regPassword").value.trim() });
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
    socket.emit("login", { username: $("loginUsername").value.trim(), password: $("loginPassword").value.trim() });
  });
  ["regUsername", "regPassword", "loginUsername", "loginPassword"].forEach((id) => $(id)?.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); $(id.startsWith("reg") ? "registerBtn" : "loginBtn")?.click(); } }));
  socket.on("registerSuccess", () => { $("registerError").textContent = "Erfolgreich registriert. Bitte einloggen."; showTab("loginTab"); playSound("ui/success"); });
  socket.on("registerError", (message) => { $("registerError").textContent = message; playSound("ui/error"); });
  socket.on("loginError", (message) => { endLoginPending(); $("loginError").textContent = message; sessionUsername = null; try { localStorage.removeItem("cucuri_session"); } catch {} playSound("ui/error"); });
  // Reconnect: Sitzung nach Server-Neustart automatisch wiederherstellen
  let socketFirstConnect = true;
  socket.on("disconnect", () => {
    playSound("voice/disconnected");
    if (loginPending) {
      endLoginPending();
      if (authModal?.classList.contains("active")) {
        const le = $("loginError");
        if (le) le.textContent = "Verbindung verloren – bitte erneut einloggen.";
      }
    }
  });
  socket.on("connect", () => {
    if (socketFirstConnect) { socketFirstConnect = false; return; }
    if (worldActive) { socket.emit("worldJoin"); worldEmitMove(true); }
    if (roomId || stream) { playSound("voice/reconnecting"); leaveVoice(); }
    let sess = null;
    try { sess = JSON.parse(localStorage.getItem("cucuri_session") || "null"); } catch {}
    if (sess && sess.username && sess.token) {
      silentLogin = true;
      socket.emit("loginWithToken", { username: sess.username, token: sess.token });
    } else if (currentUser()) {
      try { localStorage.removeItem("cucuri_username"); } catch {}
      if (chatContainer) chatContainer.style.display = "none";
      chatContainer?.classList.add("hidden");
      authModal?.classList.add("active");
      setView("chat");
      ["logoutBtn", "profileBtn", "adminToggle", "coinPill"].forEach((id) => $(id)?.classList.add("hidden"));
      const le = $("loginError");
      if (le) le.textContent = "Verbindung neu aufgebaut – bitte erneut einloggen.";
    }
  });
  // Automatisch eingeloggt bleiben ("Dieses Gerät merken")
  try {
    const sess = JSON.parse(localStorage.getItem("cucuri_session") || "null");
    if (sess && sess.username && sess.token) { silentLogin = true; socket.emit("loginWithToken", { username: sess.username, token: sess.token }); }
  } catch {}
  socket.on("loginSuccess", (data) => {
    endLoginPending();
    const username = typeof data === "string" ? data : data?.username;
    const token = typeof data === "object" && data ? data.token : null;
    if (!username) return;
    if (silentLogin) silentLogin = false; else playSound("ui/success");
    sessionUsername = username;
    try {
      localStorage.setItem("cucuri_username", username);
    } catch {
      // Blockierter Storage (Private-Modus/Quota) darf einen erfolgreichen
      // Login nicht unterbrechen — Remember-Me persistiert dann einfach nicht.
    }
    try {
      if (token && $("rememberMe")?.checked !== false) localStorage.setItem("cucuri_session", JSON.stringify({ username, token }));
      else localStorage.removeItem("cucuri_session");
    } catch {}
    authModal?.classList.remove("active"); chatContainer?.classList.remove("hidden");
    if (chatContainer) chatContainer.style.display = "flex";
    $("jugendwortBtn")?.classList.remove("hidden");
    $("logoutBtn")?.classList.remove("hidden"); $("profileBtn")?.classList.remove("hidden"); $("coinPill")?.classList.remove("hidden");
    if (username === "Divo") $("adminToggle")?.classList.remove("hidden");
    updateWorldSwitch();
    // Mikrofon-Zugriff automatisch anfragen (Stream wird nur lokal gehalten,
    // übertragen wird erst nach "Voice beitreten").
    ensureMic();
  });
  $("logoutBtn")?.addEventListener("click", () => {
    socket.emit("logout");
    if (roomId) playSound("voice/leave"); else playSound("ui/click");
    leaveVoice();
    setView("chat");
    sessionUsername = null;
    updateWorldSwitch();
    activeJob = null;
    renderJobPanel();
    try { localStorage.removeItem("cucuri_session"); } catch {}
    if (chatContainer) chatContainer.style.display = "none";
    chatContainer?.classList.add("hidden");
    authModal?.classList.add("active");
    $("logoutBtn")?.classList.add("hidden");
    $("profileBtn")?.classList.add("hidden");
    $("coinPill")?.classList.add("hidden");
    $("adminToggle")?.classList.add("hidden");
  });
  $("coinPill")?.addEventListener("click", () => {
    socket.emit("getEconomy");
    renderWallet();
    openGameModal("walletModal");
  });
  for (const [btn, modal] of [["walletClose", "walletModal"], ["jobClose", "jobModal"], ["shopClose", "shopModal"], ["cityClose", "cityModal"], ["computerClose", "computerModal"]]) {
    $(btn)?.addEventListener("click", () => $(modal)?.classList.remove("active"));
  }
  function addMessage(data) { if (!messages) return; const node = document.createElement("div"); node.className = "message"; if (data._id) node.dataset.mid = data._id; if (data.username === "System") node.classList.add("is-system"); node.innerHTML = `<div class="msg-header"><span class="msg-avatar"></span><span class="msg-username"></span><time class="msg-time"></time></div><div class="msg-text"></div>`; const unameEl = node.querySelector(".msg-username"); const msgIsAdmin = data.isAdmin === true; unameEl.textContent = data.username; unameEl.dataset.username = data.username; if (msgIsAdmin) { node.classList.add("is-admin"); const rank = document.createElement("span"); rank.className = "rank-badge"; rank.textContent = "Admin"; unameEl.after(rank); } else if (data.senderBanned === true) { node.classList.add("is-banned"); const ban = document.createElement("span"); ban.className = "rank-badge rank-badge--banned"; ban.textContent = "Gebannt"; unameEl.after(ban); } else if (data.color) unameEl.style.color = data.color; node.querySelector(".msg-avatar").textContent = data.avatar || ""; node.querySelector(".msg-time").textContent = data.timestamp || ""; node.querySelector(".msg-text").textContent = data.msg; if (activeUser() === "Divo" && data._id) { node.classList.add("deletable"); const del = document.createElement("button"); del.type = "button"; del.className = "msg-delete-btn"; del.textContent = "✕"; del.title = "Nachricht löschen"; del.addEventListener("click", (e) => { e.stopPropagation(); if (confirm("Diese Nachricht wirklich löschen?")) socket.emit("adminDeleteMessage", { id: data._id }); }); node.querySelector(".msg-header").append(del); } messages.appendChild(node); }
  socket.on("adminMessageDeleted", ({ id }) => { if (id) document.querySelector(`.message[data-mid="${id}"]`)?.remove(); });
  socket.on("loadHistory", (history) => { messages.innerHTML = ""; history.forEach(addMessage); messages.scrollTop = messages.scrollHeight; });
  socket.on("chatMessage", (data) => { addMessage(data); messages.scrollTop = messages.scrollHeight; spawnWorldBubble(data.username, data.msg); if (data.username !== activeUser()) playSound("chat/received"); });
  const sendMessage = () => { const input = $("messageInput"); const text = input?.value.trim(); if (text) { socket.emit("chatMessage", text); input.value = ""; playSound("chat/sent"); } };
  $("sendBtn")?.addEventListener("click", sendMessage); $("messageInput")?.addEventListener("keydown", (e) => e.key === "Enter" && sendMessage());
  socket.on("updateUserList", ({ online, offline }) => {
    if (!onlineList) return;
    onlineList.innerHTML = "";
    const norm = (e) => (typeof e === "string" ? { username: e } : e);
    lastOnline = (online || []).map(norm).filter((e) => e && e.username);
    [...(online || []).map((e) => [norm(e), true]), ...(offline || []).map((e) => [norm(e), false])].forEach(([entry, isOnline]) => {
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
      li.append(nm);
      if (entry.isAdmin) {
        const rank = document.createElement("span");
        rank.className = "rank-badge";
        rank.textContent = "Admin";
        li.append(rank);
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
  toggleGamesBtn?.addEventListener("click", (event) => { event.stopPropagation(); gamesMenu?.classList.toggle("closed"); playSound("ui/click"); });
  $("adminToggle")?.addEventListener("click", () => { $("adminPanel")?.classList.toggle("hidden"); playSound("ui/click"); });
  $("banBtn")?.addEventListener("click", () => { const username = $("banUsername")?.value.trim(); if (username) socket.emit("adminToggleBan", { username }); });
  $("renameBtn")?.addEventListener("click", () => { const oldName = $("oldName")?.value.trim(), newName = $("newName")?.value.trim(); if (oldName && newName) socket.emit("adminRenameUser", { oldName, newName }); });
  $("clearChatBtn")?.addEventListener("click", () => { if (confirm("Gesamten Chat wirklich löschen?")) socket.emit("adminClearChat"); });
  const ecoDo = (action) => {
    const target = $("ecoTarget")?.value.trim();
    const amount = parseInt($("ecoAmount")?.value, 10);
    if (!target || !Number.isFinite(amount)) { const m = $("ecoMsg"); if (m) m.textContent = "Spieler + Betrag eingeben."; return; }
    socket.emit("adminEconomy", { target, action, amount });
  };
  $("ecoSetBtn")?.addEventListener("click", () => ecoDo("set"));
  $("ecoAddBtn")?.addEventListener("click", () => ecoDo("add"));
  $("ecoRemoveBtn")?.addEventListener("click", () => ecoDo("remove"));
  socket.on("adminEconomyResult", (res) => {
    const m = $("ecoMsg");
    if (m) { m.textContent = res.message || ""; m.style.color = res.ok ? "" : "#ff8d98"; }
    playSound(res && res.ok ? "ui/success" : "ui/error");
  });
  socket.on("adminActionResult", ({ message }) => alert(message));
  const youthModal = $("jugendwortModal");
  $("jugendwortBtn")?.addEventListener("click", () => { if (youthModal && !youthModal.classList.contains("active")) { youthModal.classList.add("active"); playSound("ui/open"); } });
  $("jwCloseBtn")?.addEventListener("click", () => { if (youthModal?.classList.contains("active")) { youthModal.classList.remove("active"); playSound("ui/close"); } });

  // ===== Profil =====
  const profileModal = $("profileModal");
  function profileMsg(text, isError = false) { const el = $("profileMsg"); if (!el) return; el.textContent = text || ""; el.style.color = isError ? "#ff8d98" : ""; }
  function markSelected(gridId, value) { document.querySelectorAll(`#${gridId} button`).forEach((b) => b.classList.toggle("selected", b.dataset.value === (value || ""))); }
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
    socket.emit("getProfile", { username });
  }
  socket.on("profileData", (p) => {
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
  $("profileClose")?.addEventListener("click", () => { if (profileModal?.classList.contains("active")) { profileModal.classList.remove("active"); playSound("ui/close"); } });
  $("profileSaveBtn")?.addEventListener("click", () => {
    profileMsg("Speichert …");
    socket.emit("saveProfile", { bio: $("profileBioInput")?.value || "", color: selectedColor, avatar: selectedAvatar });
  });
  // Sound-Einstellungen (lokal, localStorage-Key cucuri_sound; kein Server).
  function refreshSoundSettings() {
    const s = SoundManager.getSettings();
    const set = (id, v) => { const el = $(id); if (el) el.value = String(Math.round(v * 100)); };
    const en = $("soundEnabled"); if (en) en.checked = s.enabled !== false;
    set("soundMaster", s.master); set("soundUI", s.ui); set("soundNotif", s.notification);
    set("soundVoice", s.voice); set("soundWorld", s.world); set("soundAmbient", s.ambient);
  }
  function initSoundSettings() {
    if (initSoundSettings._done) return; initSoundSettings._done = true;
    const num = (id, fn) => { $(id)?.addEventListener("input", (e) => fn(Number(e.target.value) / 100)); };
    $("soundEnabled")?.addEventListener("change", (e) => SoundManager.setMuted(!e.target.checked));
    num("soundMaster", (v) => SoundManager.setMasterVolume(v));
    num("soundUI", (v) => SoundManager.setCategoryVolume("ui", v));
    num("soundNotif", (v) => SoundManager.setCategoryVolume("notification", v));
    num("soundVoice", (v) => SoundManager.setCategoryVolume("voice", v));
    num("soundWorld", (v) => SoundManager.setCategoryVolume("world", v));
    num("soundAmbient", (v) => SoundManager.setCategoryVolume("ambient", v));
    refreshSoundSettings();
  }
  // HINWEIS: initSoundSettings() wird erst NACH dem SoundManager aufgerufen
  // (weiter unten) — sonst Temporal-Dead-Zone-ReferenceError, der das ganze
  // Init abbrechen und u.a. Login/Registrierung lahmlegen würde.
  // Klick auf Username (Chat) oder Lobby-Eintrag öffnet das Profil
  document.addEventListener("click", (event) => {
    if (event.target.closest("#profileModal")) return;
    const el = event.target.closest("[data-username]");
    if (!el || !activeUser() || chatContainer?.classList.contains("hidden")) return;
    const profName = el.dataset.username;
    if (profName && profName !== "System") openProfile(profName);
  });

  const VIEW_IDS = { chat: "Chat", world: "World" };
  // Mobiler Welt-Zugang: Umschalter nur zeigen, wenn Welt erlaubt (sonst bleibt er per CSS versteckt)
  function updateWorldSwitch() {
    document.querySelector(".view-switch")?.classList.toggle("world-allowed", isWorldAllowed());
  }
  function setView(view) {
    if (!VIEW_IDS[view]) view = "chat";
    updateWorldSwitch();
    // Public: Welt gesperrt → Coming Soon
    if (view === "world" && !isWorldAllowed()) {
      $("worldView")?.classList.add("hidden");
      $("comingSoon")?.classList.remove("hidden");
      $("chatContainer")?.classList.remove("view-voice");
      worldStop();
      ["chat", "world"].forEach((v) => $("viewBtn" + VIEW_IDS[v])?.classList.toggle("active", v === "world"));
      return;
    }
    $("comingSoon")?.classList.add("hidden");
    ["chat", "world"].forEach((v) => $("viewBtn" + VIEW_IDS[v])?.classList.toggle("active", v === view));
    $("messages")?.classList.toggle("hidden", view !== "chat");
    $("worldView")?.classList.toggle("hidden", view !== "world");
    $("chatContainer")?.classList.toggle("view-voice", view !== "chat");
    if (view === "world") worldStart(); else worldStop();
  }
  $("viewBtnChat")?.addEventListener("click", () => { playSound("ui/click"); setView("chat"); });
  $("viewBtnWorld")?.addEventListener("click", () => { playSound("ui/click"); setView("world"); });
  // "Zurück ->" in der Welt: nur Ansicht wechseln (Chat + Lobby + Voice),
  // Voice-Verbindung, Room, Stream und Mute-State bleiben unangetastet.
  $("worldBackBtn")?.addEventListener("click", () => { playSound("ui/click"); setView("chat"); });

  // ===== 2D-Welt: Datenmodell (Geometrie zuerst, Deko danach) =====
  // Koordinatenraum 960x600 = Server-Protokoll (kein Backend-Change).
  // Maßstab: Player-Radius 16 (Durchmesser 32) als Referenz für alles.
  // ===== WORLD: Villa + Dorf, 2 Etagen, Zonen =====
  const WORLD = {
    w: 2400, h: 1800,
    // Villa EG — offset 800,1200 (800x400)
    rooms: [
      // Villa EG (y 1400-1800)
      { id: "kitchen", name: "Küche", x: 836, y: 1436, w: 220, h: 180, zone: "villa", floor: 0, floorColor: "rgba(170,200,215,.08)" },
      { id: "dining", name: "Esszimmer", x: 1056, y: 1436, w: 68, h: 100, zone: "villa", floor: 0, floorColor: "rgba(200,180,140,.08)" },
      { id: "living_room", name: "Wohnzimmer", x: 1136, y: 1436, w: 260, h: 180, zone: "villa", floor: 0, floorColor: "rgba(150,130,200,.08)" },
      { id: "gaming", name: "Gaming", x: 1436, y: 1436, w: 288, h: 180, zone: "villa", floor: 0, floorColor: "rgba(121,220,232,.07)" },
      { id: "toilet", name: "Toilette", x: 836, y: 1616, w: 90, h: 84, zone: "villa", floor: 0, floorColor: "rgba(180,210,200,.09)" },
      { id: "chill", name: "Chill-Ecke", x: 926, y: 1616, w: 130, h: 84, zone: "villa", floor: 0, floorColor: "rgba(255,190,120,.09)" },
      { id: "lounge", name: "Flur", x: 836, y: 1700, w: 888, h: 80, zone: "villa", floor: 0, floorColor: "rgba(200,150,100,.05)" },
      { id: "entrance", name: "Eingang", x: 836, y: 1780, w: 180, h: 100, zone: "villa", floor: 0, floorColor: "rgba(200,170,120,.06)" },
      { id: "office", name: "Arbeitszimmer", x: 1016, y: 1780, w: 160, h: 100, zone: "villa", floor: 0, floorColor: "rgba(140,170,180,.08)" },
      { id: "storage", name: "Abstellraum", x: 1176, y: 1780, w: 100, h: 100, zone: "villa", floor: 0, floorColor: "rgba(180,180,160,.07)" },
      // OG (y 1200-1400)
      { id: "bedroom", name: "Schlafzimmer", x: 836, y: 1236, w: 260, h: 180, zone: "villa", floor: 1, floorColor: "rgba(200,140,160,.08)" },
      { id: "bedroom2", name: "Gästezimmer", x: 1096, y: 1236, w: 180, h: 140, zone: "villa", floor: 1, floorColor: "rgba(180,160,200,.08)" },
      { id: "bathroom", name: "Badezimmer", x: 1276, y: 1236, w: 160, h: 140, zone: "villa", floor: 1, floorColor: "rgba(140,190,200,.09)" },
      { id: "hallway_up", name: "Flur OG", x: 836, y: 1416, w: 888, h: 40, zone: "villa", floor: 1, floorColor: "rgba(200,150,100,.05)" },
      { id: "balcony", name: "Balkon", x: 1436, y: 1236, w: 288, h: 80, zone: "villa", floor: 1, floorColor: "rgba(160,200,180,.07)" },
      // Dorf (y 200-1000, x 400-2000)
      { id: "village_center", name: "Marktplatz", x: 1060, y: 620, w: 280, h: 160, zone: "village", floor: 0, floorColor: "rgba(100,150,100,.07)" },
      { id: "village_road", name: "Dorfstraße", x: 400, y: 700, w: 1600, h: 60, zone: "village", floor: 0, floorColor: "rgba(120,110,90,.06)" },
      { id: "post", name: "Post", x: 500, y: 520, w: 140, h: 100, zone: "village", floor: 0, floorColor: "rgba(200,180,120,.08)" },
      { id: "shop", name: "Shop", x: 1760, y: 520, w: 140, h: 100, zone: "village", floor: 0, floorColor: "rgba(140,180,160,.08)" },
      { id: "park", name: "Park", x: 500, y: 780, w: 200, h: 120, zone: "village", floor: 0, floorColor: "rgba(120,170,120,.08)" },
      { id: "cafe", name: "Café", x: 1660, y: 780, w: 200, h: 120, zone: "village", floor: 0, floorColor: "rgba(180,140,120,.08)" },
      { id: "rathaus", name: "Rathaus", x: 1060, y: 380, w: 280, h: 100, zone: "village", floor: 0, floorColor: "rgba(150,140,180,.08)" },
      { id: "village_house_01", name: "Haus 1", x: 600, y: 900, w: 120, h: 80, zone: "village", floor: 0, floorColor: "rgba(180,160,140,.06)" },
      { id: "village_house_02", name: "Haus 2", x: 1800, y: 900, w: 120, h: 80, zone: "village", floor: 0, floorColor: "rgba(180,160,140,.06)" },
      { id: "village_house_03", name: "Haus 3", x: 600, y: 1000, w: 120, h: 80, zone: "village", floor: 0, floorColor: "rgba(180,160,140,.06)" },
      // House 01 Interior (betretbar)
      { id: "house_01_entry", name: "Haus 01 Eingang", x: 620, y: 960, w: 40, h: 20, zone: "village", floor: 0, floorColor: "rgba(200,180,140,.06)" },
      { id: "house_01_living", name: "Haus 01 Wohnzimmer", x: 600, y: 900, w: 60, h: 40, zone: "village", floor: 0, floorColor: "rgba(150,130,200,.06)" },
      { id: "house_01_kitchen", name: "Haus 01 Küche", x: 660, y: 900, w: 60, h: 40, zone: "village", floor: 0, floorColor: "rgba(170,200,215,.06)" },
      { id: "house_01_bath", name: "Haus 01 Bad", x: 600, y: 940, w: 60, h: 40, zone: "village", floor: 0, floorColor: "rgba(140,190,200,.06)" },
      { id: "house_01_bedroom", name: "Haus 01 Schlafzimmer", x: 660, y: 940, w: 60, h: 40, zone: "village", floor: 0, floorColor: "rgba(200,140,160,.06)" },
      // House 02 Interior
      { id: "house_02_entry", name: "Haus 02 Eingang", x: 1820, y: 960, w: 40, h: 20, zone: "village", floor: 0, floorColor: "rgba(200,180,140,.06)" },
      { id: "house_02_living", name: "Haus 02 Wohnzimmer", x: 1800, y: 900, w: 60, h: 40, zone: "village", floor: 0, floorColor: "rgba(150,130,200,.06)" },
      { id: "house_02_kitchen", name: "Haus 02 Küche", x: 1860, y: 900, w: 60, h: 40, zone: "village", floor: 0, floorColor: "rgba(170,200,215,.06)" },
      { id: "house_02_bath", name: "Haus 02 Bad", x: 1800, y: 940, w: 60, h: 40, zone: "village", floor: 0, floorColor: "rgba(140,190,200,.06)" },
      { id: "house_02_guest", name: "Haus 02 Gästezimmer", x: 1860, y: 940, w: 60, h: 40, zone: "village", floor: 0, floorColor: "rgba(180,160,200,.06)" },
      { id: "village_residential", name: "Wohnviertel", x: 400, y: 900, w: 1600, h: 200, zone: "village", floor: 0, floorColor: "rgba(160,140,120,.04)" },
    ],
    walls: [
      // Villa EG Außen
      { x: 800, y: 1400, w: 800, h: 12, zone: "villa", floor: 0 },
      { x: 800, y: 1880, w: 800, h: 12, zone: "villa", floor: 0 },
      { x: 800, y: 1400, w: 12, h: 492, zone: "villa", floor: 0 },
      { x: 1600, y: 1400, w: 12, h: 492, zone: "villa", floor: 0 },
      // Villa EG Innen
      { x: 836, y: 1700, w: 110, h: 12, zone: "villa", floor: 0 },
      { x: 1000, y: 1700, w: 253, h: 12, zone: "villa", floor: 0 },
      { x: 1307, y: 1700, w: 253, h: 12, zone: "villa", floor: 0 },
      { x: 1614, y: 1700, w: 110, h: 12, zone: "villa", floor: 0 },
      { x: 1124, y: 1400, w: 12, h: 180, zone: "villa", floor: 0 },
      { x: 1056, y: 1400, w: 12, h: 100, zone: "villa", floor: 0 },
      { x: 1424, y: 1400, w: 12, h: 180, zone: "villa", floor: 0 },
      { x: 836, y: 1616, w: 220, h: 12, zone: "villa", floor: 0 },
      { x: 926, y: 1616, w: 12, h: 84, zone: "villa", floor: 0 },
      { x: 1016, y: 1780, w: 12, h: 100, zone: "villa", floor: 0 },
      { x: 1176, y: 1780, w: 12, h: 100, zone: "villa", floor: 0 },
      // Villa OG
      { x: 800, y: 1200, w: 800, h: 12, zone: "villa", floor: 1 },
      { x: 800, y: 1800, w: 800, h: 12, zone: "villa", floor: 1 },
      { x: 800, y: 1200, w: 12, h: 600, zone: "villa", floor: 1 },
      { x: 1600, y: 1200, w: 12, h: 600, zone: "villa", floor: 1 },
      { x: 836, y: 1456, w: 888, h: 12, zone: "villa", floor: 1 },
      { x: 1096, y: 1200, w: 12, h: 180, zone: "villa", floor: 1 },
      { x: 1276, y: 1200, w: 12, h: 180, zone: "villa", floor: 1 },
      // Dorf Außen
      { x: 380, y: 180, w: 1640, h: 12, zone: "village", floor: 0 },
      // House 01 Wände
      { x: 600, y: 900, w: 120, h: 12, zone: "village", floor: 0 },
      { x: 600, y: 980, w: 40, h: 12, zone: "village", floor: 0 },
      { x: 680, y: 980, w: 40, h: 12, zone: "village", floor: 0 },
      { x: 600, y: 900, w: 12, h: 80, zone: "village", floor: 0 },
      { x: 708, y: 900, w: 12, h: 80, zone: "village", floor: 0 },
      // House 02 Wände
      { x: 1800, y: 900, w: 120, h: 12, zone: "village", floor: 0 },
      { x: 1800, y: 980, w: 40, h: 12, zone: "village", floor: 0 },
      { x: 1880, y: 980, w: 40, h: 12, zone: "village", floor: 0 },
      { x: 1800, y: 900, w: 12, h: 80, zone: "village", floor: 0 },
      { x: 1908, y: 900, w: 12, h: 80, zone: "village", floor: 0 },
      { x: 380, y: 1100, w: 1640, h: 12, zone: "village", floor: 0 },
      { x: 380, y: 180, w: 12, h: 932, zone: "village", floor: 0 },
      { x: 2020, y: 180, w: 12, h: 932, zone: "village", floor: 0 },
    ],
    doors: [
      { id: "door_kitchen_lounge", x: 946, y: 1696, w: 54, h: 20, from: "kitchen", to: "lounge", zone: "villa", floor: 0, state: "open" },
      { id: "door_living_lounge", x: 1253, y: 1696, w: 54, h: 20, from: "living_room", to: "lounge", zone: "villa", floor: 0, state: "open" },
      { id: "door_gaming_lounge", x: 1560, y: 1696, w: 54, h: 20, from: "gaming", to: "lounge", zone: "villa", floor: 0, state: "open" },
      { id: "door_toilet_chill", x: 920, y: 1610, w: 20, h: 54, from: "toilet", to: "chill", zone: "villa", floor: 0, state: "open" },
      { id: "door_office_entrance", x: 1100, y: 1776, w: 50, h: 20, from: "office", to: "entrance", zone: "villa", floor: 0, state: "open" },
      { id: "door_stairs", x: 1280, y: 1456, w: 60, h: 20, from: "lounge", to: "hallway_up", zone: "villa", floor: 0, state: "open" },
      { id: "door_villa_exit", x: 920, y: 1860, w: 50, h: 20, from: "entrance", to: "village_center", zone: "villa", floor: 0, state: "open" },
      { id: "house_01_front", x: 640, y: 980, w: 40, h: 12, from: "house_01_entry", to: "village_road", zone: "village", floor: 0, state: "closed" },
      { id: "house_02_front", x: 1840, y: 980, w: 40, h: 12, from: "house_02_entry", to: "village_road", zone: "village", floor: 0, state: "closed" },
      { id: "house_01_living_kitchen", x: 660, y: 920, w: 12, h: 40, from: "house_01_living", to: "house_01_kitchen", zone: "village", floor: 0, state: "open" },
      { id: "house_02_living_kitchen", x: 1860, y: 920, w: 12, h: 40, from: "house_02_living", to: "house_02_kitchen", zone: "village", floor: 0, state: "open" },
    ],
    seats: [
      { id: "k1", x: 940, y: 1540, room: "kitchen", zone: "villa", floor: 0 },
      { id: "k2", x: 1040, y: 1540, room: "kitchen", zone: "villa", floor: 0 },
      { id: "s1", x: 1240, y: 1520, room: "living_room", zone: "villa", floor: 0 },
      { id: "s2", x: 1320, y: 1520, room: "living_room", zone: "villa", floor: 0 },
      { id: "g1", x: 1495, y: 1572, room: "gaming", zone: "villa", floor: 0 },
      { id: "g2", x: 1580, y: 1572, room: "gaming", zone: "villa", floor: 0 },
      { id: "g3", x: 1665, y: 1572, room: "gaming", zone: "villa", floor: 0 },
      { id: "c1", x: 980, y: 1650, room: "chill", zone: "villa", floor: 0 },
      { id: "b1", x: 950, y: 1300, room: "bedroom", zone: "villa", floor: 1 },
      { id: "b2", x: 1150, y: 1300, room: "bedroom2", zone: "villa", floor: 1 },
      { id: "v1", x: 1200, y: 700, room: "village_center", zone: "village", floor: 0 },
      { id: "p1", x: 600, y: 850, room: "park", zone: "village", floor: 0 },
    ],
    spawn: { x: 926, y: 1830, zone: "villa", floor: 0, room: "entrance" },
    // Begehbare Zonen-Rechtecke (Movement bleibt innerhalb der echten Welt)
    bounds: {
      villa: { x: 800, y: 1200, w: 812, h: 692 },
      village: { x: 380, y: 180, w: 1652, h: 932 },
    },
  };
  const ROOM_NAMES = { lounge: "Flur", kitchen: "Küche", living: "Wohnzimmer", living_room: "Wohnzimmer", gaming: "Gaming-Zimmer", chill: "Chill-Ecke", toilet: "Toilette", bedroom: "Schlafzimmer", bedroom2: "Gästezimmer", bathroom: "Badezimmer", office: "Arbeitszimmer", dining: "Esszimmer", storage: "Abstellraum", hallway: "Flur", hallway_up: "Flur OG", balcony: "Balkon", village_center: "Marktplatz", village_road: "Dorfstraße", cafe: "Café", shop: "Shop", post: "Post", park: "Park", rathaus: "Rathaus" };
  const PLAYER_R = 14;
  // Solide Möbel (AABB). Zone/Floor beachten — nur aktuelle Zone blockiert.
  const WORLD_FURNITURE_SOLIDS = [
    { x: 60, y: 60, w: 160, h: 26, zone: "villa", floor: 0 },
    { x: 252, y: 58, w: 40, h: 72, zone: "villa", floor: 0 },
    { x: 60, y: 150, w: 64, h: 56, zone: "villa", floor: 0 },
    { x: 174, y: 184, w: 52, h: 52, zone: "villa", floor: 0 },
    { x: 400, y: 120, w: 130, h: 44, zone: "villa", floor: 0 },
    { x: 425, y: 188, w: 80, h: 28, zone: "villa", floor: 0 },
    { x: 430, y: 58, w: 70, h: 18, zone: "villa", floor: 0 },
    { x: 566, y: 60, w: 40, h: 100, zone: "villa", floor: 0 },
    { x: 660, y: 90, w: 70, h: 26, zone: "villa", floor: 0 },
    { x: 745, y: 90, w: 70, h: 26, zone: "villa", floor: 0 },
    { x: 830, y: 90, w: 70, h: 26, zone: "villa", floor: 0 },
    { x: 685, y: 130, w: 20, h: 20, zone: "villa", floor: 0 },
    { x: 770, y: 130, w: 20, h: 20, zone: "villa", floor: 0 },
    { x: 855, y: 130, w: 20, h: 20, zone: "villa", floor: 0 },
    { x: 90, y: 470, w: 32, h: 32, zone: "villa", floor: 0 },
    { x: 160, y: 490, w: 32, h: 32, zone: "villa", floor: 0 },
    { x: 120, y: 440, w: 44, h: 24, zone: "villa", floor: 0 },
    { x: 700, y: 460, w: 30, h: 56, zone: "villa", floor: 0 },
    { x: 860, y: 480, w: 24, h: 24, zone: "villa", floor: 0 },
    // OG
    { x: 60, y: 60, w: 120, h: 26, zone: "villa", floor: 1 },
    { x: 340, y: 60, w: 80, h: 26, zone: "villa", floor: 1 },
    { x: 500, y: 60, w: 80, h: 26, zone: "villa", floor: 1 },
    { x: 60, y: 80, w: 100, h: 50, zone: "villa", floor: 1 },
    { x: 500, y: 80, w: 60, h: 50, zone: "villa", floor: 1 },
    // Toilette/Büro/Lager
    { x: 50, y: 230, w: 50, h: 30, zone: "villa", floor: 0 },
    { x: 230, y: 410, w: 120, h: 40, zone: "villa", floor: 0 },
    { x: 390, y: 410, w: 70, h: 50, zone: "villa", floor: 0 },
    // Dorf
    { x: 360, y: 400, w: 240, h: 20, zone: "village", floor: 0 },
    { x: 70, y: 130, w: 60, h: 40, zone: "village", floor: 0 },
    { x: 670, y: 130, w: 60, h: 40, zone: "village", floor: 0 },
    { x: 370, y: 60, w: 60, h: 40, zone: "village", floor: 0 },
  ];
  function worldSolidsFor(zone, floor) {
    const base = WORLD.walls.filter((w) => w.zone === zone && w.floor === floor);
    const furn = WORLD_FURNITURE_SOLIDS.filter((s) => s.zone === zone && s.floor === floor);
    const dyn = worldDynamicSolids.filter((s) => !s.zone || (s.zone === zone && s.floor === floor));
    return base.concat(furn).concat(dyn);
  }
  // Echte Raum-Geometrie — dynamisch aus WORLD.rooms, Zone/Floor beachten
  function worldRoomAt(x, y, zone, floor) {
    zone = zone || worldPlayer.zone || "villa";
    floor = floor !== undefined ? floor : (worldPlayer.floor || 0);
    for (const r of WORLD.rooms) {
      if (r.zone !== zone || r.floor !== floor) continue;
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return r.id;
    }
    return zone === "village" ? "village_road" : (floor === 1 ? "hallway_up" : "lounge");
  }
  // Kreis-gegen-AABB. Zone/Floor filtern — nur aktuelle Zone blockiert. Türen geschlossen = solid.
  function worldHitsSolid(x, y, zone, floor) {
    zone = zone || worldPlayer.zone || "villa";
    floor = floor !== undefined ? floor : (worldPlayer.floor || 0);
    const r = PLAYER_R;
    const solids = worldSolidsFor(zone, floor);
    for (const s of solids) {
      const cx = Math.max(s.x, Math.min(x, s.x + s.w));
      const cy = Math.max(s.y, Math.min(y, s.y + s.h));
      const dx = x - cx, dy = y - cy;
      if (dx * dx + dy * dy < r * r) return true;
    }
    // Türen: closed = solid (inkl. opening/closing als solid)
    for (const d of WORLD.doors) {
      if (d.zone !== zone || d.floor !== floor) continue;
      const st = doorStates.get(d.id) || d.state || "open";
      if (st === "closed" || st === "opening" || st === "closing") {
        const cx = Math.max(d.x, Math.min(x, d.x + d.w));
        const cy = Math.max(d.y, Math.min(y, d.y + d.h));
        const dx = x - cx, dy = y - cy;
        if (dx * dx + dy * dy < r * r) return true;
      }
    }
    return false;
  }
  const worldPlayer = { x: WORLD.spawn.x, y: WORLD.spawn.y, zone: WORLD.spawn.zone, floor: WORLD.spawn.floor, sitting: false, seatId: null, room: WORLD.spawn.room };
  const worldRemotes = new Map();
  // NPC Foundation — zone/floor-aware, server-authority vorbereitet
  const NPCS = [
    { id: "npc_post", name: "Postmitarbeiter", zone: "village", floor: 0, x: 570, y: 570, target: "shop", state: "working", speed: 45, path: [] },
    { id: "npc_anna", name: "Anna", zone: "village", floor: 0, x: 1200, y: 700, target: "park", state: "walking", speed: 50, path: [] },
    { id: "npc_ben", name: "Ben", zone: "village", floor: 0, x: 1830, y: 570, target: "cafe", state: "walking", speed: 48, path: [] },
    { id: "npc_cafe", name: "Café-Mitarbeiter", zone: "village", floor: 0, x: 1760, y: 850, target: "cafe", state: "working", speed: 0, path: [] },
  ];
  const VILLAGE_WAYPOINTS = {
    post: { x: 570, y: 570, zone: "village", floor: 0 },
    shop: { x: 1830, y: 570, zone: "village", floor: 0 },
    cafe: { x: 1760, y: 850, zone: "village", floor: 0 },
    park: { x: 600, y: 850, zone: "village", floor: 0 },
    rathaus: { x: 1200, y: 430, zone: "village", floor: 0 },
    village_center: { x: 1200, y: 700, zone: "village", floor: 0 },
    villa_gate: { x: 1200, y: 1080, zone: "village", floor: 0 },
    street_north: { x: 1200, y: 400, zone: "village", floor: 0 },
    street_south: { x: 1200, y: 900, zone: "village", floor: 0 },
    house_01_front: { x: 660, y: 980, zone: "village", floor: 0 },
    house_02_front: { x: 1860, y: 980, zone: "village", floor: 0 },
  };
  const doorStates = new Map();
  // A* Navigation — Grid 32px, berücksichtigt Wände/Möbel/Türen/Zonen/Floors
  function findPathAStar(start, goal, zone, floor) {
    zone = zone || worldPlayer.zone; floor = floor !== undefined ? floor : worldPlayer.floor;
    if (zone !== goal.zone || floor !== goal.floor) return null; // Zone-Wechsel braucht Transition Node
    const GRID = 32;
    const cols = Math.ceil(WORLD.w / GRID), rows = Math.ceil(WORLD.h / GRID);
    const toCell = (p) => ({ c: Math.floor(p.x / GRID), r: Math.floor(p.y / GRID) });
    const s = toCell(start), g = toCell(goal);
    const key = (c, r) => `${c},${r}`;
    const isBlocked = (c, r) => {
      const x = c * GRID + GRID/2, y = r * GRID + GRID/2;
      if (x < 0 || x >= WORLD.w || y < 0 || y >= WORLD.h) return true;
      return worldHitsSolid(x, y, zone, floor);
    };
    if (isBlocked(s.c, s.r) || isBlocked(g.c, g.r)) return null;
    const open = [{ c: s.c, r: s.r, g: 0, h: Math.abs(g.c - s.c) + Math.abs(g.r - s.r), parent: null }];
    const closed = new Set();
    const heuristic = (c, r) => Math.abs(g.c - c) + Math.abs(g.r - r);
    while (open.length) {
      open.sort((a, b) => (a.g + a.h) - (b.g + b.h));
      const cur = open.shift();
      const curKey = key(cur.c, cur.r);
      if (closed.has(curKey)) continue;
      closed.add(curKey);
      if (cur.c === g.c && cur.r === g.r) {
        const path = [];
        let n = cur;
        while (n) { path.unshift({ x: n.c * GRID + GRID/2, y: n.r * GRID + GRID/2 }); n = n.parent; }
        return path;
      }
      for (const [dc, dr] of [[1,0],[-1,0],[0,1],[0,-1]]) {
        const nc = cur.c + dc, nr = cur.r + dr;
        const nKey = key(nc, nr);
        if (closed.has(nKey) || nc < 0 || nr < 0 || nc >= cols || nr >= rows || isBlocked(nc, nr)) continue;
        const ng = cur.g + 1;
        let existing = open.find((n) => n.c === nc && n.r === nr);
        if (!existing) open.push({ c: nc, r: nr, g: ng, h: heuristic(nc, nr), parent: cur });
        else if (ng < existing.g) { existing.g = ng; existing.parent = cur; }
      }
    }
    return null;
  }
  function navTo(target, zone, floor) {
    zone = zone || worldPlayer.zone; floor = floor !== undefined ? floor : worldPlayer.floor;
    const start = { x: worldPlayer.x, y: worldPlayer.y };
    const goal = typeof target === "string" ? VILLAGE_WAYPOINTS[target] : target;
    if (!goal) return null;
    return findPathAStar(start, goal, zone, floor);
  }
  function updateNPCs(dt) {
    const wpKeys = Object.keys(VILLAGE_WAYPOINTS);
    for (const npc of NPCS) {
      if (npc.zone !== worldPlayer.zone || npc.floor !== worldPlayer.floor) continue; // Streaming: nur gleiche Zone
      if (npc.id === "npc_cafe" && !completedBuildings.has("cafe")) continue; // Café-Mitarbeiter nur wenn fertig
      if (!npc.path || npc.path.length === 0) {
        // Neues Ziel wählen
        const curWp = npc.target;
        let next;
        do { next = wpKeys[Math.floor(Math.random() * wpKeys.length)]; } while (next === curWp && wpKeys.length > 1);
        npc.target = next;
        const goal = VILLAGE_WAYPOINTS[next];
        npc.path = findPathAStar({ x: npc.x, y: npc.y }, goal, npc.zone, npc.floor) || [];
        npc.state = npc.path.length ? "walking" : "idle";
      }
      if (npc.path && npc.path.length) {
        const tgt = npc.path[0];
        const dx = tgt.x - npc.x, dy = tgt.y - npc.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 4) { npc.path.shift(); if (!npc.path.length) npc.state = "idle"; }
        else {
          const step = npc.speed * dt;
          npc.x += (dx / dist) * step;
          npc.y += (dy / dist) * step;
          npc.state = "walking";
        }
      } else {
        // Idle → nach 2-5s wieder los
        if (!npc._idleUntil) npc._idleUntil = Date.now() + 2000 + Math.random() * 3000;
        if (Date.now() > npc._idleUntil) { npc._idleUntil = null; npc.path = []; }
      }
    }
  }
  let worldActive = false, worldRAF = 0, worldCtx = null, worldStarted = false, worldSelfBanned = false, worldResizeBound = false;
  let lastWorldEmit = 0, lastEmittedRoom = null, lastEmittedZone = null, lastEmittedSeat = undefined;
  let worldFlashMsg = "", worldFlashUntil = 0;

  function worldNote(msg) { worldFlashMsg = msg; worldFlashUntil = Date.now() + 4000; }
  function worldMyProfile() {
    const me = activeUser();
    const entry = lastOnline.find((e) => e && e.username === me);
    return { avatar: entry?.avatar || "😀", color: entry?.color || "#79dce8" };
  }
  // Senden bei Bewegung, sofort bei Raum-/Zonen-/Sitz-Wechsel (Voice reagiert schnell).
  function worldEmitMove(force = false) {
    const now = Date.now();
    const roomChanged = worldPlayer.room !== lastEmittedRoom;
    const zoneChanged = worldPlayer.zone !== lastEmittedZone;
    const seatChanged = worldPlayer.seatId !== lastEmittedSeat;
    if (!force && !roomChanged && !zoneChanged && !seatChanged && now - lastWorldEmit < 250) return;
    lastWorldEmit = now;
    lastEmittedRoom = worldPlayer.room;
    lastEmittedZone = worldPlayer.zone;
    lastEmittedSeat = worldPlayer.seatId;
    socket.emit("worldMove", {
      x: Math.round(worldPlayer.x),
      y: Math.round(worldPlayer.y),
      room: worldPlayer.room,
      zone: worldPlayer.zone,
      floor: worldPlayer.floor,
      seat: worldPlayer.seatId,
    });
  }
  const worldDynamicSolids = []; // z.B. Café-Theke im Dorf nach Completion
  // ===== Interactables: datengetrieben {id, Typ, Position, Radius, Raum/Zone} =====
  const INTERACTABLES = [
    // Villa EG
    { id: "villa_exit", type: "zone", x: 920, y: 1880, range: 45, room: "entrance", zone: "villa", floor: 0, toZone: "village", toPos: { x: 1200, y: 1080, zone: "village", floor: 0 } },
    { id: "village_entry", type: "zone", x: 1200, y: 1080, range: 45, room: "village_center", zone: "village", floor: 0, toZone: "villa", toPos: { x: 920, y: 1860, zone: "villa", floor: 0 } },
    { id: "house_01_front", type: "door", x: 660, y: 980, range: 40, room: "house_01_entry", zone: "village", floor: 0, doorId: "house_01_front" },
    { id: "house_02_front", type: "door", x: 1860, y: 980, range: 40, room: "house_02_entry", zone: "village", floor: 0, doorId: "house_02_front" },
    { id: "stairs_up", type: "stairs", x: 1280, y: 1740, range: 45, room: "lounge", zone: "villa", floor: 0, toFloor: 1, toPos: { x: 1280, y: 1436, zone: "villa", floor: 1 } },
    { id: "stairs_down", type: "stairs", x: 1280, y: 1436, range: 45, room: "hallway_up", zone: "villa", floor: 1, toFloor: 0, toPos: { x: 1280, y: 1740, zone: "villa", floor: 0 } },
    { id: "fridge", type: "shop", shopId: "fridge", x: 950, y: 1470, range: 55, room: "kitchen", zone: "villa", floor: 0 },
    { id: "comp_g1", type: "hub", x: 1500, y: 1500, range: 48, room: "gaming", zone: "villa", floor: 0 },
    { id: "comp_g2", type: "hub", x: 1590, y: 1500, range: 48, room: "gaming", zone: "villa", floor: 0 },
    { id: "comp_g3", type: "hub", x: 1680, y: 1500, range: 48, room: "gaming", zone: "villa", floor: 0 },
    // Dorf — Jobs & Shops nur hier
    { id: "post_terminal", type: "job", x: 570, y: 570, range: 55, room: "post", zone: "village", floor: 0 },
    { id: "shop_market", type: "shop", shopId: "market", x: 1830, y: 570, range: 60, room: "shop", zone: "village", floor: 0 },
    { id: "city_board", type: "city", x: 1200, y: 430, range: 60, room: "rathaus", zone: "village", floor: 0 },
    { id: "cafe_counter", type: "shop", shopId: "cafe", x: 1760, y: 850, range: 55, room: "cafe", zone: "village", floor: 0, enabled: false },
    { id: "drop_village_center", type: "dropoff", spotId: "drop_village_center", x: 1200, y: 700, range: 55, room: "village_center", zone: "village", floor: 0 },
    { id: "drop_shop", type: "dropoff", spotId: "drop_shop", x: 1830, y: 570, range: 55, room: "shop", zone: "village", floor: 0 },
    { id: "drop_post", type: "dropoff", spotId: "drop_post", x: 570, y: 570, range: 55, room: "post", zone: "village", floor: 0 },
    { id: "drop_park", type: "dropoff", spotId: "drop_park", x: 600, y: 850, range: 55, room: "park", zone: "village", floor: 0 },
  ];
  for (const s of WORLD.seats) {
    INTERACTABLES.push({ id: "chair_" + s.id, type: "sit", seatId: s.id, x: s.x, y: s.y, range: 40, room: s.room, zone: s.zone, floor: s.floor });
  }
  const dynamicInteractables = []; // z.B. Café-Theke nach Gebäude-Completion
  function allInteractables() { return INTERACTABLES.concat(dynamicInteractables); }
  let currentInteractable = null;
  function nearestInteractable() {
    if (worldPlayer.sitting && worldPlayer.seatId) {
      const own = allInteractables().find((it) => it.type === "sit" && it.seatId === worldPlayer.seatId);
      if (own) return own;
    }
    let best = null, bd = Infinity;
    for (const it of allInteractables()) {
      if (it.enabled === false) continue;
      if (it.zone && it.zone !== worldPlayer.zone) continue;
      if (it.floor !== undefined && it.floor !== worldPlayer.floor) continue;
      if (it.type === "dropoff" && !(activeJob && activeJob.targetId === it.spotId)) continue;
      const dx = worldPlayer.x - it.x, dy = worldPlayer.y - it.y;
      const d = Math.hypot(dx, dy);
      if (d <= it.range && d < bd) { bd = d; best = it; }
    }
    return best;
  }
  function interactLabel(it) {
    if (!it) return "";
    const doorState = it.doorId ? (doorStates.get(it.doorId) || "closed") : null;
    switch (it.type) {
      case "voice": return roomId ? "[E] Voice verlassen" : "[E] Voice beitreten";
      case "zone": return it.toZone === "village" ? "[E] Nach draußen" : "[E] Betreten";
      case "stairs": return it.toFloor > worldPlayer.floor ? "[E] Nach oben" : "[E] Nach unten";
      case "door": return doorState === "closed" ? "[E] Tür öffnen" : "[E] Tür schließen";
      case "sit": return worldPlayer.sitting ? "[E] Aufstehen" : "[E] Hinsetzen";
      case "job": return activeJob ? "[E] Auftrag ansehen" : "[E] Job annehmen";
      case "dropoff": return "[E] Lieferung abgeben";
      case "shop": return "[E] Shop öffnen";
      case "city": return "[E] Rathaus öffnen";
      case "hub": return "[E] Computer benutzen";
      default: return "[E] Interagieren";
    }
  }
  function updateInteractPrompt() {
    const el = $("interactPrompt");
    const it = worldActive ? nearestInteractable() : null;
    currentInteractable = it;
    if (!el) return;
    const label = it ? interactLabel(it) : "";
    if (el.textContent !== label) el.textContent = label;
    el.classList.toggle("hidden", !label);
    const tb = $("interactBtn");
    if (tb) {
      const show = worldActive && isTouchDevice() && !!it;
      tb.classList.toggle("on", show);
      if (show) {
        const tlabel = label.replace(/^\[E\]\s*/, "");
        if (tb.textContent !== tlabel) tb.textContent = tlabel;
      }
    }
  }
  function standUp(silent) {
    if (!worldPlayer.sitting && !worldPlayer.seatId) return;
    worldPlayer.sitting = false;
    worldPlayer.seatId = null;
    worldEmitMove(true);
    if (!silent) { worldNote("Aufgestanden."); playSound("world/stand"); }
  }
  function doInteract() {
    const it = currentInteractable;
    if (!it || !worldActive) return;
    switch (it.type) {
      case "voice":
        if (roomId) { playSound("voice/leave"); leaveVoice(); }
        else joinVoice();
        break;
      case "sit": {
        if (worldPlayer.sitting) { standUp(); break; }
        const seat = WORLD.seats.find((s) => s.id === it.seatId);
        if (!seat) break;
        if (!worldSeatFree(seat)) { worldNote("Besetzt."); break; }
        worldPlayer.sitting = true;
        worldPlayer.seatId = seat.id;
        worldEmitMove(true);
        playSound("world/sit");
        break;
      }
      case "job":
        socket.emit("jobState");
        openGameModal("jobModal");
        break;
      case "dropoff":
        socket.emit("jobComplete");
        break;
      case "shop":
        socket.emit("shopOpen", { shopId: it.shopId });
        break;
      case "city":
        socket.emit("cityInfo");
        openGameModal("cityModal");
        break;
      case "zone": {
        const to = it.toPos;
        if (!to) break;
        worldPlayer.x = to.x;
        worldPlayer.y = to.y;
        worldPlayer.zone = to.zone;
        worldPlayer.floor = to.floor;
        worldPlayer.room = worldRoomAt(to.x, to.y, to.zone, to.floor);
        worldPlayer.sitting = false;
        worldPlayer.seatId = null;
        worldStaticCache.delete(`${to.zone}_${to.floor}`);
        worldCam.x = to.x;
        worldCam.y = to.y;
        worldEmitMove(true);
        worldNote(it.toZone === "village" ? "Dorf betreten." : "Villa betreten.");
        break;
      }
      case "stairs": {
        const to = it.toPos;
        if (!to) break;
        worldPlayer.x = to.x;
        worldPlayer.y = to.y;
        worldPlayer.floor = to.toFloor;
        worldPlayer.room = worldRoomAt(to.x, to.y, worldPlayer.zone, to.toFloor);
        worldPlayer.sitting = false;
        worldPlayer.seatId = null;
        worldStaticCache.delete(`${worldPlayer.zone}_${to.toFloor}`);
        worldEmitMove(true);
        worldNote(to.toFloor > 0 ? "Obergeschoss." : "Erdgeschoss.");
        break;
      }
      case "door": {
        const cur = doorStates.get(it.doorId) || "closed";
        const next = cur === "closed" ? "open" : "closed";
        socket.emit("doorUpdate", { doorId: it.doorId, state: next });
        break;
      }
      case "hub":
        openGameModal("computerModal");
        renderComputer();
        break;
      default: break;
    }
  }
  function openGameModal(id) {
    const m = $(id);
    if (m && !m.classList.contains("active")) { m.classList.add("active"); playSound("ui/open"); }
  }
  function closeGameModals() {
    const any = document.querySelector(".game-modal.active");
    document.querySelectorAll(".game-modal.active").forEach((m) => m.classList.remove("active"));
    if (any) playSound("ui/close");
  }
  /* SOUND-MANAGER-START (Phase A+B+C: UI/Chat/Voice-Feedback; WebRTC unberührt) */
  const SoundManager = (() => {
    const STORE_KEY = "cucuri_sound";
    const CATEGORIES = ["ui", "notification", "voice", "world", "ambient"];
    const DEFAULTS = { enabled: true, master: 0.8, ui: 0.8, notification: 0.7, voice: 0.7, world: 0.7, ambient: 0.3 };
    // name -> { file, category, cooldownMs, volume }
    const SOUNDS = {
      "ui/click":   { file: "audio/ui/click.wav",   category: "ui",           cooldown: 50,  volume: 0.8 },
      "ui/open":    { file: "audio/ui/open.wav",    category: "ui",           cooldown: 100, volume: 0.8 },
      "ui/close":   { file: "audio/ui/close.wav",   category: "ui",           cooldown: 100, volume: 0.8 },
      "ui/success": { file: "audio/ui/success.wav", category: "ui",           cooldown: 300, volume: 0.9 },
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
      "world/footstep":     { file: "audio/world/footstep.wav",     category: "world", cooldown: 100, volume: 0.6 },
      "world/door_open":    { file: "audio/world/door_open.wav",    category: "world", cooldown: 300, volume: 0.8 },
      "world/door_close":   { file: "audio/world/door_close.wav",   category: "world", cooldown: 300, volume: 0.8 },
      "world/sit":          { file: "audio/world/sit.wav",          category: "world", cooldown: 200, volume: 0.8 },
      "world/stand":        { file: "audio/world/stand.wav",        category: "world", cooldown: 200, volume: 0.8 },
      "world/job_start":    { file: "audio/world/job_start.wav",    category: "world", cooldown: 500, volume: 0.9 },
      "world/job_complete": { file: "audio/world/job_complete.wav", category: "world", cooldown: 500, volume: 1.0 },
    };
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
          ["master", "ui", "notification", "voice", "world", "ambient"].forEach((k) => {
            if (typeof s[k] === "number" && Number.isFinite(s[k])) settings[k] = clamp01(s[k]);
          });
        }
      } catch { /* kaputte Settings ignorieren, Defaults behalten */ }
    }
    function saveSettings() {
      try {
        if (typeof localStorage !== "undefined") localStorage.setItem(STORE_KEY, JSON.stringify(settings));
      } catch { /* Storage voll/blockiert → still weitermachen */ }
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
    function play(name) {
      const def = SOUNDS[name];
      if (!def) return false;                    // unbekannt → still ignorieren
      if (!settings.enabled) return false;
      const now = Date.now();
      if (now - (lastPlay.get(name) || 0) < def.cooldown) return false; // Cooldown
      const vol = settings.master * (settings[def.category] ?? 1) * def.volume;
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
      // Preload der Phase-Sounds (World/Ambient erst lazy in Phase D/E).
      Object.entries(SOUNDS).forEach(([name, def]) => { poolFor(name, def.file); });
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
    bindUnlockOnce();
    return {
      play, unlock, getSettings, saveSettings, loadSettings,
      setMasterVolume, setCategoryVolume, setMuted,
      categories: CATEGORIES.slice(), defaults: Object.assign({}, DEFAULTS),
    };
  })();
  function playSound(name) { SoundManager.play(name); }
  /* SOUND-MANAGER-END */
  initSoundSettings();
  // ===== Input: WASD + Pfeile (kein Click-to-Move). Tippen blockiert nie. =====
  const worldKeys = { up: false, down: false, left: false, right: false };
  // Touch-Joystick schreibt hierher (statt Tastatur-Flags); worldApplyInput nutzt beides.
  const worldTouch = { x: 0, y: 0, mag: 0 };
  let joyPointerId = null;
  const JOY_R = 44;
  const isTouchDevice = () => (typeof navigator !== "undefined" && navigator.maxTouchPoints > 0) || (typeof window !== "undefined" && "ontouchstart" in window);
  function joyReset() {
    worldTouch.x = worldTouch.y = worldTouch.mag = 0;
    joyPointerId = null;
    const knob = $("joyKnob");
    if (knob) knob.style.transform = "translate(-50%,-50%)";
  }
  function joyUpdate(e) {
    const zone = $("joyZone");
    if (!zone || typeof e.clientX !== "number") return;
    const r = zone.getBoundingClientRect();
    const v = worldTouchFromDelta(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2), JOY_R);
    worldTouch.x = v.x; worldTouch.y = v.y; worldTouch.mag = v.mag;
    const knob = $("joyKnob");
    if (knob) knob.style.transform = `translate(calc(-50% + ${v.x * v.mag * JOY_R}px), calc(-50% + ${v.y * v.mag * JOY_R}px))`;
  }
  function bindJoystick() {
    if (bindJoystick._done) return; bindJoystick._done = true;
    const zone = $("joyZone");
    if (!zone) return;
    zone.addEventListener("pointerdown", (e) => {
      if (joyPointerId !== null) return;
      joyPointerId = e.pointerId;
      try { zone.setPointerCapture(e.pointerId); } catch {}
      joyUpdate(e);
    });
    zone.addEventListener("pointermove", (e) => { if (e.pointerId !== joyPointerId) return; joyUpdate(e); });
    const end = (e) => { if (e.pointerId !== joyPointerId) return; joyReset(); };
    zone.addEventListener("pointerup", end);
    zone.addEventListener("pointercancel", end);
    $("interactBtn")?.addEventListener("click", () => { doInteract(); });
  }
  // Schritt-Distanz (tatsächlich zurückgelegte Pixel, daher kollisions-sicher)
  let stepAcc = 0, stepLX = 0, stepLY = 0, stepInit = false;
  const STEP_PX = 45; // ~260ms bei 175px/s
  function worldStepSound() {
    if (!worldActive || worldPlayer.sitting) { stepInit = false; return; }
    const dx = worldPlayer.x - stepLX, dy = worldPlayer.y - stepLY;
    if (!stepInit) { stepInit = true; stepLX = worldPlayer.x; stepLY = worldPlayer.y; return; }
    stepAcc += Math.hypot(dx, dy);
    stepLX = worldPlayer.x; stepLY = worldPlayer.y;
    if (stepAcc >= STEP_PX) { stepAcc = 0; playSound("world/footstep"); }
  }
  const WORLD_KEYMAP = { KeyW: "up", ArrowUp: "up", KeyS: "down", ArrowDown: "down", KeyA: "left", ArrowLeft: "left", KeyD: "right", ArrowRight: "right" };
  function worldTypingTarget(t) {
    return Boolean(t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable));
  }
  function worldClearKeys() { worldKeys.up = worldKeys.down = worldKeys.left = worldKeys.right = false; joyReset(); }
  document.addEventListener("keydown", (event) => {
    const k = WORLD_KEYMAP[event.code];
    if (!k || event.ctrlKey || event.metaKey || event.altKey) return;
    if (worldTypingTarget(event.target) || !worldActive || !activeUser()) return;
    worldKeys[k] = true;
    if (event.code.indexOf("Arrow") === 0) event.preventDefault();
  });
  document.addEventListener("keyup", (event) => {
    const k = WORLD_KEYMAP[event.code];
    if (k) worldKeys[k] = false;
  });
  window.addEventListener("blur", worldClearKeys);
  // Achsengetrennt bewegen: blockierte Achse entfällt, Gleiten bleibt möglich.
  function worldTryMove(mx, my) {
    if (mx !== 0 && !worldHitsSolid(worldPlayer.x + mx, worldPlayer.y, PLAYER_R)) worldPlayer.x += mx;
    if (my !== 0 && !worldHitsSolid(worldPlayer.x, worldPlayer.y + my, PLAYER_R)) worldPlayer.y += my;
    worldPlayer.x = Math.max(PLAYER_R, Math.min(WORLD.w - PLAYER_R, worldPlayer.x));
    worldPlayer.y = Math.max(PLAYER_R, Math.min(WORLD.h - PLAYER_R, worldPlayer.y));
    // Zone-Bounds: Spieler bleibt innerhalb der echten Welt (kein Void-Wandern).
    // Teleports setzen die Position direkt und sind nicht betroffen.
    const zb = WORLD.bounds && WORLD.bounds[worldPlayer.zone];
    if (zb) {
      worldPlayer.x = Math.max(zb.x + PLAYER_R, Math.min(zb.x + zb.w - PLAYER_R, worldPlayer.x));
      worldPlayer.y = Math.max(zb.y + PLAYER_R, Math.min(zb.y + zb.h - PLAYER_R, worldPlayer.y));
    }
  }
  /* WORLD-VECTOR-START (rein, testbar: Tastatur + Touch -> ein Vektor) */
  function worldMoveVector(kb, touch) {
    let dx = (kb.right ? 1 : 0) - (kb.left ? 1 : 0);
    let dy = (kb.down ? 1 : 0) - (kb.up ? 1 : 0);
    let mag = 1;
    if (!dx && !dy && (touch.x || touch.y)) { dx = touch.x; dy = touch.y; mag = touch.mag || 1; }
    if (!dx && !dy) return null;
    const len = Math.hypot(dx, dy) || 1;
    return { x: dx / len, y: dy / len, mag };
  }
  function worldTouchFromDelta(dx, dy, radius) {
    const dist = Math.hypot(dx, dy);
    if (!dist || dist < radius * 0.25) return { x: 0, y: 0, mag: 0 }; // Deadzone
    const mag = Math.min(1, dist / radius);
    return { x: dx / dist, y: dy / dist, mag };
  }
  /* WORLD-VECTOR-END */
  function worldApplyInput(dt) {
    if (worldPlayer.sitting) return false; // Sitzen blockiert Bewegung — E zum Aufstehen
    const v = worldMoveVector(worldKeys, worldTouch);
    if (!v) return false;
    worldJoinFresh = false;
    const sp = 175 * dt * v.mag;
    worldTryMove(v.x * sp, v.y * sp);
    return true;
  }
  function worldSeatFree(seat) {
    return !Array.from(worldRemotes.values()).some(
      (m) => m.seat === seat.id || Math.hypot(m.x - seat.x, m.y - seat.y) < 30,
    );
  }
  // Spieler: Avatar-Kreis, Name DARÜBER, Self-Glow, Speaking-Ring. Sitting sichtbar.
  function worldDrawCharacter(ctx, f) {
    const { x } = f;
    let y = f.y;
    const ring = f.banned ? "#ff2d55" : f.color || "#79dce8";
    if (f.sitting) y += 6; // sitzt tiefer, auf Stuhl
    if (f.speaking && !WORLD_REDUCED) {
      const pr = 26 + 3 * Math.sin(performance.now() / 220);
      ctx.save();
      ctx.strokeStyle = "rgba(121,220,232,.8)";
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(x, y, pr, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = "rgba(121,220,232,.3)";
      ctx.lineWidth = 6;
      ctx.beginPath(); ctx.arc(x, y, pr + 5, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }
    if (f.self && !WORLD_REDUCED) {
      ctx.save();
      ctx.strokeStyle = "rgba(121,220,232,.35)";
      ctx.lineWidth = 7;
      ctx.beginPath(); ctx.arc(x, y, 23, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }
    if (f.sitting) {
      ctx.save();
      ctx.fillStyle = "rgba(90,61,42,.9)";
      ctx.fillRect(x - 14, y + 10, 28, 6);
      ctx.fillStyle = "rgba(60,40,28,.9)";
      ctx.fillRect(x - 10, y + 14, 20, 4);
      ctx.restore();
    }
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, f.sitting ? 16 : 19, 0, Math.PI * 2);
    ctx.fillStyle = f.sitting ? "#1a2744" : "#101c36";
    ctx.fill();
    ctx.lineWidth = f.self ? 3.5 : 2.5;
    ctx.strokeStyle = ring;
    ctx.stroke();
    ctx.font = f.sitting ? "19px serif" : "23px serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(f.avatar || "?", x, y + (f.sitting ? 0 : 1));
    ctx.font = "600 12px 'Hanken Grotesk', sans-serif";
    const tw = ctx.measureText(f.name).width;
    const bw = tw + 14;
    const ny = y - (f.sitting ? 36 : 40);
    ctx.fillStyle = "rgba(4,16,31,.85)";
    if (ctx.roundRect) { ctx.beginPath(); ctx.roundRect(x - bw / 2, ny - 9, bw, 18, 9); ctx.fill(); }
    else ctx.fillRect(x - bw / 2, ny - 9, bw, 18);
    ctx.fillStyle = f.banned ? "#ff8d98" : f.color || "#fff";
    ctx.fillText(f.name, x, ny);
    if (f.sitting) {
      ctx.fillStyle = "rgba(255,209,102,.9)";
      ctx.font = "600 9px 'Hanken Grotesk', sans-serif";
      ctx.fillText("SITZT", x, y + 28);
    }
    ctx.restore();
  }
  const WORLD_REDUCED = Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  function wRR(ctx, x, y, w, h, r) {
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
    else ctx.rect(x, y, w, h);
  }
  let worldStatic = null;
  const WORLD_SS = 2; // statische Ebene in doppelter Weltauflösung (1920x1200)
  // HiDPI-scharf: Backing-Store folgt der CSS-Größe des Wraps × Display-Dichte.
  function worldFit() {
    const canvas = $("worldCanvas");
    const wrap = $("worldWrap");
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssW = (wrap && wrap.clientWidth) || canvas.clientWidth || 800;
    const cssH = (wrap && wrap.clientHeight) || canvas.clientHeight || 480;
    const w = Math.max(320, Math.round(cssW * dpr));
    const h = Math.max(200, Math.round(cssH * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  }
  // Kamera: folgt dem Spieler weich, bleibt in der Welt. Zoom nach Viewport.
  const worldCam = { x: 480, y: 300, zoom: 1 };
  function worldViewSize() {
    const canvas = $("worldCanvas");
    return { w: (canvas && canvas.clientWidth) || 800, h: (canvas && canvas.clientHeight) || 480 };
  }
  function worldUpdateCamera(dt) {
    const view = worldViewSize();
    const zoom = Math.max(0.55, Math.min(1.25, Math.min(view.w / 720, view.h / 460)));
    worldCam.zoom = zoom;
    const k = Math.min(1, dt * 5);
    worldCam.x += (worldPlayer.x - worldCam.x) * k;
    worldCam.y += (worldPlayer.y - worldCam.y) * k;
    const vw = view.w / zoom, vh = view.h / zoom;
    worldCam.x = vw >= WORLD.w ? WORLD.w / 2 : Math.max(vw / 2 - 30, Math.min(WORLD.w - vw / 2 + 30, worldCam.x));
    worldCam.y = vh >= WORLD.h ? WORLD.h / 2 : Math.max(vh / 2 - 30, Math.min(WORLD.h - vh / 2 + 30, worldCam.y));
  }
  function worldToScreen(x, y) {
    const view = worldViewSize();
    return {
      x: (x - worldCam.x) * worldCam.zoom + view.w / 2,
      y: (y - worldCam.y) * worldCam.zoom + view.h / 2,
    };
  }
  // Statische Ebene — zone/floor-spezifisch gecached
  const worldStaticCache = new Map();
  function worldBuildStatic() {
    const key = `${worldPlayer.zone}_${worldPlayer.floor}`;
    if (worldStaticCache.has(key)) return worldStaticCache.get(key);
    const off = document.createElement("canvas");
    off.width = WORLD.w * WORLD_SS;
    off.height = WORLD.h * WORLD_SS;
    const ctx = off.getContext("2d");
    const W = WORLD;
    const zone = worldPlayer.zone, floor = worldPlayer.floor;
    ctx.setTransform(WORLD_SS, 0, 0, WORLD_SS, 0, 0);
    // Boden mit Verlauf (für Dorf etwas grüner)
    const floorGrad = ctx.createLinearGradient(0, 0, 0, W.h);
    if (zone === "village") {
      floorGrad.addColorStop(0, "#2a3a2a");
      floorGrad.addColorStop(1, "#1e2e1e");
    } else {
      floorGrad.addColorStop(0, "#41301f");
      floorGrad.addColorStop(1, "#33261a");
    }
    ctx.fillStyle = floorGrad;
    ctx.fillRect(0, 0, W.w, W.h);
    // Raumtönungen nur aktuelle Zone/Floor
    const rooms = W.rooms.filter((r) => r.zone === zone && r.floor === floor);
    const lounge = rooms.find((r) => r.id === "lounge" || r.id === "hallway_up" || r.id === "village_center");
    if (lounge) { ctx.fillStyle = lounge.floorColor || lounge.floor; ctx.fillRect(lounge.x, lounge.y, lounge.w, lounge.h); }
    for (const r of rooms) {
      if (r === lounge) continue;
      ctx.fillStyle = r.floorColor || r.floor;
      ctx.fillRect(r.x, r.y, r.w, r.h);
    }
    // Dorf-Straße: Markierung entlang der echten village_road-Daten
    if (zone === "village") {
      const road = rooms.find((r) => r.id === "village_road");
      if (road) {
        ctx.fillStyle = "rgba(255,255,255,.55)";
        for (let x = road.x + 14; x < road.x + road.w - 20; x += 40) {
          ctx.fillRect(x, road.y + road.h / 2 - 2, 20, 4);
        }
      }
      // Dorf-Häuser Umrisse
      ctx.strokeStyle = "rgba(255,255,255,.15)"; ctx.lineWidth = 2;
      for (const r of rooms) {
        if (["post","shop","rathaus","cafe","park"].includes(r.id)) {
          ctx.strokeRect(r.x, r.y, r.w, r.h);
        }
      }
    }
    // Dielen mit versetzten Fugen — nur Villa (Holzboden), begrenzt aufs Haus
    if (zone === "villa") {
      ctx.strokeStyle = "rgba(0,0,0,.25)";
      ctx.lineWidth = 1;
      let plankRow = 0;
      for (let py = 1200; py < 1892; py += 32, plankRow++) {
        ctx.beginPath(); ctx.moveTo(800, py); ctx.lineTo(1612, py); ctx.stroke();
        const offx = (plankRow % 2) * 220;
        for (let jx = 800 + offx; jx < 1612; jx += 440) {
          ctx.beginPath(); ctx.moveTo(jx, py); ctx.lineTo(jx, Math.min(py + 32, 1892)); ctx.stroke();
        }
      }
      // Teppiche mit Bordüre (Wohnzimmer + Schlafzimmer)
      const rug = (x, y, w, h, c, edge) => {
        ctx.fillStyle = c;
        ctx.beginPath(); ctx.ellipse(x, y, w, h, 0, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = edge; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.ellipse(x, y, w - 9, h - 7, 0, 0, Math.PI * 2); ctx.stroke();
      };
      rug(1260, 1520, 92, 40, "rgba(255,150,120,.12)", "rgba(255,150,120,.25)");
      rug(960, 1320, 90, 42, "rgba(200,90,90,.14)", "rgba(200,90,90,.3)");
    }
    // Wände: nur aktuelle Zone/Floor
    for (const wl of W.walls.filter((w) => w.zone === zone && w.floor === floor)) {
      const wg = ctx.createLinearGradient(0, wl.y, 0, wl.y + wl.h);
      wg.addColorStop(0, "#243c6e");
      wg.addColorStop(1, "#16264a");
      ctx.fillStyle = wg;
      ctx.fillRect(wl.x, wl.y, wl.w, wl.h);
      ctx.fillStyle = "rgba(255,190,120,.35)";
      ctx.fillRect(wl.x, wl.y, wl.w, 3);
      ctx.fillStyle = "rgba(0,0,0,.4)";
      ctx.fillRect(wl.x, wl.y + wl.h - 3, wl.w, 3);
    }
    // Türen: nur aktuelle Zone/Floor
    for (const d of W.doors.filter((d) => d.zone === zone && d.floor === floor)) {
      ctx.fillStyle = "#4a3524";
      ctx.fillRect(d.x - 5, d.y - 6, 7, 32);
      ctx.fillRect(d.x + d.w - 2, d.y - 6, 7, 32);
      ctx.fillStyle = "rgba(255,190,120,.25)";
      ctx.fillRect(d.x - 5, d.y - 6, 7, 3);
      ctx.fillRect(d.x + d.w - 2, d.y - 6, 7, 3);
      ctx.fillStyle = "rgba(120,90,70,.55)";
      wRR(ctx, d.x + 6, d.y + 2, d.w - 12, 16, 4); ctx.fill();
    }
    // Zone-Übergänge: Villa-Ausgang (grün), Dorf-Eingang (blau)
    if (zone === "villa" && floor === 0) {
      ctx.fillStyle = "rgba(100,200,120,.9)";
      ctx.fillRect(115, 552, 60, 12);
      ctx.fillStyle = "#fff"; ctx.font = "700 10px sans-serif"; ctx.textAlign = "center";
      ctx.fillText("AUSGANG → DORF", 145, 548);
    }
    if (zone === "village") {
      ctx.fillStyle = "rgba(120,160,255,.9)";
      ctx.fillRect(455, 490, 50, 12);
      ctx.fillStyle = "#fff"; ctx.textAlign = "center";
      ctx.fillText("← VILLA", 480, 487);
    }
    // Raumbeschriftungen aus WORLD-Daten (keine festen Legacy-Texte)
    ctx.fillStyle = "rgba(255,235,210,.38)";
    ctx.font = "700 13px 'Hanken Grotesk', sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    for (const r of rooms) {
      if (r.id === "village_residential" || r.id === "village_road") continue;
      if (r.w < 100 || r.h < 60) continue;
      ctx.fillText(r.name.toUpperCase().split("").join(" "), r.x + r.w / 2, r.y + r.h / 2);
    }
    // Fenster mit Nachtblick an der Villa-Nordwand (nur Villa EG)
    if (zone === "villa" && floor === 0) {
      const winShape = (wx, wy) => {
        ctx.fillStyle = "#0e2a5c"; ctx.fillRect(wx - 35, wy - 20, 72, 40);
        ctx.fillStyle = "#f4ead2"; ctx.beginPath(); ctx.arc(wx + 15, wy - 6, 7, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = "#fff";
        ctx.beginPath(); ctx.arc(wx - 12, wy + 6, 2, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(wx - 2, wy - 2, 1.5, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(wx + 4, wy + 10, 1.2, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = "rgba(255,255,255,.35)"; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(wx - 20, wy + 18); ctx.lineTo(wx + 5, wy - 14); ctx.stroke();
        ctx.strokeStyle = "#6b4a2c"; ctx.lineWidth = 4; ctx.strokeRect(wx - 35, wy - 20, 72, 40);
        ctx.beginPath(); ctx.moveTo(wx + 1, wy - 20); ctx.lineTo(wx + 1, wy + 20); ctx.stroke();
        ctx.fillStyle = "#6e3030"; ctx.fillRect(wx - 47, wy - 24, 12, 50); ctx.fillRect(wx + 35, wy - 24, 12, 50);
      };
      winShape(1000, 1406); winShape(1200, 1406); winShape(1400, 1406);
      // Bilder an Wänden (Küche + Wohnzimmer, abstrakte Geometrie)
      const picture = (x, y, w, h, c1, c2) => {
        ctx.fillStyle = "#2c2117"; ctx.fillRect(x - 3, y - 3, w + 6, h + 6);
        const g = ctx.createLinearGradient(x, y, x + w, y + h);
        g.addColorStop(0, c1); g.addColorStop(1, c2);
        ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = "rgba(255,255,255,.25)"; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(x + 5, y + h - 6); ctx.lineTo(x + w / 2, y + 6); ctx.lineTo(x + w - 5, y + h - 8); ctx.stroke();
      };
      picture(880, 1450, 60, 26, "#1d4a5a", "#0e2a3a");
      picture(1200, 1450, 60, 26, "#3a1d2a", "#2a0e1a");
      // Wanduhr im Flur (Zifferblatt statisch, Zeiger dynamisch bei 900,1740)
      ctx.fillStyle = "#f4ead2";
      ctx.beginPath(); ctx.arc(900, 1740, 10, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "#4a3524"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(900, 1740, 10, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = "#4a3524";
      for (let hh = 0; hh < 12; hh++) {
        const a = (hh / 12) * Math.PI * 2;
        ctx.beginPath(); ctx.arc(900 + 7 * Math.cos(a), 1740 + 7 * Math.sin(a), 1, 0, Math.PI * 2); ctx.fill();
      }
      // TV im Gaming-Raum (Flimmern dynamisch)
      ctx.fillStyle = "#101418"; wRR(ctx, 1535, 1448, 70, 36, 4); ctx.fill();
      ctx.fillStyle = "#79dce8"; ctx.fillRect(1540, 1454, 60, 24);
      // Ausgangstür zum Dorf (Eingang Süd, Zeichnung an echter Tür 920,1860)
      ctx.fillStyle = "#4a2f18"; ctx.fillRect(895, 1862, 50, 26);
      ctx.fillStyle = "#7a5636"; wRR(ctx, 901, 1860, 38, 26, 4); ctx.fill();
      ctx.fillStyle = "#ffd166"; ctx.beginPath(); ctx.arc(949, 1873, 3, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#ffd98c"; ctx.font = "700 11px 'Hanken Grotesk', sans-serif"; ctx.textAlign = "center";
      ctx.fillText("AUSGANG · DORF", 920, 1856);
    }
    // Marktstand am Marktplatz (nur Dorf)
    if (zone === "village") {
      ctx.fillStyle = "#6b4a2c"; ctx.fillRect(1180, 690, 40, 36);
      ctx.fillStyle = "#a97e4e"; ctx.fillRect(1180, 686, 40, 8);
      for (let sx = 0; sx < 4; sx++) {
        ctx.fillStyle = sx % 2 ? "#c94f4f" : "#f4ead2";
        ctx.beginPath();
        ctx.moveTo(1176 + sx * 11, 668); ctx.lineTo(1187 + sx * 11, 668); ctx.lineTo(1185 + sx * 11, 686); ctx.lineTo(1174 + sx * 11, 686);
        ctx.closePath(); ctx.fill();
      }
      ctx.fillStyle = "#4a3524"; ctx.fillRect(1176, 668, 4, 22); ctx.fillRect(1216, 668, 4, 22);
      ctx.fillStyle = "#7a5636"; ctx.fillRect(1226, 698, 16, 14); ctx.fillRect(1226, 714, 16, 14);
      ctx.fillStyle = "#5a3d1e"; ctx.fillRect(1150, 698, 16, 14);
      // Job-Terminal an der Post (570,570)
      ctx.fillStyle = "#2a2f3a"; wRR(ctx, 556, 538, 28, 36, 4); ctx.fill();
      ctx.fillStyle = "#79dce8"; ctx.fillRect(561, 544, 18, 14);
      ctx.fillStyle = "#04101f"; ctx.font = "700 9px sans-serif"; ctx.textAlign = "center";
      ctx.fillText("JOB", 570, 555);
      // Stadt-Board am Rathaus (1200,430)
      ctx.fillStyle = "#4a3524"; ctx.fillRect(1186, 400, 28, 30);
      ctx.fillStyle = "#f4ead2"; ctx.fillRect(1190, 404, 20, 22);
      ctx.fillStyle = "#c94f4f"; ctx.beginPath(); ctx.arc(1196, 410, 2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#3f6ea5"; ctx.beginPath(); ctx.arc(1203, 417, 2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#ffd166"; ctx.beginPath(); ctx.arc(1198, 421, 2, 0, Math.PI * 2); ctx.fill();
    }
    // Café-Grundstück im Café-Raum (1660,780): Baustelle oder fertiges Gebäude
    if (zone === "village") {
      if (completedBuildings.has("cafe")) {
        ctx.fillStyle = "rgba(0,0,0,.3)"; wRR(ctx, 1698, 800, 114, 32, 6); ctx.fill();
        ctx.fillStyle = "#6b4a2c"; wRR(ctx, 1700, 802, 110, 28, 6); ctx.fill();
        ctx.fillStyle = "#a97e4e"; wRR(ctx, 1700, 802, 110, 8, 4); ctx.fill();
        ctx.fillStyle = "#3f6ea5"; ctx.fillRect(1740, 810, 24, 12);
        ctx.fillStyle = "#e8e0d0"; ctx.fillRect(1770, 810, 8, 6);
        for (const [tx, ty] of [[1720, 868], [1790, 868]]) {
          ctx.fillStyle = "#7a5636"; ctx.beginPath(); ctx.ellipse(tx, ty, 16, 11, 0, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = "#a97e4e"; ctx.beginPath(); ctx.ellipse(tx, ty - 2, 12, 8, 0, 0, Math.PI * 2); ctx.fill();
        }
        const cg = ctx.createRadialGradient(1755, 784, 4, 1755, 784, 40);
        cg.addColorStop(0, "rgba(255,210,140,.5)"); cg.addColorStop(1, "rgba(255,210,140,0)");
        ctx.fillStyle = cg; ctx.beginPath(); ctx.arc(1755, 784, 40, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = "#ffd98c"; ctx.font = "700 12px 'Hanken Grotesk', sans-serif"; ctx.textAlign = "center";
        ctx.fillText("CAFÉ", 1755, 788);
      } else {
        ctx.setLineDash([7, 5]);
        ctx.strokeStyle = "rgba(255,209,102,.8)";
        ctx.lineWidth = 2;
        ctx.strokeRect(1680, 800, 160, 100);
        ctx.setLineDash([]);
        ctx.fillStyle = "#ffd98c"; ctx.font = "700 11px 'Hanken Grotesk', sans-serif"; ctx.textAlign = "center";
        ctx.fillText("CAFÉ-BAUSTELLE", 1760, 852);
      }
    }
    // Vignette
    const vg = ctx.createRadialGradient(480, 300, 200, 480, 300, 640);
    vg.addColorStop(0, "rgba(0,0,0,0)");
    vg.addColorStop(1, "rgba(0,0,0,.38)");
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W.w, W.h);
    return off;
  }
  // Möbel als Daten (y = Sortierkante): konsistente Shapes, keine Emoji-Deko.
  const WORLD_FURNITURE = [
    { y: 64, draw: (c) => {
      c.fillStyle = "#7a5636"; c.fillRect(95, 40, 36, 24); c.fillRect(140, 40, 36, 24);
      c.fillStyle = "rgba(255,255,255,.25)"; c.fillRect(128, 46, 3, 10); c.fillRect(173, 46, 3, 10);
    } },
    { y: 96, draw: (c) => {
      c.fillStyle = "#6b4a2c"; c.fillRect(60, 60, 160, 26);
      c.fillStyle = "#a97e4e"; c.fillRect(60, 54, 180, 10);
      c.strokeStyle = "rgba(0,0,0,.35)"; c.lineWidth = 1;
      for (let dx = 115; dx < 250; dx += 45) { c.beginPath(); c.moveTo(dx, 66); c.lineTo(dx, 86); c.stroke(); }
      c.fillStyle = "#33506e"; c.fillRect(200, 64, 34, 18);
      c.fillStyle = "#9fc2dd"; c.fillRect(214, 58, 4, 12);
    } },
    { y: 155, draw: (c) => {
      c.fillStyle = "#cfd6e4"; wRR(c, 252, 58, 40, 97, 8); c.fill();
      c.strokeStyle = "#8b95a8"; c.lineWidth = 2;
      c.beginPath(); c.moveTo(252, 95); c.lineTo(292, 95); c.stroke();
      c.fillStyle = "#8b95a8"; c.fillRect(262, 66, 4, 20); c.fillRect(262, 104, 4, 26);
      c.strokeStyle = "rgba(255,255,255,.5)"; c.lineWidth = 3;
      c.beginPath(); c.moveTo(260, 148); c.lineTo(282, 64); c.stroke();
    } },
    { y: 212, draw: (c) => {
      c.fillStyle = "#2a2f3a"; wRR(c, 60, 150, 64, 62, 6); c.fill();
      [[82, 164], [106, 164], [82, 190], [106, 190]].forEach(([bx, by]) => {
        c.fillStyle = "#101318"; c.beginPath(); c.arc(bx, by, 9, 0, Math.PI * 2); c.fill();
        c.strokeStyle = "#3a4152"; c.lineWidth = 2; c.beginPath(); c.arc(bx, by, 9, 0, Math.PI * 2); c.stroke();
      });
      c.fillStyle = "#0c0e14"; c.fillRect(68, 196, 48, 10);
      c.fillStyle = "#c96a6a"; c.fillRect(68, 152, 48, 3);
    } },
    { y: 236, draw: (c) => {
      c.fillStyle = "rgba(0,0,0,.3)"; c.beginPath(); c.ellipse(200, 214, 30, 24, 0, 0, Math.PI * 2); c.fill();
      c.fillStyle = "#7a5636"; c.beginPath(); c.ellipse(200, 210, 30, 24, 0, 0, Math.PI * 2); c.fill();
      c.fillStyle = "#a97e4e"; c.beginPath(); c.ellipse(200, 208, 24, 19, 0, 0, Math.PI * 2); c.fill();
      c.fillStyle = "#3f6ea5"; c.beginPath(); c.ellipse(200, 210, 8, 6, 0, 0, Math.PI * 2); c.fill();
    } },
    { y: 244, draw: (c) => {
      [[140, 244], [240, 244]].forEach(([sx, sy]) => {
        c.fillStyle = "#4a3524"; c.beginPath(); c.arc(sx, sy, 12, 0, Math.PI * 2); c.fill();
        c.fillStyle = "#c98f4e"; c.beginPath(); c.arc(sx, sy - 2, 8, 0, Math.PI * 2); c.fill();
      });
    } },
    { y: 76, draw: (c) => {
      c.fillStyle = "#4a3524"; c.fillRect(430, 58, 70, 18);
      c.fillStyle = "#101828"; c.fillRect(436, 32, 58, 26);
      c.strokeStyle = "rgba(121,220,232,.8)"; c.lineWidth = 2; c.strokeRect(436, 32, 58, 26);
    } },
    { y: 160, draw: (c) => {
      c.fillStyle = "#4a3524"; c.fillRect(566, 60, 40, 100);
      const cols = ["#c96a6a", "#6ac98f", "#6a8fc9", "#c9b86a", "#a86ac9", "#6ac9c2"];
      cols.forEach((cc, i) => { c.fillStyle = cc; c.fillRect(571 + (i % 3) * 12, 66 + Math.floor(i / 3) * 30, 9, 26); });
      c.fillStyle = "rgba(0,0,0,.3)";
      c.fillRect(566, 94, 40, 3); c.fillRect(566, 126, 40, 3);
    } },
    { y: 164, draw: (c) => {
      c.fillStyle = "rgba(0,0,0,.3)"; wRR(c, 398, 122, 134, 46, 14); c.fill();
      c.fillStyle = "#46538a"; wRR(c, 400, 120, 130, 44, 14); c.fill();
      ["#5a6aa8", "#6778bd", "#5a6aa8"].forEach((cc, i) => { c.fillStyle = cc; wRR(c, 406 + i * 41, 126, 37, 26, 7); c.fill(); });
      c.fillStyle = "#38447a"; c.fillRect(392, 128, 12, 36); c.fillRect(526, 128, 12, 36);
      c.fillStyle = "#a83a4a"; wRR(c, 500, 124, 22, 30, 6); c.fill();
    } },
    { y: 200, draw: (c) => {
      c.strokeStyle = "#2c2117"; c.lineWidth = 4;
      c.beginPath(); c.moveTo(604, 200); c.lineTo(604, 142); c.stroke();
      const g = c.createRadialGradient(604, 130, 4, 604, 130, 40);
      g.addColorStop(0, "rgba(255,210,140,.5)"); g.addColorStop(1, "rgba(255,210,140,0)");
      c.fillStyle = g; c.beginPath(); c.arc(604, 130, 40, 0, 0, Math.PI * 2); c.fill();
      c.fillStyle = "#3a2c1c"; c.beginPath(); c.arc(604, 130, 13, 0, Math.PI * 2); c.fill();
      c.fillStyle = "#ffd98c"; c.beginPath(); c.arc(604, 130, 8, 0, Math.PI * 2); c.fill();
    } },
    { y: 216, draw: (c) => {
      c.fillStyle = "#6b4a2c"; wRR(c, 425, 188, 80, 28, 6); c.fill();
      c.fillStyle = "#8a6238"; wRR(c, 425, 188, 80, 8, 4); c.fill();
      c.fillStyle = "#3f6ea5"; c.beginPath(); c.arc(465, 198, 6, 0, Math.PI * 2); c.fill();
      c.fillStyle = "#e8e0d0"; c.fillRect(486, 194, 5, 7);
    } },
  ];
  [695, 780, 865].forEach((cx) => {
    WORLD_FURNITURE.push(
      { y: 116, draw: (c) => {
        c.fillStyle = "#3a2c1c"; c.fillRect(cx - 35, 90, 70, 26);
        c.fillStyle = "#54402a"; c.fillRect(cx - 35, 90, 70, 5);
        c.fillStyle = "#20242e"; c.fillRect(cx - 20, 98, 40, 6);
        c.fillStyle = "#79dce8"; c.fillRect(cx - 22, 60, 44, 28);
        c.fillStyle = "#04101f"; c.fillRect(cx - 18, 64, 36, 20);
        c.strokeStyle = "rgba(121,220,232,.6)"; c.lineWidth = 2;
        c.beginPath(); c.moveTo(cx - 35, 117); c.lineTo(cx + 35, 117); c.stroke();
        c.fillStyle = "#20242e"; c.fillRect(cx - 3, 88, 6, 6);
      } },
      { y: 150, draw: (c) => {
        c.fillStyle = "#232a3d"; c.beginPath(); c.arc(cx, 140, 11, 0, Math.PI * 2); c.fill();
        c.fillStyle = "#3b4763"; wRR(c, cx - 11, 118, 22, 12, 4); c.fill();
      } },
    );
  });
  // Zusätzliche Villa-Möbel für neue Räume (Toilette, Büro, Lager, Schlafzimmer, Bad, Balkon)
  WORLD_FURNITURE.push(
    { y: 250, draw: (c) => { // Toilette
      c.fillStyle = "#e8e0d0"; wRR(c, 50, 230, 50, 30, 6); c.fill();
      c.fillStyle = "#fff"; c.beginPath(); c.ellipse(75, 250, 18, 14, 0, 0, Math.PI * 2); c.fill();
      c.fillStyle = "#a0c4d0"; wRR(c, 60, 220, 30, 12, 3); c.fill();
    } },
    { y: 460, draw: (c) => { // Büro-Schreibtisch
      c.fillStyle = "#4a3524"; c.fillRect(230, 410, 120, 40);
      c.fillStyle = "#6b4a2c"; c.fillRect(230, 410, 120, 8);
      c.fillStyle = "#101828"; c.fillRect(270, 420, 40, 20);
      c.strokeStyle = "#79dce8"; c.lineWidth = 1; c.strokeRect(270, 420, 40, 20);
      c.fillStyle = "#3a2c1c"; wRR(c, 240, 430, 20, 20, 4); c.fill();
    } },
    { y: 480, draw: (c) => { // Lager-Kisten
      c.fillStyle = "#6b4a2c"; c.fillRect(390, 410, 70, 50);
      c.strokeStyle = "#3a2c1c"; c.lineWidth = 2;
      c.strokeRect(390, 410, 70, 50); c.beginPath(); c.moveTo(390, 435); c.lineTo(460, 435); c.stroke();
      c.fillStyle = "#a97e4e"; c.fillRect(400, 420, 30, 20); c.fillRect(430, 430, 20, 15);
    } },
    { y: 130, draw: (c) => { // Schlafzimmer Bett
      c.fillStyle = "#4a2c5a"; wRR(c, 60, 80, 100, 60, 8); c.fill();
      c.fillStyle = "#6b4a8a"; wRR(c, 60, 80, 100, 20, 4); c.fill();
      c.fillStyle = "#3a2c1c"; wRR(c, 60, 60, 30, 20, 3); c.fill();
      c.fillStyle = "#ffd98c"; c.beginPath(); c.arc(75, 70, 6, 0, Math.PI * 2); c.fill();
    } },
    { y: 140, draw: (c) => { // Badezimmer Dusche
      c.fillStyle = "#a0c4d0"; wRR(c, 500, 80, 60, 50, 8); c.fill();
      c.strokeStyle = "#fff"; c.lineWidth = 2; c.strokeRect(500, 80, 60, 50);
      c.fillStyle = "#3f6ea5"; c.beginPath(); c.arc(530, 105, 12, 0, Math.PI * 2); c.fill();
    } },
    { y: 80, draw: (c) => { // Balkon Geländer + Tisch
      c.strokeStyle = "#6b4a2c"; c.lineWidth = 3;
      c.beginPath(); c.moveTo(636, 80); c.lineTo(924, 80); c.stroke();
      c.fillStyle = "#6b4a2c"; c.fillRect(700, 50, 40, 30); c.fillRect(800, 50, 30, 30);
      c.fillStyle = "#a97e4e"; c.beginPath(); c.ellipse(720, 65, 12, 8, 0, 0, Math.PI * 2); c.fill();
    } },
  );
  // Dorf-Deko: Bäume, Laternen, Bänke, Zäune (visuell, nicht alle solid)
  WORLD_FURNITURE.push(
    { y: 320, draw: (c) => { // Bäume Dorfstraße
      for (const [x,y] of [[100,280],[200,280],[600,280],[700,280],[800,280]]) {
        c.fillStyle = "#2f5a2f"; c.beginPath(); c.arc(x, y, 18, 0, Math.PI * 2); c.fill();
        c.fillStyle = "#5a3d1e"; c.fillRect(x-4, y+10, 8, 14);
      }
    } },
    { y: 340, draw: (c) => { // Laternen
      for (const x of [150,300,450,600,750,850]) {
        c.fillStyle = "#3a3a3a"; c.fillRect(x-2, 320, 4, 20);
        c.fillStyle = "#ffd98c"; c.beginPath(); c.arc(x, 315, 8, 0, Math.PI * 2); c.fill();
        c.fillStyle = "rgba(255,220,140,.3)"; c.beginPath(); c.arc(x, 315, 18, 0, Math.PI * 2); c.fill();
      }
    } },
    { y: 480, draw: (c) => { // Bänke Park
      for (const [x,y] of [[120,460],[180,460]]) {
        c.fillStyle = "#6b4a2c"; c.fillRect(x-20, y, 40, 8);
        c.fillStyle = "#3a2c1c"; c.fillRect(x-20, y+8, 4, 12); c.fillRect(x+16, y+8, 4, 12);
      }
    } },
  );
  WORLD_FURNITURE.push(
    { y: 464, draw: (c) => {
      c.fillStyle = "#6b4a2c"; c.beginPath(); c.ellipse(142, 452, 26, 13, 0, 0, Math.PI * 2); c.fill();
      c.fillStyle = "#8a6238"; c.beginPath(); c.ellipse(142, 450, 22, 10, 0, 0, Math.PI * 2); c.fill();
      c.fillStyle = "#3f6ea5"; c.fillRect(132, 442, 12, 6);
      c.fillStyle = "#c96a6a"; c.fillRect(146, 444, 10, 5);
    } },
    { y: 502, draw: (c) => {
      c.fillStyle = "#c9713a"; c.beginPath(); c.arc(106, 486, 20, 0, Math.PI * 2); c.fill();
      c.fillStyle = "#e09a5a"; c.beginPath(); c.arc(100, 480, 8, 0, Math.PI * 2); c.fill();
    } },
    { y: 522, draw: (c) => {
      c.fillStyle = "#7a5ac9"; c.beginPath(); c.arc(176, 506, 20, 0, Math.PI * 2); c.fill();
      c.fillStyle = "#9a7de0"; c.beginPath(); c.arc(170, 500, 8, 0, Math.PI * 2); c.fill();
    } },
    { y: 504, draw: (c) => {
      c.fillStyle = "#5a3d1e"; wRR(c, 862, 484, 20, 20, 3); c.fill();
      c.fillStyle = "#2f7a4d"; c.beginPath(); c.arc(872, 476, 12, 0, Math.PI * 2); c.fill();
      c.fillStyle = "#3f9a5d";
      c.beginPath(); c.arc(866, 470, 6, 0, Math.PI * 2); c.fill();
      c.beginPath(); c.arc(878, 472, 5, 0, Math.PI * 2); c.fill();
    } },
    { y: 516, draw: (c) => {
      c.strokeStyle = "#4a3524"; c.lineWidth = 4;
      c.beginPath(); c.moveTo(715, 516); c.lineTo(715, 462); c.stroke();
      c.fillStyle = "#c96a6a"; wRR(c, 706, 470, 18, 26, 5); c.fill();
      c.fillStyle = "#6a8fc9"; c.beginPath(); c.arc(724, 466, 7, 0, Math.PI * 2); c.fill();
    } },
    { y: 544, draw: (c) => {
      c.fillStyle = "#5a3d1e"; wRR(c, 82, 524, 20, 20, 3); c.fill();
      c.fillStyle = "#2f7a4d"; c.beginPath(); c.arc(92, 516, 12, 0, Math.PI * 2); c.fill();
      c.fillStyle = "#3f9a5d"; c.beginPath(); c.arc(86, 510, 6, 0, Math.PI * 2); c.fill();
    } },
    // Dorf-Erweiterung: zusätzliche Bäume (15+), Laternen (10+), Bänke (8+), Zäune, Briefkästen, Mülleimer
    { y: 280, draw: (c) => {
      for (const [x,y] of [[320,280],[400,270],[500,285],[600,275],[750,285],[850,275],[120,320],[200,320],[300,320],[450,280],[650,280],[750,320],[850,320],[100,380],[200,380]]) {
        c.fillStyle = "#2f5a2f"; c.beginPath(); c.arc(x, y, 14, 0, Math.PI * 2); c.fill();
        c.fillStyle = "#1e3a1e"; c.beginPath(); c.arc(x+4, y+4, 6, 0, Math.PI * 2); c.fill();
        c.fillStyle = "#5a3d1e"; c.fillRect(x-3, y+10, 6, 12);
      }
    } },
    { y: 330, draw: (c) => {
      for (const x of [80,180,280,380,480,580,680,780,880,120]) {
        c.fillStyle = "#3a3a3a"; c.fillRect(x-2, 315, 4, 18);
        c.fillStyle = "#ffd98c"; c.beginPath(); c.arc(x, 310, 7, 0, Math.PI * 2); c.fill();
        c.fillStyle = "rgba(255,220,140,.25)"; c.beginPath(); c.arc(x, 310, 16, 0, Math.PI * 2); c.fill();
      }
    } },
    { y: 470, draw: (c) => {
      for (const [x,y] of [[120,470],[200,470],[400,470],[500,470],[600,470],[700,470],[800,470],[850,470]]) {
        c.fillStyle = "#6b4a2c"; c.fillRect(x-18, y, 36, 7);
        c.fillStyle = "#3a2c1c"; c.fillRect(x-18, y+7, 3, 10); c.fillRect(x+15, y+7, 3, 10);
      }
      // Zäune Dorf
      c.strokeStyle = "#8a6b4a"; c.lineWidth = 2;
      for (const [x,y,w] of [[80,400,60],[160,400,60],[700,400,60],[780,400,60]]) {
        c.strokeRect(x, y, w, 20);
        for (let ix=x+15; ix<x+w; ix+=15) { c.beginPath(); c.moveTo(ix, y); c.lineTo(ix, y+20); c.stroke(); }
      }
      // Briefkästen + Mülleimer
      for (const [x,y] of [[150,180],[810,180],[480,150]]) {
        c.fillStyle = "#c96a6a"; wRR(c, x-6, y-8, 12, 16, 2); c.fill();
        c.fillStyle = "#fff"; c.fillRect(x-2, y-2, 4, 6);
      }
      for (const [x,y] of [[100,320],[800,320],[480,400]]) {
        c.fillStyle = "#3a3a3a"; wRR(c, x-6, y-6, 12, 16, 3); c.fill();
        c.fillStyle = "#5a5a5a"; c.fillRect(x-4, y-4, 8, 4);
      }
    } },
    // Dorf-Häuser (3-5) mit Gärten
    { y: 180, draw: (c) => {
      for (const [hx,hy] of [[100,150],[700,150],[400,80]]) {
        c.fillStyle = "#8a6b4a"; c.fillRect(hx-30, hy-20, 60, 40);
        c.fillStyle = "#6b4a2c"; c.beginPath(); c.moveTo(hx-35, hy-20); c.lineTo(hx, hy-35); c.lineTo(hx+35, hy-20); c.closePath(); c.fill();
        c.fillStyle = "#4a3524"; c.fillRect(hx-10, hy+5, 20, 15);
        c.fillStyle = "#a0c4d0"; c.fillRect(hx-20, hy-10, 12, 12); c.fillRect(hx+8, hy-10, 12, 12);
      }
    } },
  );
  const worldSpeaking = new Map();
  function worldDraw() {
    const ctx = worldCtx;
    const canvas = $("worldCanvas");
    if (!ctx || !canvas) return;
    const view = worldViewSize();
    const key = `${worldPlayer.zone}_${worldPlayer.floor}`;
    let staticCanvas = worldStaticCache.get(key);
    if (!staticCanvas) {
      staticCanvas = worldBuildStatic();
      worldStaticCache.set(key, staticCanvas);
    }
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const bw = canvas.width, bh = canvas.height;
    const zoom = worldCam.zoom;
    const vw = view.w / zoom, vh = view.h / zoom;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "#060b16";
    ctx.fillRect(0, 0, bw, bh);
    const SS = WORLD_SS;
    ctx.drawImage(staticCanvas, (worldCam.x - vw / 2) * SS, (worldCam.y - vh / 2) * SS, vw * SS, vh * SS, 0, 0, bw, bh);
    const s = dpr * zoom;
    ctx.setTransform(s, 0, 0, s, dpr * (view.w / 2 - worldCam.x * zoom), dpr * (view.h / 2 - worldCam.y * zoom));
    // Dynamik: Uhrzeiger (Flur) + TV-Flimmern (Gaming) — an echten Positionen
    const clockNow = new Date();
    const hourA = (((clockNow.getHours() % 12) + clockNow.getMinutes() / 60) / 12) * Math.PI * 2;
    const minA = (clockNow.getMinutes() / 60) * Math.PI * 2;
    ctx.strokeStyle = "#4a3524"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(900, 1740);
    ctx.lineTo(900 + 4 * Math.cos(hourA - Math.PI / 2), 1740 + 4 * Math.sin(hourA - Math.PI / 2)); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(900, 1740);
    ctx.lineTo(900 + 6 * Math.cos(minA - Math.PI / 2), 1740 + 6 * Math.sin(minA - Math.PI / 2)); ctx.stroke();
    if (!WORLD_REDUCED) {
      ctx.fillStyle = "rgba(160,220,255,.5)";
      for (let st = 0; st < 8; st++) ctx.fillRect(1540 + Math.random() * 50, 1454 + Math.random() * 20, 2, 2);
    }
    // Y-Sort: Möbel + Spieler nach Unterkante
    const items = [];
    for (const fn of WORLD_FURNITURE) items.push({ y: fn.y, draw: () => fn.draw(ctx) });
    drawJobMarker(ctx);
    if (currentInteractable) {
      const it = currentInteractable;
      const bob = WORLD_REDUCED ? 0 : 3 * Math.sin(performance.now() / 300);
      items.push({
        y: it.y - 30,
        draw: () => {
          ctx.save();
          ctx.translate(it.x, it.y - 30 + bob);
          ctx.rotate(Math.PI / 4);
          ctx.fillStyle = "rgba(121,220,232,.95)";
          ctx.fillRect(-5, -5, 10, 10);
          ctx.restore();
        },
      });
    }
    const me = worldMyProfile();
    const selfName = activeUser() || "Du";
    if (worldPresent) {
      items.push({ y: worldPlayer.y, draw: () => worldDrawCharacter(ctx, { x: worldPlayer.x, y: worldPlayer.y, avatar: me.avatar, name: selfName, color: me.color, banned: worldSelfBanned, self: true, sitting: worldPlayer.sitting, speaking: worldSpeaking.get("local") === true }) });
    }
    worldRemotes.forEach((m, id) => items.push({ y: m.y, draw: () => worldDrawCharacter(ctx, { x: m.x, y: m.y, avatar: m.avatar, name: m.username, color: m.color, banned: Boolean(m.banned || m.tempBanned), speaking: worldSpeaking.get(id) === true, sitting: Boolean(m.seat) }) }));
    // NPCs — nur gleiche Zone/Floor, Dorf-NPCs nur wenn Café fertig falls nötig
    for (const npc of NPCS) {
      if (npc.zone !== worldPlayer.zone || npc.floor !== worldPlayer.floor) continue;
      if (npc.id === "npc_cafe" && !completedBuildings.has("cafe")) continue;
      items.push({ y: npc.y, draw: () => worldDrawCharacter(ctx, { x: npc.x, y: npc.y, avatar: "🤖", name: npc.name, color: "#b8a9ff", speaking: false, sitting: npc.state === "sitting" }) });
    }
    items.sort((a, b) => a.y - b.y);
    for (const it of items) it.draw();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }
  function worldLoop(ts) {
    if (!worldActive) return;
    const dt = Math.min(0.05, (ts - (worldLoop._t || ts)) / 1000 || 0);
    worldLoop._t = ts;
    const moving = worldApplyInput(dt);
    if (moving) {
      const room = worldRoomAt(worldPlayer.x, worldPlayer.y);
      if (room !== worldPlayer.room) {
        worldPlayer.room = room;
        worldVoiceUpdate();
      }
      worldEmitMove(false);
      worldStepSound();
    } else {
      stepInit = false; stepAcc = 0;
    }
    updateInteractPrompt();
    updateNPCs(dt);
    worldRemotes.forEach((m) => {
      if (m.tx === undefined) { m.tx = m.x; m.ty = m.y; }
      m.x += (m.tx - m.x) * 0.15;
      m.y += (m.ty - m.y) * 0.15;
    });
    worldLoop._f = (worldLoop._f || 0) + 1;
    if (worldLoop._f % 120 === 0) worldVoiceUpdate();
    worldUpdateCamera(dt);
    worldDraw();
    worldUpdateStatus();
    worldBubblesFrame();
    worldRAF = requestAnimationFrame(worldLoop);
  }
  function worldStart() {
    if (!isWorldAllowed()) {
      $("comingSoon")?.classList.remove("hidden");
      $("worldView")?.classList.add("hidden");
      return;
    }
    if (worldActive) return;
    if (!activeUser()) { setView("chat"); return; }
    worldActive = true;
    const canvas = $("worldCanvas");
    if (canvas) {
      worldFit();
      if (!worldResizeBound) {
        worldResizeBound = true;
        window.addEventListener("resize", () => { if (worldActive) { worldFit(); worldStatic = null; } });
      }
    }
    if (canvas && !worldCtx) {
      worldCtx = canvas.getContext("2d");
    }
    if (!worldStarted) {
      worldPlayer.x = WORLD.spawn.x;
      worldPlayer.y = WORLD.spawn.y;
      worldPlayer.room = worldRoomAt(worldPlayer.x, worldPlayer.y);
      worldStarted = true;
    }
    worldClearKeys();
    worldCam.x = worldPlayer.x;
    worldCam.y = worldPlayer.y;
    worldJoinFresh = true;
    if (roomId) {
      socket.emit("worldJoin");
    } else {
      worldNote("Tritt dem Voice bei (V), um in der Welt zu erscheinen.");
    }
    socket.emit("cityInfo");
    socket.emit("jobState");
    socket.emit("getEconomy");
    worldEmitMove(true);
    worldLoop._t = 0;
    bindJoystick();
    joyReset();
    if (isTouchDevice()) $("joyZone")?.classList.add("on");
    worldRAF = requestAnimationFrame(worldLoop);
  }
  function worldStop() {
    if (!worldActive) return;
    worldActive = false;
    cancelAnimationFrame(worldRAF);
    worldClearKeys();
    $("joyZone")?.classList.remove("on");
    $("interactBtn")?.classList.remove("on");
    worldClearBubbles();
    socket.emit("worldLeave");
    worldPeerCloseAll();
  }
  function worldRoomLabel(r) { return ROOM_NAMES[r] || r; }
  function worldUpdateStatus() {
    const el = $("worldStatus");
    if (!el) return;
    if (worldFlashMsg && Date.now() < worldFlashUntil) { el.textContent = worldFlashMsg; return; }
    const myRoom = worldPlayer.room;
    const here = Array.from(worldRemotes.values()).filter((m) => m.room === myRoom).map((m) => m.username);
    let s = `${worldRoomLabel(myRoom)} • ${here.length + (worldPresent ? 1 : 0)} hier`;
    if (!roomId) s += " • ⚪ Nicht im Voice – V drücken, um zu erscheinen";
    else if (!worldPresent) s += " • 🟡 Verbinde …";
    else s += " • 🟢 Im Voice • In der Welt";
    if (roomId) s += " • 🎙 du hörst Lobby-Voice (Welt stumm)";
    else if (!stream) s += " • 🎙 kein Mikro";
    else if (here.length) s += ` • 🎙 Welt: du hörst ${here.join(", ")}`;
    else s += " • 🎙 Welt: niemand hier";
    el.textContent = s;
  }
  // Welt-Präsenz leitet sich aus der Server-Liste ab (server-autoritativ).
  let worldPresent = false;
  let worldJoinFresh = false;
  socket.on("worldPresence", ({ users }) => {
    const seen = new Set();
    let sawSelf = false;
    (users || []).forEach((u) => {
      if (!u || !u.socketId) return;
      if (u.socketId === socket.id) {
        worldSelfBanned = Boolean(u.banned || u.tempBanned);
        worldPresent = true;
        sawSelf = true;
        return;
      }
      seen.add(u.socketId);
      const old = worldRemotes.get(u.socketId);
      if (old) Object.assign(old, { tx: u.x, ty: u.y, room: u.room, seat: u.seat, avatar: u.avatar, color: u.color, banned: u.banned, tempBanned: u.tempBanned, username: u.username });
      else worldRemotes.set(u.socketId, { username: u.username, x: u.x, y: u.y, tx: u.x, ty: u.y, room: u.room, seat: u.seat, avatar: u.avatar, color: u.color, banned: u.banned, tempBanned: u.tempBanned });
    });
    Array.from(worldRemotes.keys()).forEach((id) => { if (!seen.has(id)) { worldRemotes.delete(id); worldPeerClose(id); } });
    if (!sawSelf) worldPresent = false;
    worldVoiceUpdate();
  });

  socket.on("doorStates", (states) => {
    // Sound nur bei echter Zustandsänderung (kein Spam bei Full-State-Broadcasts)
    for (const [id, st] of Object.entries(states || {})) {
      const prev = doorStates.get(id);
      if (prev !== undefined && prev !== st) playSound(st === "open" ? "world/door_open" : "world/door_close");
      doorStates.set(id, st);
    }
    worldStaticCache.clear();
  });
  socket.on("npcUpdate", (npcs) => {
    for (const srv of npcs || []) {
      const local = NPCS.find((n) => n.id === srv.id);
      if (local) {
        // Server authoritative — interpolate via tx/ty
        local.tx = srv.x; local.ty = srv.y;
        local.target = srv.target; local.state = srv.state;
        local.zone = srv.zone; local.floor = srv.floor;
      }
    }
  });
  socket.on("worldJoined", ({ x, y, zone, floor, room }) => {
    if (!worldJoinFresh) return;
    worldJoinFresh = false;
    if (Number.isFinite(x) && Number.isFinite(y)) {
      worldPlayer.x = Math.max(20, Math.min(WORLD.w - 20, x));
      worldPlayer.y = Math.max(20, Math.min(WORLD.h - 20, y));
      if (zone && WORLD_ZONES.includes(zone)) worldPlayer.zone = zone;
      if (Number.isFinite(floor)) worldPlayer.floor = floor;
      worldPlayer.room = room || worldRoomAt(worldPlayer.x, worldPlayer.y, worldPlayer.zone, worldPlayer.floor);
      worldCam.x = worldPlayer.x;
      worldCam.y = worldPlayer.y;
      worldEmitMove(true);
    }
  });
  socket.on("worldError", (message) => {
    if (message) worldNote(String(message));
  });

  // ===== Chat-Bubbles: HTML-Overlay, an Weltpositionen gekoppelt =====
  // Max 3 pro Spieler (älteste verschwindet zuerst), Lebensdauer 3-6s nach Länge.
  const worldBubbles = new Map(); // username -> { col, items: [{ el, timer }] }
  const BUBBLE_MAX = 3;
  function bubbleLifetime(text) { return Math.min(6000, 3200 + text.length * 30); }
  function bubbleAnchor(username) {
    if (username && username === activeUser()) {
      if (!worldPresent) return null;
      return { x: worldPlayer.x, y: worldPlayer.y };
    }
    for (const m of worldRemotes.values()) {
      if (m.username === username) return { x: m.x, y: m.y };
    }
    return null;
  }
  function spawnWorldBubble(username, text) {
    if (!worldActive || !username) return;
    text = String(text ?? "").slice(0, 200);
    if (!text.trim()) return;
    if (!bubbleAnchor(username)) return; // Absender nicht in der Welt
    const layer = $("worldBubbles");
    if (!layer) return;
    let rec = worldBubbles.get(username);
    if (!rec) {
      const col = document.createElement("div");
      col.className = "wb-col";
      layer.appendChild(col);
      rec = { col, items: [] };
      worldBubbles.set(username, rec);
    }
    while (rec.items.length >= BUBBLE_MAX) removeWorldBubble(username, rec.items[0], true);
    const el = document.createElement("div");
    el.className = "wbubble";
    el.textContent = text; // textContent = XSS-sicher, kein HTML
    el.dataset.exp = String(Date.now() + bubbleLifetime(text));
    rec.col.appendChild(el);
    const item = { el, timer: 0 };
    item.timer = setTimeout(() => removeWorldBubble(username, item, false), bubbleLifetime(text));
    rec.items.push(item);
  }
  function removeWorldBubble(username, item, fast) {
    const rec = worldBubbles.get(username);
    if (!rec) return;
    const i = rec.items.indexOf(item);
    if (i === -1) return;
    rec.items.splice(i, 1);
    clearTimeout(item.timer);
    const el = item.el;
    const done = () => {
      el.remove();
      if (rec.items.length === 0 && rec.col.parentNode) {
        rec.col.remove();
        worldBubbles.delete(username);
      }
    };
    if (fast || WORLD_REDUCED) { done(); return; }
    el.classList.add("out");
    setTimeout(done, 320);
  }
  function worldClearBubbles() {
    worldBubbles.forEach((rec, username) => {
      rec.items.slice().forEach((item) => removeWorldBubble(username, item, true));
    });
    worldBubbles.clear();
  }
  function worldClearBubbles() {
    worldBubbles.forEach((rec, username) => {
      rec.items.slice().forEach((item) => removeWorldBubble(username, item, true));
    });
    worldBubbles.clear();
  }
  // ===== Economy / Jobs / City (Client-State + UI, Server autoritativ) =====
  let myBalance = null;
  let myInventory = [];
  let activeJob = null;
  let cityCache = null;
  const completedBuildings = new Set();
  function updateCoinPill(flash) {
    const el = $("coinPill");
    if (!el) return;
    el.textContent = `🪙 ${myBalance ?? "–"}`;
    el.classList.remove("hidden");
    if (flash) {
      el.classList.remove("coin-flash");
      void el.offsetWidth;
      el.textContent = `${flash} ${el.textContent}`;
      el.classList.add("coin-flash");
    }
  }
  socket.on("economyData", (data) => {
    if (!data) return;
    const old = myBalance;
    myBalance = data.balance ?? 0;
    myInventory = Array.isArray(data.inventory) ? data.inventory : [];
    updateCoinPill(typeof old === "number" && myBalance > old ? `+${myBalance - old}` : typeof old === "number" && myBalance < old ? `-${old - myBalance}` : null);
    renderWallet();
  });
  socket.on("shopData", (data) => {
    if (!data) return;
    renderShop(data);
    openGameModal("shopModal");
  });
  socket.on("shopResult", (res) => {
    const el = $("shopMsg");
    if (el && res) {
      el.textContent = res.message || "";
      el.style.color = res.ok ? "" : "#ff8d98";
    }
  });
  socket.on("jobUpdate", (data) => {
    activeJob = (data && data.job) || null;
    if (data && data.completed) { worldNote(`Auftrag erledigt! +${data.completed.reward} 🪙`); playSound("world/job_complete"); }
    renderJobPanel();
    if ($("jobModal")?.classList.contains("active")) renderJobModal();
  });
  socket.on("jobResult", (res) => {
    const el = $("jobMsg");
    if (el && res) {
      el.textContent = res.message || "";
      el.style.color = res.ok ? "" : "#ff8d98";
      playSound(res.ok ? "world/job_start" : "ui/error");
    }
  });
  socket.on("cityData", (data) => {
    if (!data) return;
    cityCache = data;
    applyCityBuildings(data.buildings || []);
    renderCity();
    if ($("cityModal")?.classList.contains("active")) renderCity();
  });
  socket.on("cityResult", (res) => {
    const el = $("cityMsg");
    if (el && res) {
      el.textContent = res.message || "";
      el.style.color = res.ok ? "" : "#ff8d98";
    }
  });
  socket.on("buildingUpdate", (data) => {
    if (data && data.building) {
      applyCityBuildings([data.building.id]);
      worldNote(`${data.building.id === "cafe" ? "Café" : data.building.id} wurde gebaut! 🎉`);
    }
  });
  // Gebäude aus City-State übernehmen: Kollision + Interactable + Neuzeichnen.
  function applyCityBuildings(ids) {
    let changed = false;
    for (const id of ids || []) {
      if (id === "cafe" && !completedBuildings.has("cafe")) {
        completedBuildings.add("cafe");
        if (!worldDynamicSolids.some((s) => s.id === "cafe_counter")) {
          worldDynamicSolids.push({ id: "cafe_counter", x: 1700, y: 820, w: 110, h: 28, zone: "village", floor: 0 });
          changed = true;
        }
        if (!dynamicInteractables.some((it) => it.id === "cafe_counter")) {
          dynamicInteractables.push({ id: "cafe_counter", type: "shop", shopId: "cafe", x: 1760, y: 870, range: 55, room: "cafe", zone: "village", floor: 0 });
          changed = true;
        }
      }
    }
    if (changed) {
      // Dorf-Cache invalidieren
      worldStaticCache.delete("village_0");
    }
  }
  function renderWallet() {
    const bal = $("walletBalance");
    if (bal) bal.textContent = `Kontostand: ${myBalance ?? 0} 🪙`;
    const list = $("walletItems");
    if (!list) return;
    list.innerHTML = "";
    if (!myInventory.length) {
      const p = document.createElement("p");
      p.className = "wallet-empty";
      p.textContent = "Noch keine Items. Schau im Mini-Markt vorbei!";
      list.appendChild(p);
      return;
    }
    myInventory.forEach((it) => {
      const row = document.createElement("div");
      row.className = "wallet-row";
      const n = document.createElement("span");
      n.textContent = it.name || it.id;
      const q = document.createElement("span");
      q.textContent = `× ${it.qty || 0}`;
      row.appendChild(n);
      row.appendChild(q);
      list.appendChild(row);
    });
  }
  function renderShop(data) {
    const title = $("shopTitle");
    if (title) title.textContent = data.name || "Shop";
    const msg = $("shopMsg");
    if (msg) { msg.textContent = ""; }
    const list = $("shopItems");
    if (!list) return;
    list.innerHTML = "";
    (data.items || []).forEach((item) => {
      const row = document.createElement("div");
      row.className = "shop-row";
      const n = document.createElement("span");
      n.textContent = `${item.name} – ${item.price} 🪙`;
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = "Kaufen";
      b.addEventListener("click", () => socket.emit("shopBuy", { shopId: data.shopId, itemId: item.id }));
      row.appendChild(n);
      row.appendChild(b);
      list.appendChild(row);
    });
  }
  function renderJobModal() {
    const body = $("jobBody");
    if (!body) return;
    body.innerHTML = "";
    const h = document.createElement("h3");
    h.textContent = "Lieferdienst";
    body.appendChild(h);
    const p = document.createElement("p");
    p.textContent = activeJob
      ? `Aktiver Auftrag: ${activeJob.targetLabel} (${activeJob.targetRoom}) – Belohnung ${activeJob.reward} 🪙`
      : "Bringe Pakete zu den markierten Orten. Belohnung: 40 🪙 pro Lieferung.";
    body.appendChild(p);
    if (!activeJob) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = "Auftrag starten";
      b.addEventListener("click", () => socket.emit("jobStart", { jobId: "delivery" }));
      body.appendChild(b);
    }
    const m = document.createElement("p");
    m.id = "jobMsg";
    m.className = "profile-msg";
    body.appendChild(m);
  }
  function renderJobPanel() {
    const panel = $("jobPanel");
    if (!panel) return;
    if (!activeJob) { panel.classList.add("hidden"); return; }
    panel.classList.remove("hidden");
    panel.innerHTML = "";
    const t = document.createElement("strong");
    t.textContent = "📦 Lieferung";
    const d = document.createElement("span");
    d.textContent = `Ziel: ${activeJob.targetLabel} (+${activeJob.reward} 🪙)`;
    panel.appendChild(t);
    panel.appendChild(d);
  }
  function renderCity() {
    const data = cityCache;
    if (!data) return;
    const head = $("cityHead");
    if (head) head.textContent = `Stadt • Level ${data.level}`;
    const goal = $("cityGoal");
    if (goal) goal.textContent = `Nächstes Ziel: ${data.goal}`;
    const list = $("cityProjects");
    if (list) {
      list.innerHTML = "";
      (data.projects || []).forEach((p) => {
        const box = document.createElement("div");
        box.className = "city-project";
        const h = document.createElement("h3");
        h.textContent = `${p.name}${p.status === "completed" ? " ✓" : ""}`;
        const d = document.createElement("p");
        d.textContent = p.desc || "";
        const bar = document.createElement("div");
        bar.className = "city-bar";
        const fill = document.createElement("div");
        fill.className = "city-fill";
        fill.style.width = `${Math.min(100, Math.round((100 * (p.total || 0)) / Math.max(1, p.cost)))}%`;
        bar.appendChild(fill);
        const prog = document.createElement("p");
        prog.textContent = `${p.total || 0} / ${p.cost} 🪙 (von dir: ${p.mine || 0})`;
        box.appendChild(h);
        box.appendChild(d);
        box.appendChild(bar);
        box.appendChild(prog);
        if (p.status !== "completed") {
          const row = document.createElement("div");
          row.className = "city-actions";
          [10, 25, 50].forEach((amt) => {
            const b = document.createElement("button");
            b.type = "button";
            b.textContent = `+${amt} 🪙`;
            b.addEventListener("click", () => socket.emit("cityContribute", { projectId: p.id, amount: amt }));
            row.appendChild(b);
          });
          box.appendChild(row);
        }
        list.appendChild(box);
      });
    }
    const m = $("cityMsg");
    if (m) m.textContent = "";
  }
  function renderComputer() {
    const body = $("computerBody");
    if (!body) return;
    body.innerHTML = "";
    const p = document.createElement("p");
    p.textContent = `Kontostand: ${myBalance ?? 0} 🪙 • Items: ${myInventory.reduce((s, it) => s + (it.qty || 0), 0)}`;
    body.appendChild(p);
    const mkBtn = (label, fn) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      b.addEventListener("click", fn);
      body.appendChild(b);
    };
    mkBtn("Inventar ansehen", () => { renderWallet(); openGameModal("walletModal"); });
    mkBtn("Job annehmen", () => { socket.emit("jobState"); openGameModal("jobModal"); renderJobModal(); });
    mkBtn("Stadt-Projekt", () => { socket.emit("cityInfo"); openGameModal("cityModal"); });
  }
  // Job-Zielmarker (pulsierend) + Interactable-Markierung im Canvas.
  function drawJobMarker(ctx) {
    if (!activeJob || typeof activeJob.targetX !== "number") return;
    const pulse = WORLD_REDUCED ? 0 : 4 * Math.sin(performance.now() / 350);
    ctx.save();
    ctx.strokeStyle = "rgba(255,209,102,.9)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(activeJob.targetX, activeJob.targetY, 22 + pulse, 12 + pulse * 0.5, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#ffd166";
    ctx.font = "700 13px 'Hanken Grotesk', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("📦", activeJob.targetX, activeJob.targetY - 16);
    ctx.restore();
  }
  function worldBubblesFrame() {
    const view = worldViewSize();
    worldBubbles.forEach((rec, username) => {
      const a = bubbleAnchor(username);
      if (!a) { rec.col.style.display = "none"; return; }
      const s = worldToScreen(a.x, a.y - 52);
      if (s.x < -160 || s.y < -60 || s.x > view.w + 160 || s.y > view.h + 60) {
        rec.col.style.display = "none";
        return;
      }
      rec.col.style.display = "";
      rec.col.style.transform = `translate(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px) translate(-50%,-100%)`;
    });
  }

  // ===== Welt: Proximity-Voice (gleicher Raum = verbunden) =====
  const worldPeers = new Map();
  function worldPeerClose(id) {
    worldPeers.get(id)?.close();
    worldPeers.delete(id);
    document.querySelector(`audio[data-world-peer="${id}"]`)?.remove();
  }
  function worldPeerCloseAll() { Array.from(worldPeers.keys()).forEach(worldPeerClose); }
  function worldCanTalk() { return Boolean(stream) && !roomId && worldActive; }
  function worldMakePeer(id) {
    const peer = new RTCPeerConnection(rtcConfig);
    stream.getTracks().forEach((t) => peer.addTrack(t, stream));
    peer.onicecandidate = ({ candidate }) => candidate && socket.emit("worldIce", { targetId: id, candidate });
    peer.onconnectionstatechange = () => { if (peer.connectionState === "failed") worldPeerClose(id); };
    peer.ontrack = ({ streams }) => {
      let audio = document.querySelector(`audio[data-world-peer="${id}"]`);
      if (!audio) { audio = document.createElement("audio"); audio.autoplay = true; audio.playsInline = true; audio.dataset.worldPeer = id; document.body.appendChild(audio); }
      audio.srcObject = streams[0];
    };
    worldPeers.set(id, peer);
    return peer;
  }
  function worldVoiceUpdate() {
    if (!worldActive) return;
    const myRoom = worldPlayer.room;
    const ok = worldCanTalk();
    worldPeers.forEach((peer, id) => {
      const m = worldRemotes.get(id);
      if (!ok || !m || m.room !== myRoom) {
        console.debug(`[welt-voice] trenne ${m?.username || id} (ich: ${myRoom}, peer: ${m?.room || "weg"})`);
        worldPeerClose(id);
      }
    });
    if (!ok) return;
    worldRemotes.forEach((m, id) => {
      if (m.room === myRoom && !worldPeers.has(id)) {
        console.debug(`[welt-voice] verbinde mit ${m.username} in ${myRoom}`);
        try {
          const peer = worldMakePeer(id);
          peer.createOffer()
            .then((offer) => peer.setLocalDescription(offer))
            .then(() => socket.emit("worldOffer", { targetId: id, offer: peer.localDescription }))
            .catch(() => worldPeerClose(id));
        } catch { worldPeerClose(id); }
      }
    });
  }
  socket.on("worldOffer", async ({ fromId, offer }) => {
    if (!worldCanTalk()) return;
    const m = worldRemotes.get(fromId);
    if (!m || m.room !== worldPlayer.room) return;
    try {
      const peer = worldPeers.get(fromId) || worldMakePeer(fromId);
      await peer.setRemoteDescription(offer);
      const answer = await peer.createAnswer();
      await peer.setLocalDescription(answer);
      socket.emit("worldAnswer", { targetId: fromId, answer });
    } catch { worldPeerClose(fromId); }
  });
  socket.on("worldAnswer", async ({ fromId, answer }) => {
    const peer = worldPeers.get(fromId);
    if (peer) { try { await peer.setRemoteDescription(answer); } catch { /* ignore */ } }
  });
  socket.on("worldIce", async ({ fromId, candidate }) => {
    const peer = worldPeers.get(fromId);
    if (peer && candidate) { try { await peer.addIceCandidate(candidate); } catch { /* ignore */ } }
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
  let stream = null, roomId = null, muted = false, joining = false, listenOnly = false;
  // Voice-Feedback-State (nur UI-Sounds, kein WebRTC-Einfluss)
  let voiceJoinPlayed = false;       // Join-Sound genau einmal pro Beitritt
  let voiceMembersInit = false;      // erste Member-Liste still übernehmen
  const voicePrevMembers = new Set(); // Socket-IDs für Join/Leave-Diff
  const peers = new Map();
  const peerMuted = new Map(); // socketId -> true (Stummschaltung der anderen)
  const rtcConfig = {
    iceServers: [
      { urls: "stun:stun.l.google.com:19302" },
      // Freier TURN-Fallback für restriktive Netze (z. B. Schul-WLAN ohne UDP).
      // Für den Dauerbetrieb eigenen TURN-Server (z. B. coturn) eintragen.
      { urls: "stun:openrelay.mrtc.io:80" },
      { urls: "turn:openrelay.mrtc.io:80", username: "openrelay", credential: "openrelay" },
      { urls: "turn:openrelay.mrtc.io:443", username: "openrelay", credential: "openrelay" },
      { urls: "turns:openrelay.mrtc.io:443", username: "openrelay", credential: "openrelay" },
    ],
  };
  function setVoiceStatus(text, connected = false) { voiceStatusEls().forEach((el) => (el.textContent = text)); voiceDotEls().forEach((dot) => dot.classList.toggle("connected", connected)); }
  function updateVoiceButtons() { const joined = Boolean(roomId); voiceJoinBtns().forEach((b) => { b.textContent = joined ? (listenOnly ? "Verbunden (nur Zuhören)" : "Im Voice verbunden") : "Voice beitreten"; b.disabled = joining || joined; }); voiceMuteBtns().forEach((b) => { if (listenOnly) { b.textContent = "Nur Zuhören"; b.disabled = true; } else { b.textContent = muted ? "Mikro aktivieren" : "Mikro stumm"; b.disabled = !joined; } }); voiceLeaveBtns().forEach((b) => (b.disabled = !joined)); }
  function renderMembers(members = []) {
    const myId = socket.id;
    voiceLists().forEach((list) => {
      list.innerHTML = "";
      if (!members.length) list.innerHTML = '<li class="voice-members__empty">Noch niemand im Raum</li>';
      members.forEach((member) => {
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
        } else if (member.color) nmEl.style.color = member.color;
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
      if (voiceAudioCtx.state === "suspended") voiceAudioCtx.resume();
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
        worldSpeaking.set(key, active); // Welt-Ring liest denselben Wert
      }, 200);
      speakingMonitors.set(key, { timer, src });
    } catch (e) { console.warn("Sprechanzeige deaktiviert:", e); }
  }
  function stopSpeakingMonitor(key) { const mon = speakingMonitors.get(key); if (!mon) return; clearInterval(mon.timer); try { mon.src.disconnect(); } catch {} speakingMonitors.delete(key); worldSpeaking.delete(key); document.querySelectorAll(speakingSelector(key)).forEach((li) => li.classList.remove("speaking")); }
  // Mikrofon-Zugriff (wird u. a. automatisch nach dem Login angefragt).
  // Der Stream bleibt lokal, bis der Raum betreten wird.
  async function ensureMic() {
    if (stream) return true;
    if (!window.isSecureContext) { setVoiceStatus("Mikrofon braucht localhost oder HTTPS"); return false; }
    if (!navigator.mediaDevices?.getUserMedia) { setVoiceStatus("Browser unterstützt kein Mikrofon"); return false; }
    try {
      setVoiceStatus("Mikrofon wird angefragt …");
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      muted = false;
      startSpeakingMonitor(stream, "local");
      setVoiceStatus("Mikrofon bereit – trete dem Voice bei");
      updateVoiceButtons();
      return true;
    } catch (error) {
      console.error("Mikrofon-Fehler:", error?.name, error?.message, error);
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
  function closePeer(id) { peers.get(id)?.close(); peers.delete(id); stopSpeakingMonitor(id); document.querySelector(`audio[data-voice-peer="${id}"]`)?.remove(); }
  function peerFor(id) {
    const peer = new RTCPeerConnection(rtcConfig);
    if (stream) stream.getTracks().forEach((track) => peer.addTrack(track, stream));
    peer.onicecandidate = ({ candidate }) => candidate && socket.emit("iceCandidate", { targetId: id, candidate });
    peer.onconnectionstatechange = () => {
      if (peer.connectionState === "connected") setVoiceStatus("Mit der Lobby verbunden", true);
      else if (peer.connectionState === "failed") { setVoiceStatus("Verbindung fehlgeschlagen – bitte erneut beitreten"); playSound("voice/disconnected"); closePeer(id); }
    };
    peer.ontrack = ({ streams }) => {
      let audio = document.querySelector(`audio[data-voice-peer="${id}"]`);
      if (!audio) { audio = document.createElement("audio"); audio.autoplay = true; audio.playsInline = true; audio.dataset.voicePeer = id; document.body.appendChild(audio); }
      audio.srcObject = streams[0];
      startSpeakingMonitor(streams[0], id);
    };
    return peer;
  }
  async function joinVoice() {
    if (roomId || joining) return;
    if (voiceAudioCtx?.state === "suspended") voiceAudioCtx.resume();
    joining = true;
    voiceJoinPlayed = false;
    voiceMembersInit = false;
    updateVoiceButtons();
    playSound("voice/reconnecting");
    if (!stream && !(await ensureMic())) {
      // Handy über HTTP: kein Mikro möglich → trotzdem als Zuhörer beitreten
      listenOnly = true;
    } else {
      listenOnly = false;
    }
    setVoiceStatus(listenOnly ? "Verbinde (nur Zuhören – Mikro braucht HTTPS) …" : "Verbinde mit der Lobby …");
    socket.emit("getVoiceRooms");
    setTimeout(() => { if (joining && !roomId) { joining = false; setVoiceStatus("Keine Antwort – erneut auf Beitreten klicken"); updateVoiceButtons(); playSound("voice/disconnected"); } }, 8000);
  }
  function leaveVoice() {
    if (roomId) socket.emit("leaveVoiceRoom");
    peers.forEach((_, id) => closePeer(id));
    stopSpeakingMonitor("local");
    stream?.getTracks().forEach((track) => track.stop());
    stream = null; roomId = null; muted = false; joining = false; listenOnly = false;
    voiceJoinPlayed = false; voiceMembersInit = false; voicePrevMembers.clear();
    peerMuted.clear();
    setVoiceStatus("Bereit zum Beitreten");
    updateVoiceButtons();
    renderMembers();
  }
  socket.on("voiceRoomsList", (rooms) => { joining = false; if (!stream && !listenOnly) { updateVoiceButtons(); return; } const room = rooms.find((item) => item.isDefault) || rooms[0]; if (!room) { updateVoiceButtons(); playSound("voice/disconnected"); return setVoiceStatus("Lobby ist noch nicht verfügbar"); } roomId = room._id; updateVoiceButtons(); socket.emit("joinVoiceRoom", { roomId }); });
  socket.on("voicePresence", ({ roomId: updatedRoom, members }) => { if (!roomId || updatedRoom === roomId) renderMembers(members); });
  socket.on("voicePeers", async (ids) => { setVoiceStatus(listenOnly ? "Mit der Lobby verbunden (nur Zuhören)" : "Mit der Lobby verbunden", true); updateVoiceButtons(); if (!voiceJoinPlayed) { voiceJoinPlayed = true; playSound("voice/join"); } if (worldActive) { socket.emit("worldJoin"); } for (const id of ids) { const peer = peerFor(id); peers.set(id, peer); const offer = await peer.createOffer(); await peer.setLocalDescription(offer); socket.emit("offer", { targetId: id, offer }); } });
  socket.on("offer", async ({ fromId, offer }) => { let peer = peers.get(fromId); if (!peer) { peer = peerFor(fromId); peers.set(fromId, peer); } await peer.setRemoteDescription(offer); const answer = await peer.createAnswer(); await peer.setLocalDescription(answer); socket.emit("answer", { targetId: fromId, answer }); });
  socket.on("answer", async ({ fromId, answer }) => { const peer = peers.get(fromId); if (peer) await peer.setRemoteDescription(answer); });
  socket.on("iceCandidate", async ({ fromId, candidate }) => { const peer = peers.get(fromId); if (peer && candidate) await peer.addIceCandidate(candidate); });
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
    socket.emit("voiceMuteState", { muted });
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
    const button = event.target.closest(".voice-panel .voice-action");
    if (!button || button.disabled) return;
    if (button.classList.contains("voice-action--primary")) joinVoice();
    else if (button.classList.contains("voice-action--danger")) { if (roomId) playSound("voice/leave"); leaveVoice(); }
    else toggleMute();
  });
  // Tastenkürzel: V = Voice beitreten/verlassen, M = stumm/aktiv (nicht beim Tippen)
  document.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const t = event.target;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
    if (!activeUser() || chatContainer?.classList.contains("hidden")) return;
    const key = event.key?.toLowerCase();
    if (key === "v") { event.preventDefault(); if (roomId) { playSound("voice/leave"); leaveVoice(); } else joinVoice(); }
    else if (key === "m") { event.preventDefault(); toggleMute(); }
  });
  // E = interagieren mit dem nächsten Objekt, Escape = Modals schließen / aufstehen.
  document.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const t = event.target;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
    if (!activeUser() || chatContainer?.classList.contains("hidden")) return;
    if (event.code === "Escape") {
      closeGameModals();
      if (worldPlayer.sitting) standUp();
      return;
    }
    if (event.code !== "KeyE" || !worldActive) return;
    event.preventDefault();
    doInteract();
  });
  // Klick auf die Statuszeile fragt das Mikrofon erneut an (Retry).
  document.addEventListener("click", (event) => {
    if (event.target.closest(".voice-panel__status") && !stream) ensureMic();
  });
  const voiceMenu = $("voiceMenu");
  mobileToggle?.addEventListener("click", () => {
    playSound("ui/click");
    if (voiceMenu) {
      voiceMenu.classList.toggle("closed");
      mobileVoice.setAttribute("aria-hidden", String(voiceMenu.classList.contains("closed")));
    } else {
      mobileVoice.classList.toggle("open");
      mobileVoice.setAttribute("aria-hidden", String(!mobileVoice.classList.contains("open")));
    }
  });
  window.addEventListener("beforeunload", leaveVoice);
});
