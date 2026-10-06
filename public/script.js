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
  const PUBLIC_WORLD_ENABLED = true; // Welt für alle eingeloggten User offen
  const isWorldAllowed = () => Boolean(activeUser()) && (PUBLIC_WORLD_ENABLED || activeUser() === "Divo");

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
    if (worldActive) {
      socket.emit("worldJoin");
      worldEmitMove(true);
      // Voice-Modus nach Reconnect wiederherstellen (Peers sind eh weg)
      playSound("voice/reconnecting");
      leaveVoice();
      if (voiceMode === "public") joinVoice();
      else ensureMic();
    } else if (roomId || stream) { playSound("voice/reconnecting"); leaveVoice(); }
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
      ["logoutBtn", "profileBtn", "adminToggle", "coinPill", "rankPill"].forEach((id) => $(id)?.classList.add("hidden"));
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
    $("logoutBtn")?.classList.remove("hidden"); $("profileBtn")?.classList.remove("hidden"); $("coinPill")?.classList.remove("hidden"); $("rankPill")?.classList.remove("hidden");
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
    myProg = null;
    updateRankPill();
    renderJobPanel();
    try { localStorage.removeItem("cucuri_session"); } catch {}
    if (chatContainer) chatContainer.style.display = "none";
    chatContainer?.classList.add("hidden");
    authModal?.classList.add("active");
    $("logoutBtn")?.classList.add("hidden");
    $("profileBtn")?.classList.add("hidden");
    $("coinPill")?.classList.add("hidden");
    $("rankPill")?.classList.add("hidden");
    $("adminToggle")?.classList.add("hidden");
  });
  $("coinPill")?.addEventListener("click", () => {
    socket.emit("getEconomy");
    renderWallet();
    openGameModal("walletModal");
  });
  $("rankPill")?.addEventListener("click", () => {
    openProfile(activeUser());
  });
  for (const [btn, modal] of [["walletClose", "walletModal"], ["jobClose", "jobModal"], ["shopClose", "shopModal"], ["cityClose", "cityModal"]]) {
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
  $("ecoSetXpBtn")?.addEventListener("click", () => ecoDo("setXp"));
  $("ecoAddXpBtn")?.addEventListener("click", () => ecoDo("addXp"));
  $("ecoRemoveXpBtn")?.addEventListener("click", () => ecoDo("removeXp"));
  $("delUserBtn")?.addEventListener("click", () => {
    const target = $("delUsername")?.value.trim();
    if (!target) { const m = $("ecoMsg"); if (m) m.textContent = "Usernamen eingeben, dessen Account gelöscht werden soll."; return; }
    if (target === "Divo") { const m = $("ecoMsg"); if (m) m.textContent = "Dein eigener Account kann nicht gelöscht werden."; return; }
    if (!confirm(`Den Account "${target}" WIRKLICH löschen? Das kann nicht rückgängig gemacht werden.`)) return;
    socket.emit("adminDeleteUser", { username: target });
    if ($("delUsername")) $("delUsername").value = "";
  });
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
    // Fortschritt (Rang/Level/XP) anzeigen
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

  // ===== Welt-Events & Spielzeuge: Hunger, Stromausfall, Zombie, Boden-Items =====
  const HUNGER_RATE_PER_SEC = 100 / (45 * 60); // Spiegel des Servers: 100 → 0 in ~45 min
  const EDIBLE_CLIENT = { snack: 30, water: 15, coffee: 20, cake: 40, cocoa: 25 };
  const ITEM_EMOJI = { snack: "🍫", tool: "🔧", flower: "🌷", water: "💧", coffee: "☕", cake: "🍰", cocoa: "🍵" };
  let hungerVal = 100, hungerAt = Date.now();
  let blackoutActive = false, flashOn = false, flashBattery = 100;
  let groundItems = [];
  let zombieEnt = null;
  function hungerNow() {
    return Math.max(0, Math.min(100, hungerVal - ((Date.now() - hungerAt) / 1000) * HUNGER_RATE_PER_SEC));
  }
  function renderHungerBar() {
    const el = $("hungerBar");
    if (!el) return;
    const v = hungerNow();
    const fill = el.querySelector(".hunger-fill");
    if (fill) {
      fill.style.width = `${Math.round(v)}%`;
      fill.style.background = v > 50 ? "linear-gradient(90deg,#95d5b2,#7dd3fc)" : v > 20 ? "linear-gradient(90deg,#ffd166,#ff9a3c)" : "linear-gradient(90deg,#ff8d98,#ff2d55)";
    }
    el.classList.toggle("is-low", v <= 20);
  }
  socket.on("hungerUpdate", ({ hunger }) => {
    if (!Number.isFinite(hunger)) return;
    hungerVal = Math.max(0, Math.min(100, hunger));
    hungerAt = Date.now();
    renderHungerBar();
  });
  socket.on("hungerResult", (res) => {
    if (res && res.message) worldNote(res.message);
    playSound(res && res.ok ? "world/job_complete" : "ui/error");
  });
  socket.on("zombieBitten", ({ message }) => {
    if (message) worldNote(message);
    hungerVal = 0;
    hungerAt = Date.now();
    renderHungerBar();
    playSound("voice/disconnected");
  });
  socket.on("blackoutUpdate", ({ active, fixedBy }) => {
    blackoutActive = Boolean(active);
    const btn = $("flashBtn");
    if (blackoutActive) {
      flashOn = false;
      flashBattery = 100;
      worldNote("⚡ STROMAUSFALL! Es ist dunkel — die Taschenlampe hilft (F). Der Stromkasten ist im Park!");
      playSound("voice/disconnected");
    } else {
      flashOn = false;
      worldNote(fixedBy ? `⚡ ${fixedBy} hat den Strom wieder eingeschaltet!` : "⚡ Der Strom ist wieder da.");
      playSound("voice/user_join");
    }
    if (btn) {
      btn.classList.toggle("hidden", !blackoutActive);
      updateFlashBtn();
    }
  });
  function updateFlashBtn() {
    const btn = $("flashBtn");
    if (!btn) return;
    btn.textContent = flashOn ? `🔦 Taschenlampe: An (${Math.round(flashBattery)}%)` : `🔦 Taschenlampe: Aus (${Math.round(flashBattery)}%)`;
    btn.classList.toggle("is-off", !flashOn);
  }
  function toggleFlash() {
    if (!blackoutActive || flashBattery <= 0) return;
    flashOn = !flashOn;
    playSound(flashOn ? "voice/mute" : "voice/unmute");
    updateFlashBtn();
  }
  $("flashBtn")?.addEventListener("click", toggleFlash);
  socket.on("zombieUpdate", ({ zombie }) => {
    const wasThere = Boolean(zombieEnt);
    zombieEnt = zombie || null;
    if (zombieEnt && !wasThere && worldActive) {
      zombieEnt.x = zombieEnt.tx = zombieEnt.x;
      zombieEnt.y = zombieEnt.ty = zombieEnt.y;
    }
  });
  socket.on("groundUpdate", ({ drops }) => {
    groundItems = Array.isArray(drops) ? drops : [];
    // Aufheben-Interactables synchron halten
    for (let i = dynamicInteractables.length - 1; i >= 0; i--) {
      if (dynamicInteractables[i].type === "pickup") dynamicInteractables.splice(i, 1);
    }
    for (const d of groundItems) {
      dynamicInteractables.push({
        id: "drop_" + d.id,
        type: "pickup",
        dropId: d.id,
        x: d.x,
        y: d.y,
        range: 46,
        zone: d.zone,
        pickLabel: `Aufheben: ${(ITEM_CATALOG_NAME(d.itemId))} ×${d.qty}`,
      });
    }
  });
  function ITEM_CATALOG_NAME(itemId) {
    // Spiegel der Server-Kataloge (klein, client-seitig nur für Anzeigen)
    const names = { snack: "Snack", tool: "Werkzeug", flower: "Deko-Blume", water: "Wasser", coffee: "Kaffee", cake: "Kuchen", cocoa: "Kakao" };
    return names[itemId] || itemId;
  }

  // ===== 2D-Welt: Die Stadt — Buildings + Streets (Rebuild 2026-10) =====
  // Koordinatenraum 1600x1000. Außenwelt = Zone "city" (Straßen, Brunnen, Park,
  // Hausfassaden). Jedes Gebäude hat einen eigenen Innenraum als EIGENE Zone —
  // nur die aktuelle Zone wird gezeichnet und kollidiert. Zonen-Wechsel laufen
  // ausschließlich über Tür-Interactables (E), nie durch Laufen.
  // Voice-Gruppen = WORLD.rooms (Villa hat zwei Räume mit Durchgang).
  const WORLD = {
    w: 1600, h: 1000,
    bounds: {
      city:     { x: 0,    y: 0,   w: 1600, h: 1000 },
      cityhall: { x: 100,  y: 80,  w: 520,  h: 380 },
      post:     { x: 680,  y: 80,  w: 440,  h: 380 },
      gaming:   { x: 1180, y: 80,  w: 400,  h: 380 },
      chill:    { x: 80,   y: 520, w: 420,  h: 380 },
      shop:     { x: 560,  y: 520, w: 420,  h: 380 },
      cafe:     { x: 1040, y: 520, w: 420,  h: 380 },
      villa:    { x: 640,  y: 60,  w: 600,  h: 400 },
    },
    rooms: [
      { id: "city",         x: 0,    y: 0,   w: 1600, h: 1000, zone: "city",     name: "Stadt" },
      { id: "cityhall",     x: 100,  y: 80,  w: 520,  h: 380,  zone: "cityhall", name: "Rathaus", labelAt: [360, 102] },
      { id: "post",         x: 680,  y: 80,  w: 440,  h: 380,  zone: "post",     name: "Post", labelAt: [900, 102] },
      { id: "gaming",       x: 1180, y: 80,  w: 400,  h: 380,  zone: "gaming",   name: "Gaming-Halle", labelAt: [1244, 372] },
      { id: "chill",        x: 80,   y: 520, w: 420,  h: 380,  zone: "chill",    name: "Chill-Lounge", labelAt: [290, 538] },
      { id: "shop",         x: 560,  y: 520, w: 420,  h: 380,  zone: "shop",     name: "Mini-Markt", labelAt: [770, 606] },
      { id: "cafe",         x: 1040, y: 520, w: 420,  h: 380,  zone: "cafe",     name: "Café", labelAt: [1240, 642] },
      { id: "villa_living", x: 640,  y: 60,  w: 290,  h: 400,  zone: "villa",    name: "Villa-Wohnzimmer", labelAt: [785, 86] },
      { id: "villa_studio", x: 930,  y: 60,  w: 310,  h: 400,  zone: "villa",    name: "Studio", labelAt: [1085, 86] },
    ],
    // Fassaden (solide). north: Tür unten (y+h), south: Tür oben (y).
    buildings: [
      { id: "cityhall", name: "RATHAUS", x: 80,   y: 240, w: 340, h: 190, door: { x: 210, y: 430, w: 64 }, north: true },
      { id: "post",     name: "POST",    x: 480,  y: 240, w: 240, h: 190, door: { x: 560, y: 430, w: 64 }, north: true },
      { id: "gaming",   name: "GAMING",  x: 900,  y: 240, w: 260, h: 190, door: { x: 995, y: 430, w: 64 }, north: true },
      { id: "chill",    name: "CHILL",   x: 1300, y: 240, w: 280, h: 190, door: { x: 1400, y: 430, w: 64 }, north: true },
      { id: "shop",     name: "MARKT",   x: 100,  y: 570, w: 260, h: 190, door: { x: 190, y: 570, w: 64 }, south: true },
      { id: "cafe",     name: "CAFÉ",    x: 420,  y: 570, w: 260, h: 190, door: { x: 510, y: 570, w: 64 }, south: true, needsBuilding: "cafe" },
      { id: "villa",    name: "VILLA",   x: 900,  y: 570, w: 320, h: 190, door: { x: 1010, y: 570, w: 64 }, south: true },
    ],
    streets: [
      { x: 0, y: 430, w: 1600, h: 140 },   // Hauptstraße
      { x: 760, y: 0, w: 120, h: 1000 },   // Mittelstraße
      { x: 1300, y: 430, w: 80, h: 570 },  // Oststraße zum Park
    ],
    fountain: { x: 820, y: 500, r: 38 },
    pond: { x: 1500, y: 780, rx: 62, ry: 38 },
    trees: [
      { x: 140, y: 110 }, { x: 400, y: 70 }, { x: 730, y: 90 }, { x: 1240, y: 70 },
      { x: 1540, y: 130 }, { x: 40, y: 340 }, { x: 1560, y: 340 },
      { x: 1450, y: 640 }, { x: 1560, y: 660 }, { x: 1430, y: 900 }, { x: 1560, y: 920 },
      { x: 300, y: 870 }, { x: 700, y: 920 }, { x: 1130, y: 860 },
    ],
    flowers: [
      { x: 60, y: 180 }, { x: 480, y: 120 }, { x: 860, y: 60 }, { x: 1100, y: 120 }, { x: 1580, y: 60 },
      { x: 60, y: 950 }, { x: 500, y: 940 }, { x: 900, y: 960 }, { x: 1260, y: 950 },
      { x: 1420, y: 600 }, { x: 1580, y: 860 }, { x: 1410, y: 820 },
    ],
    // Parkbänke sind Sitzgelegenheiten (WORLD.seats, kind "bench")
    // Inneneinrichtung (solide Boxen) je Innenraum-Zone
    solids: [
      { zone: "cityhall", x: 230, y: 150, w: 260, h: 34 },   // Rathaus-Theke
      { zone: "post",     x: 760, y: 150, w: 280, h: 34 },   // Post-Theke
      // LAN-Party im Gaming-Raum
      { zone: "gaming",   x: 1230, y: 118, w: 300, h: 36 },  // LAN-Tisch (3 Setups)
      { zone: "gaming",   x: 1450, y: 292, w: 116, h: 24 },  // Xbox-TV-Rack
      { zone: "gaming",   x: 1192, y: 296, w: 80, h: 22 },   // Switch-Lowboard
      { zone: "gaming",   x: 1230, y: 396, w: 34, h: 50 },   // Arcade 1
      { zone: "gaming",   x: 1282, y: 396, w: 34, h: 50 },   // Arcade 2
      { zone: "shop",     x: 660, y: 560, w: 260, h: 30 },   // Markt-Theke
      { zone: "shop",     x: 620, y: 710, w: 150, h: 22 },   // Regale
      { zone: "shop",     x: 810, y: 710, w: 150, h: 22 },
      { zone: "shop",     x: 620, y: 760, w: 150, h: 22 },
      { zone: "shop",     x: 810, y: 760, w: 150, h: 22 },
      { zone: "cafe",     x: 1100, y: 580, w: 280, h: 30 },  // Café-Tresen
      { zone: "chill",    x: 250, y: 690, w: 110, h: 34 },   // Couchtisch
      { zone: "villa",    x: 1000, y: 150, w: 130, h: 30 },  // Mischpult
      { zone: "villa",    x: 740, y: 360, w: 114, h: 20 },   // TV-Lowboard
      // Trennwand Wohnzimmer <-> Studio mit Durchgang (y240..320)
      { zone: "villa", x: 924, y: 60, w: 12, h: 180 },
      { zone: "villa", x: 924, y: 320, w: 12, h: 128 },
    ],
    // Sitzgelegenheiten (E = hinsetzen). kind steuert die Zeichnung.
    seats: [
      { id: "chill_1", x: 165, y: 600, zone: "chill", kind: "sofa" },
      { id: "chill_2", x: 215, y: 600, zone: "chill", kind: "sofa" },
      { id: "chill_3", x: 265, y: 600, zone: "chill", kind: "sofa" },
      { id: "pc_1", x: 1272, y: 185, zone: "gaming", kind: "pc" },
      { id: "pc_2", x: 1372, y: 185, zone: "gaming", kind: "pc" },
      { id: "pc_3", x: 1472, y: 185, zone: "gaming", kind: "pc" },
      { id: "xbox_1", x: 1400, y: 265, zone: "gaming", kind: "beanbag" },
      { id: "switch_1", x: 1298, y: 288, zone: "gaming", kind: "beanbag" },
      { id: "cafe_1", x: 1150, y: 748, zone: "cafe", kind: "chair" },
      { id: "cafe_2", x: 1350, y: 748, zone: "cafe", kind: "chair" },
      { id: "villa_1", x: 725, y: 220, zone: "villa", kind: "sofa" },
      { id: "villa_2", x: 775, y: 220, zone: "villa", kind: "sofa" },
      { id: "villa_3", x: 825, y: 220, zone: "villa", kind: "sofa" },
      { id: "studio_1", x: 1065, y: 210, zone: "villa", kind: "stool" },
      { id: "bench_1", x: 1480, y: 685, zone: "city", kind: "bench" },
      { id: "bench_2", x: 1450, y: 845, zone: "city", kind: "bench" },
    ],
    spawn: { x: 820, y: 610, zone: "city", floor: 0, room: "city" },
  };
  const WORLD_ZONES = Object.keys(WORLD.bounds);
  // Wegweiser: Wenn das Auftragsziel in einem anderen Raum liegt, zeigt der
  // Pfeil auf die Gebäudetür, durch die man hin muss.
  const JOB_DOOR_WAYPOINTS = {
    cityhall: { x: 240, y: 452 },
    post: { x: 590, y: 452 },
    gaming: { x: 1025, y: 452 },
    chill: { x: 1430, y: 452 },
    shop: { x: 222, y: 548 },
    cafe: { x: 542, y: 548 },
    villa: { x: 1042, y: 548 },
  };
  const ROOM_NAMES = {};
  for (const r of WORLD.rooms) ROOM_NAMES[r.id] = r.name;
  const ZONE_NAMES = { city: "Stadt", cityhall: "Rathaus", post: "Post", gaming: "Gaming-Halle", chill: "Chill-Lounge", shop: "Mini-Markt", cafe: "Café", villa: "Villa" };
  const PLAYER_R = 14;
  // Solide Geometrie je Zone: Stadt = Fassaden + Brunnen + Teich, Innenräume =
  // Wandring + Einrichtung. Zone-Filter: nur die aktuelle Zone blockiert.
  function worldSolidsFor(zone) {
    if (zone === "city") {
      const solids = WORLD.buildings.map((b) => ({ x: b.x, y: b.y, w: b.w, h: b.h }));
      const f = WORLD.fountain;
      solids.push({ x: f.x - f.r, y: f.y - f.r, w: f.r * 2, h: f.r * 2 });
      const p = WORLD.pond;
      solids.push({ x: p.x - p.rx, y: p.y - p.ry, w: p.rx * 2, h: p.ry * 2 });
      solids.push({ x: 1470, y: 938, w: 60, h: 26 }); // Stromkasten im Park
      return solids;
    }
    const b = WORLD.bounds[zone] || { x: 0, y: 0, w: WORLD.w, h: WORLD.h };
    const t = 12;
    const walls = [
      { x: b.x, y: b.y, w: b.w, h: t },
      { x: b.x, y: b.y + b.h - t, w: b.w, h: t },
      { x: b.x, y: b.y, w: t, h: b.h },
      { x: b.x + b.w - t, y: b.y, w: t, h: b.h },
    ];
    return walls.concat(WORLD.solids.filter((s) => s.zone === zone));
  }
  // Echter Raum (Voice-Gruppe) aus Position + Zone. Villa: zwei Räume.
  function worldRoomAt(x, y, zone, floor) {
    zone = zone || worldPlayer.zone;
    for (const r of WORLD.rooms) {
      if (r.zone !== zone) continue;
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return r.id;
    }
    return zone === "city" ? "city" : null; // Wege/Türmatte: bisherigen Raum behalten
  }
  // Kreis-gegen-AABB. Nur aktuelle Zone blockiert.
  function worldHitsSolid(x, y, zone) {
    zone = zone || worldPlayer.zone || "city";
    const r = PLAYER_R;
    for (const s of worldSolidsFor(zone)) {
      const cx = Math.max(s.x, Math.min(x, s.x + s.w));
      const cy = Math.max(s.y, Math.min(y, s.y + s.h));
      const dx = x - cx, dy = y - cy;
      if (dx * dx + dy * dy < r * r) return true;
    }
    return false;
  }
  const worldPlayer = { x: WORLD.spawn.x, y: WORLD.spawn.y, zone: WORLD.spawn.zone, floor: 0, sitting: false, seatId: null, room: WORLD.spawn.room };
  const worldRemotes = new Map();
  let worldActive = false, worldRAF = 0, worldCtx = null, worldStarted = false, worldSelfBanned = false, worldSelfZombie = false, worldResizeBound = false;
  let lastWorldEmit = 0, lastEmittedRoom = null, lastEmittedZone = null, lastEmittedSeat = undefined;
  let worldFlashMsg = "", worldFlashUntil = 0;
  // Voice-Modus: "world" = Raum-/Nähe-Voice in der Welt, "public" = Lobby-Voice.
  // Persistiert; der Wechsel ist jederzeit über Button (Welt-Kopf) oder Taste V.
  let voiceMode = "world";
  try { voiceMode = localStorage.getItem("cucuri_voice_mode") === "public" ? "public" : "world"; } catch {}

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
  // ===== Interactables: datengetrieben {id, Typ, Position, Radius, Zone} =====
  // Tür-Eingänge (draußen) + Ausgangsmatten (drinnen) teleportieren per E.
  const INTERACTABLES = [
    // Eingänge: Zone city, vor der Fassade
    { id: "enter_cityhall", type: "zone", x: 240, y: 452, range: 52, zone: "city", toPos: { x: 360, y: 360, zone: "cityhall", floor: 0 }, toLabel: "Rathaus" },
    { id: "enter_post", type: "zone", x: 590, y: 452, range: 52, zone: "city", toPos: { x: 900, y: 360, zone: "post", floor: 0 }, toLabel: "Post" },
    { id: "enter_gaming", type: "zone", x: 1025, y: 452, range: 52, zone: "city", toPos: { x: 1380, y: 360, zone: "gaming", floor: 0 }, toLabel: "Gaming-Halle" },
    { id: "enter_chill", type: "zone", x: 1430, y: 452, range: 52, zone: "city", toPos: { x: 290, y: 820, zone: "chill", floor: 0 }, toLabel: "Chill-Lounge" },
    { id: "enter_shop", type: "zone", x: 222, y: 548, range: 52, zone: "city", toPos: { x: 770, y: 820, zone: "shop", floor: 0 }, toLabel: "Mini-Markt" },
    { id: "enter_cafe", type: "zone", x: 542, y: 548, range: 52, zone: "city", toPos: { x: 1250, y: 820, zone: "cafe", floor: 0 }, toLabel: "Café", needsBuilding: "cafe" },
    { id: "enter_villa", type: "zone", x: 1042, y: 548, range: 52, zone: "city", toPos: { x: 700, y: 360, zone: "villa", floor: 0 }, toLabel: "Villa" },
    // Ausgänge: Türmatte im Innenraum
    { id: "exit_cityhall", type: "zone", x: 360, y: 425, range: 46, zone: "cityhall", toPos: { x: 240, y: 465, zone: "city", floor: 0 }, toLabel: "Nach draußen" },
    { id: "exit_post", type: "zone", x: 900, y: 425, range: 46, zone: "post", toPos: { x: 590, y: 465, zone: "city", floor: 0 }, toLabel: "Nach draußen" },
    { id: "exit_gaming", type: "zone", x: 1380, y: 425, range: 46, zone: "gaming", toPos: { x: 1025, y: 465, zone: "city", floor: 0 }, toLabel: "Nach draußen" },
    { id: "exit_chill", type: "zone", x: 290, y: 865, range: 46, zone: "chill", toPos: { x: 1430, y: 468, zone: "city", floor: 0 }, toLabel: "Nach draußen" },
    { id: "exit_shop", type: "zone", x: 770, y: 865, range: 46, zone: "shop", toPos: { x: 222, y: 500, zone: "city", floor: 0 }, toLabel: "Nach draußen" },
    { id: "exit_cafe", type: "zone", x: 1250, y: 865, range: 46, zone: "cafe", toPos: { x: 542, y: 500, zone: "city", floor: 0 }, toLabel: "Nach draußen", needsBuilding: "cafe" },
    { id: "exit_villa", type: "zone", x: 700, y: 425, range: 46, zone: "villa", toPos: { x: 1042, y: 500, zone: "city", floor: 0 }, toLabel: "Nach draußen" },
    // Terminals & Theken
    { id: "city_desk", type: "city", x: 360, y: 235, range: 80, zone: "cityhall" },
    { id: "job_terminal", type: "job", x: 900, y: 250, range: 80, zone: "post" },
    { id: "shop_market", type: "shop", shopId: "market", x: 790, y: 650, range: 80, zone: "shop" },
    { id: "shop_cafe", type: "shop", shopId: "cafe", x: 1240, y: 665, range: 80, zone: "cafe", needsBuilding: "cafe" },
    // Stromkasten im Park (Reparatur bei Stromausfall)
    { id: "power_box", type: "power", x: 1500, y: 952, range: 60, zone: "city" },
  ];
  for (const s of WORLD.seats) {
    INTERACTABLES.push({ id: "chair_" + s.id, type: "sit", seatId: s.id, x: s.x, y: s.y, range: 40, zone: s.zone });
  }
  const dynamicInteractables = []; // z.B. Liefer-Abgabepunkt des aktiven Jobs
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
      if (it.needsBuilding && !completedBuildings.has(it.needsBuilding)) continue;
      if (it.zone && it.zone !== worldPlayer.zone) continue;
      if (it.type === "dropoff" && !(activeJob && activeJob.spotId === it.spotId)) continue;
      const dx = worldPlayer.x - it.x, dy = worldPlayer.y - it.y;
      const d = Math.hypot(dx, dy);
      if (d <= it.range && d < bd) { bd = d; best = it; }
    }
    return best;
  }
  function interactLabel(it) {
    if (!it) return "";
    switch (it.type) {
      case "zone": return it.toLabel ? `[E] ${it.toLabel}` : "[E] Betreten";
      case "sit": return worldPlayer.sitting ? "[E] Aufstehen" : "[E] Hinsetzen";
      case "job": return activeJob ? "[E] Auftrag ansehen" : "[E] Job-Terminal";
      case "dropoff": return "[E] Lieferung abgeben";
      case "shop": return "[E] Shop öffnen";
      case "city": return "[E] Rathaus öffnen";
      case "power": return blackoutActive ? "[E] ⚡ Strom wieder einschalten" : "[E] Stromkasten (kein Ausfall)";
      case "pickup": return `[E] ${it.pickLabel || "Aufheben"}`;
      default: return "[E] Interagieren";
    }
  }
  function updateInteractPrompt() {
    const el = $("interactPrompt");
    const it = worldActive ? nearestInteractable() : null;
    currentInteractable = it;
    if (!el) return;
    const label = it ? interactLabel(it) : "";
    // PERFORMANZ: DOM-Änderungen nur bei echter Änderung (60 fps otherwise)
    if (el.textContent !== label) el.textContent = label;
    const hidden = !label;
    if (el.classList.contains("hidden") !== hidden) el.classList.toggle("hidden", hidden);
    const tb = $("interactBtn");
    if (tb) {
      const show = worldActive && isTouchDevice() && !!it;
      if (tb.classList.contains("on") !== show) tb.classList.toggle("on", show);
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
        socket.emit("jobList");
        openGameModal("jobModal");
        renderJobModal();
        break;
      case "dropoff":
        socket.emit("jobComplete");
        break;
      case "pickup":
        socket.emit("itemPickup", { dropId: it.dropId });
        break;
      case "power":
        if (!blackoutActive) worldNote("⚡ Strom läuft normal — hier gibt es nichts zu reparieren.");
        else { worldNote("Repariere den Stromkasten …"); socket.emit("powerFix"); }
        break;
      case "shop":
        socket.emit("shopOpen", { shopId: it.shopId });
        break;
      case "city":
        socket.emit("cityInfo");
        socket.emit("getLeaderboard");
        openGameModal("cityModal");
        break;
      case "zone": {
        const to = it.toPos;
        if (!to) break;
        worldPlayer.x = to.x;
        worldPlayer.y = to.y;
        worldPlayer.zone = to.zone;
        worldPlayer.floor = to.floor || 0;
        worldPlayer.room = worldRoomAt(to.x, to.y, to.zone, to.floor) || worldPlayer.room;
        worldPlayer.sitting = false;
        worldPlayer.seatId = null;
        worldCam.x = to.x;
        worldCam.y = to.y;
        worldUnstick();
        worldClearKeys();
        worldEmitMove(true);
        worldNote(`${it.toLabel || ZONE_NAMES[to.zone] || to.zone} betreten.`);
        playSound("world/door_open");
        worldVoiceUpdate();
        break;
      }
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
  // Sicherheitsnetz: Falls eine Position (Teleport, alter Spielstand) in einer
  // Wand/Möbel liegt, spiralförmig einen freien Punkt suchen. Verhindert Feststecken.
  function worldUnstick() {
    if (!worldHitsSolid(worldPlayer.x, worldPlayer.y)) return;
    for (let r = 8; r <= 64; r += 8) {
      for (let a = 0; a < 12; a++) {
        const ang = (a / 12) * Math.PI * 2;
        const nx = worldPlayer.x + Math.cos(ang) * r;
        const ny = worldPlayer.y + Math.sin(ang) * r;
        if (nx < PLAYER_R || ny < PLAYER_R || nx > WORLD.w - PLAYER_R || ny > WORLD.h - PLAYER_R) continue;
        if (!worldHitsSolid(nx, ny)) {
          worldPlayer.x = nx;
          worldPlayer.y = ny;
          return;
        }
      }
    }
  }
  // Achsengetrennt bewegen: blockierte Achse entfällt, Gleiten bleibt möglich.
  function worldTryMove(mx, my) {
    if (mx !== 0 && !worldHitsSolid(worldPlayer.x + mx, worldPlayer.y)) worldPlayer.x += mx;
    if (my !== 0 && !worldHitsSolid(worldPlayer.x, worldPlayer.y + my)) worldPlayer.y += my;
    worldPlayer.x = Math.max(PLAYER_R, Math.min(WORLD.w - PLAYER_R, worldPlayer.x));
    worldPlayer.y = Math.max(PLAYER_R, Math.min(WORLD.h - PLAYER_R, worldPlayer.y));
    // Zonen-Bounds: Spieler bleibt in seiner Zone (Innenräume wandfest),
    // Stadt-Bounds = die ganze Karte. Zonen-Wechsel nur über Tür-Interactables.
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
    // Hunger: bei 0 deutlich langsamer (nervig, aber gewollt), unter 20 leicht langsamer
    const h = hungerNow();
    const hungerMul = h <= 0 ? 0.4 : h < 20 ? 0.75 : 1;
    const sp = 175 * dt * v.mag * hungerMul;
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
    const ring = f.zombie ? "#6bdf6b" : f.banned ? "#ff2d55" : f.color || "#79dce8";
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
    ctx.fillStyle = f.zombie ? "#8ef58e" : f.banned ? "#ff8d98" : f.color || "#fff";
    ctx.fillText(f.name, x, ny);
    // Rang-Badge unter dem Namen (Metall-Ränge)
    if (f.rankName) {
      ctx.font = "700 9px 'Hanken Grotesk', sans-serif";
      const rw = ctx.measureText(f.rankName).width;
      const ry = ny - 20;
      ctx.fillStyle = "rgba(4,16,31,.85)";
      if (ctx.roundRect) { ctx.beginPath(); ctx.roundRect(x - rw / 2 - 7, ry - 7, rw + 14, 14, 7); ctx.fill(); }
      else ctx.fillRect(x - rw / 2 - 7, ry - 7, rw + 14, 14);
      ctx.fillStyle = f.rankColor || "#ffd166";
      ctx.fillText(f.rankName, x, ry);
    }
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
  // Qualitätsstufe: schwächere Geräte (wenig RAM/Kerne) bekommen kleinere
  // Statik-Texturen und ein niedrigeres DPR-Limit — weniger Speicher, flüssiger.
  const LOW_END = typeof navigator !== "undefined" && Boolean(
    (navigator.deviceMemory && navigator.deviceMemory <= 4) ||
    (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4)
  );
  const WORLD_SS = LOW_END ? 1.5 : 2; // statische Ebene in Weltauflösung × SS
  // HiDPI-scharf: Backing-Store folgt der CSS-Größe des Wraps × Display-Dichte.
  function worldFit() {
    const canvas = $("worldCanvas");
    const wrap = $("worldWrap");
    if (!canvas) return;
    const dpr = Math.min(LOW_END ? 1.5 : 2, window.devicePixelRatio || 1);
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
  const worldCam = { x: 350, y: 500, zoom: 1 };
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
    // Eigene Dimension: Kamera bleibt in der aktuellen Zone (kein Blick in Nachbar-Villen)
    const zb = (WORLD.bounds && WORLD.bounds[worldPlayer.zone]) || { x: 0, y: 0, w: WORLD.w, h: WORLD.h };
    worldCam.x = vw >= zb.w ? zb.x + zb.w / 2 : Math.max(zb.x + vw / 2 - 30, Math.min(zb.x + zb.w - vw / 2 + 30, worldCam.x));
    worldCam.y = vh >= zb.h ? zb.y + zb.h / 2 : Math.max(zb.y + vh / 2 - 30, Math.min(zb.y + zb.h - vh / 2 + 30, worldCam.y));
  }
  function worldToScreen(x, y) {
    const view = worldViewSize();
    return {
      x: (x - worldCam.x) * worldCam.zoom + view.w / 2,
      y: (y - worldCam.y) * worldCam.zoom + view.h / 2,
    };
  }
  // Statische Ebene — zone-spezifisch gecached (Stadt + je ein Innenraum)
  const worldStaticCache = new Map();
  const INTERIOR_FLOORS = {
    cityhall: ["#3a3f52", "#2b3040"],
    post: ["#403a52", "#2e2a3c"],
    gaming: ["#1b2340", "#12172b"],
    chill: ["#3f3a30", "#2e2b24"],
    shop: ["#3a4a42", "#2a3830"],
    cafe: ["#4a3a30", "#382c24"],
    villa: ["#37332f", "#272522"],
  };
  function worldBuildStatic() {
    const key = `${worldPlayer.zone}_${worldPlayer.floor}`;
    if (worldStaticCache.has(key)) return worldStaticCache.get(key);
    const off = document.createElement("canvas");
    off.width = WORLD.w * WORLD_SS;
    off.height = WORLD.h * WORLD_SS;
    const ctx = off.getContext("2d");
    ctx.setTransform(WORLD_SS, 0, 0, WORLD_SS, 0, 0);
    if (worldPlayer.zone === "city") worldDrawCityStatic(ctx);
    else worldDrawInteriorStatic(ctx, worldPlayer.zone);
    return off;
  }
  function worldDrawTree(ctx, x, y) {
    ctx.fillStyle = "rgba(0,0,0,.25)";
    ctx.beginPath(); ctx.ellipse(x, y + 16, 16, 6, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#5a3d1e"; ctx.fillRect(x - 3, y + 2, 6, 14);
    ctx.fillStyle = "#2f5a2f"; ctx.beginPath(); ctx.arc(x, y - 6, 16, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#3f7a3f"; ctx.beginPath(); ctx.arc(x - 6, y - 12, 9, 0, Math.PI * 2); ctx.fill();
  }
  function worldDrawPlant(ctx, x, y) {
    ctx.fillStyle = "#8a5a33"; ctx.fillRect(x - 9, y - 2, 18, 14);
    ctx.fillStyle = "#2f6b2f"; ctx.beginPath(); ctx.arc(x, y - 16, 15, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#3f8a3f"; ctx.beginPath(); ctx.arc(x - 6, y - 20, 8, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#245224"; ctx.fillRect(x - 2, y - 12, 4, 10);
  }
  function worldDrawSeat(ctx, s) {
    if (s.kind === "sofa") {
      ctx.fillStyle = "#7a3b2e"; wRR(ctx, s.x - 24, s.y - 16, 48, 32, 6); ctx.fill();
      ctx.fillStyle = "#93392b"; wRR(ctx, s.x - 24, s.y - 24, 48, 12, 5); ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,.15)"; ctx.fillRect(s.x - 18, s.y - 4, 36, 4);
    } else if (s.kind === "beanbag") {
      ctx.fillStyle = "#54429b"; ctx.beginPath(); ctx.ellipse(s.x, s.y + 4, 20, 14, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#6b57c4"; ctx.beginPath(); ctx.ellipse(s.x, s.y - 2, 14, 10, 0, 0, Math.PI * 2); ctx.fill();
    } else if (s.kind === "chair" || s.kind === "stool") {
      ctx.fillStyle = "#6b4a2c"; ctx.beginPath(); ctx.arc(s.x, s.y + 2, 11, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#8a6238"; ctx.beginPath(); ctx.arc(s.x, s.y, 8, 0, Math.PI * 2); ctx.fill();
    }
  }
  function worldDrawFacade(ctx, b) {
    const done = !b.needsBuilding || completedBuildings.has(b.needsBuilding);
    // Dach
    ctx.fillStyle = done ? "#3c3550" : "#33303e";
    ctx.fillRect(b.x - 6, b.y - 26, b.w + 12, 34);
    ctx.fillStyle = "rgba(255,255,255,.08)";
    ctx.fillRect(b.x - 6, b.y - 26, b.w + 12, 5);
    // Wand
    ctx.fillStyle = done ? "#2b3a5e" : "#273043";
    ctx.fillRect(b.x, b.y, b.w, b.h);
    // Fenster
    const rowY = b.south ? [b.y + 55, b.y + 115] : [b.y + 40, b.y + 95];
    for (const wy of rowY) {
      for (let wx = b.x + 24; wx <= b.x + b.w - 58; wx += 62) {
        ctx.fillStyle = done ? "rgba(255,209,102,.28)" : "rgba(255,255,255,.10)";
        ctx.fillRect(wx, wy, 34, 28);
        ctx.strokeStyle = "rgba(255,255,255,.22)"; ctx.lineWidth = 2;
        ctx.strokeRect(wx, wy, 34, 28);
      }
    }
    // Tür (Nische): north = unten in der Fassade, south = oben
    const dy = b.south ? b.y : b.y + b.h - 34;
    ctx.fillStyle = "#1a2133";
    ctx.fillRect(b.door.x, dy, b.door.w, 34);
    ctx.strokeStyle = done ? "rgba(121,220,232,.55)" : "rgba(255,255,255,.2)";
    ctx.strokeRect(b.door.x, dy, b.door.w, 34);
    // Schild
    const sy = b.y + b.h / 2;
    ctx.font = "700 15px 'Hanken Grotesk', sans-serif";
    const tw = ctx.measureText(b.name).width;
    ctx.fillStyle = "rgba(4,16,31,.88)";
    wRR(ctx, b.x + b.w / 2 - tw / 2 - 12, sy - 14, tw + 24, 28, 8); ctx.fill();
    ctx.fillStyle = done ? "#ffd98c" : "#ff9aa5";
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(b.name, b.x + b.w / 2, sy);
    if (!done) {
      ctx.setLineDash([8, 6]);
      ctx.strokeStyle = "rgba(255,209,102,.85)"; ctx.lineWidth = 2;
      ctx.strokeRect(b.x + 4, b.y + 4, b.w - 8, b.h - 8);
      ctx.setLineDash([]);
      ctx.fillStyle = "#ffd98c"; ctx.font = "700 11px sans-serif"; ctx.textAlign = "center";
      ctx.fillText("BAUSTELLE", b.x + b.w / 2, b.y + b.h - 14);
    }
  }
  function worldDrawCityStatic(ctx) {
    const W = WORLD;
    // Wiese
    const grass = ctx.createLinearGradient(0, 0, 0, W.h);
    grass.addColorStop(0, "#31402f");
    grass.addColorStop(1, "#253325");
    ctx.fillStyle = grass;
    ctx.fillRect(0, 0, W.w, W.h);
    // Straßen mit Mittelstreifen
    for (const s of W.streets) {
      ctx.fillStyle = "#232a3d";
      ctx.fillRect(s.x, s.y, s.w, s.h);
      ctx.strokeStyle = "rgba(255,255,255,.10)"; ctx.lineWidth = 2;
      ctx.strokeRect(s.x + 1, s.y + 1, s.w - 2, s.h - 2);
      ctx.fillStyle = "rgba(255,235,190,.25)";
      if (s.w >= s.h) {
        for (let x = s.x + 14; x < s.x + s.w - 24; x += 42) ctx.fillRect(x, s.y + s.h / 2 - 2, 22, 4);
      } else {
        for (let y = s.y + 14; y < s.y + s.h - 24; y += 42) ctx.fillRect(s.x + s.w / 2 - 2, y, 4, 22);
      }
    }
    // Plaza + Brunnen
    const f = W.fountain;
    ctx.fillStyle = "rgba(120,130,160,.18)";
    ctx.beginPath(); ctx.ellipse(f.x, f.y, f.r + 60, f.r + 44, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#5b657f";
    ctx.beginPath(); ctx.ellipse(f.x, f.y, f.r + 8, f.r + 4, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#2c5a7a";
    ctx.beginPath(); ctx.ellipse(f.x, f.y, f.r - 2, f.r - 7, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "rgba(121,220,232,.4)";
    ctx.beginPath(); ctx.ellipse(f.x, f.y - 2, f.r - 14, f.r - 17, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#8b95ad"; ctx.fillRect(f.x - 5, f.y - 26, 10, 24);
    ctx.beginPath(); ctx.arc(f.x, f.y - 28, 7, 0, Math.PI * 2); ctx.fill();
    // Parkteich
    const p = W.pond;
    ctx.fillStyle = "#2c5a7a";
    ctx.beginPath(); ctx.ellipse(p.x, p.y, p.rx, p.ry, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "rgba(121,220,232,.35)";
    ctx.beginPath(); ctx.ellipse(p.x, p.y, p.rx - 10, p.ry - 9, 0, 0, Math.PI * 2); ctx.fill();
    // Zebrastreifen an der Kreuzung
    ctx.fillStyle = "rgba(255,255,255,.32)";
    for (let y = 444; y <= 548; y += 16) ctx.fillRect(766, y, 108, 8);
    // Straßenlampen mit warmem Lichtkegel (Plaza + Parkzugang)
    for (const [lx, ly] of [[742, 414], [898, 414], [742, 586], [898, 586], [1318, 414], [1318, 586]]) {
      const g = ctx.createRadialGradient(lx, ly, 4, lx, ly, 64);
      g.addColorStop(0, "rgba(255,235,170,.26)");
      g.addColorStop(1, "rgba(255,235,170,0)");
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(lx, ly, 64, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#2a3040";
      ctx.fillRect(lx - 3, ly - 2, 6, 10);
      ctx.fillStyle = "#ffe9b0";
      ctx.beginPath(); ctx.arc(lx, ly - 4, 5, 0, Math.PI * 2); ctx.fill();
    }
    // Büsche an den Fassaden-Ecken
    for (const [bx2, by2] of [[70, 440], [436, 440], [894, 440], [1268, 440], [72, 562], [376, 562], [694, 562], [1236, 562]]) {
      ctx.fillStyle = "#2a4a2a";
      ctx.beginPath(); ctx.arc(bx2, by2, 12, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#3a6a3a";
      ctx.beginPath(); ctx.arc(bx2 - 4, by2 - 4, 7, 0, Math.PI * 2); ctx.fill();
    }
    // Fassaden + Deko + Parkbänke
    for (const b of W.buildings) worldDrawFacade(ctx, b);
    for (const t of W.trees) worldDrawTree(ctx, t.x, t.y);
    const cols = ["#e86a8a", "#ffd166", "#c39bff", "#ff8d5e"];
    W.flowers.forEach((fl, i) => {
      ctx.fillStyle = "#2f6b2f"; ctx.fillRect(fl.x - 1, fl.y - 8, 2, 8);
      ctx.fillStyle = cols[i % cols.length]; ctx.beginPath(); ctx.arc(fl.x, fl.y - 10, 4, 0, Math.PI * 2); ctx.fill();
    });
    for (const s of W.seats) {
      if (s.zone !== "city" || s.kind !== "bench") continue;
      ctx.fillStyle = "#6b4a2c"; ctx.fillRect(s.x - 24, s.y, 48, 9);
      ctx.fillStyle = "#3a2c1c"; ctx.fillRect(s.x - 24, s.y + 9, 4, 10); ctx.fillRect(s.x + 20, s.y + 9, 4, 10);
    }
    // Leuchtende Türkmatte an jedem betretbaren Eingang
    for (const it of INTERACTABLES) {
      if (it.type !== "zone" || !it.id.startsWith("enter_")) continue;
      if (it.needsBuilding && !completedBuildings.has(it.needsBuilding)) continue;
      ctx.fillStyle = "rgba(121,220,232,.16)";
      ctx.fillRect(it.x - 24, it.y - 12, 48, 24);
      ctx.strokeStyle = "rgba(121,220,232,.5)";
      ctx.lineWidth = 2;
      ctx.strokeRect(it.x - 24, it.y - 12, 48, 24);
    }
    // Stromkasten im Park (graues Schaltschränkchen mit Hebel + Warnstreifen)
    ctx.fillStyle = "#4a5568";
    ctx.fillRect(1470, 938, 60, 26);
    ctx.fillStyle = "#3a4354";
    ctx.fillRect(1470, 938, 60, 6);
    ctx.fillStyle = "#ffd166";
    ctx.fillRect(1470, 962, 60, 3);
    ctx.fillStyle = "#1a2133";
    ctx.fillRect(1492, 944, 16, 12);
    ctx.fillStyle = blackoutActive ? "#ff5d6c" : "#8ef58e";
    ctx.beginPath(); ctx.arc(1500, 950, 3, 0, Math.PI * 2); ctx.fill();
  }
  function worldDrawInteriorStatic(ctx, zone) {
    const W = WORLD;
    const b = W.bounds[zone];
    const bg = INTERIOR_FLOORS[zone] || ["#333a4a", "#232833"];
    const g = ctx.createLinearGradient(0, b.y, 0, b.y + b.h);
    g.addColorStop(0, bg[0]);
    g.addColorStop(1, bg[1]);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W.w, W.h);
    // Dunkler Außenraum (nur aktuelle Zone sichtbar)
    ctx.fillStyle = "#0a0f1c";
    ctx.fillRect(0, 0, W.w, b.y);
    ctx.fillRect(0, b.y + b.h, W.w, W.h - b.y - b.h);
    ctx.fillRect(0, b.y, b.x, b.h);
    ctx.fillRect(b.x + b.w, b.y, W.w - b.x - b.w, b.h);
    // Raum-Label (Villa: Wohnzimmer + Studio) — labelAt = Konfliktfreie Position
    for (const r of W.rooms) {
      if (r.zone !== zone || r.id === "city") continue;
      ctx.fillStyle = "rgba(255,255,255,.05)";
      ctx.fillRect(r.x + 14, r.y + 14, r.w - 28, r.h - 28);
      const la = r.labelAt || [r.x + r.w / 2, r.y + r.h - 26];
      ctx.font = "700 13px 'Hanken Grotesk', sans-serif";
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      const lw = ctx.measureText(r.name.toUpperCase()).width;
      ctx.fillStyle = "rgba(4,16,31,.75)";
      wRR(ctx, la[0] - lw / 2 - 9, la[1] - 10, lw + 18, 20, 10);
      ctx.fill();
      ctx.fillStyle = "rgba(255,235,210,.5)";
      ctx.fillText(r.name.toUpperCase(), la[0], la[1]);
    }
    // Wandring
    const t = 12;
    ctx.fillStyle = "#243c6e";
    ctx.fillRect(b.x, b.y, b.w, t);
    ctx.fillRect(b.x, b.y + b.h - t, b.w, t);
    ctx.fillRect(b.x, b.y, t, b.h);
    ctx.fillRect(b.x + b.w - t, b.y, t, b.h);
    ctx.fillStyle = "rgba(255,190,120,.3)";
    ctx.fillRect(b.x, b.y, b.w, 3);
    // Villa-Trennwand mit Durchgang
    if (zone === "villa") {
      ctx.fillStyle = "#243c6e";
      ctx.fillRect(924, b.y + t, 12, 180 - t);
      ctx.fillRect(924, 320, 12, b.y + b.h - t - 320);
      ctx.fillStyle = "rgba(255,190,120,.3)";
      ctx.fillRect(924, b.y + t, 12, 3);
      ctx.fillRect(924, 320, 12, 3);
    }
    // Einrichtung: solide Möbel + Zonen-Deko
    for (const s of W.solids) {
      if (s.zone !== zone) continue;
      ctx.fillStyle = "#5e4630";
      ctx.fillRect(s.x, s.y, s.w, s.h);
      ctx.fillStyle = "rgba(255,255,255,.14)";
      ctx.fillRect(s.x, s.y, s.w, 5);
    }
    // Helfer: leuchtende Streifen/Punkte (NUR statische Ebene — kein Per-Frame-Glow)
    const ledGlow = (x, y, w2, h2, color) => {
      ctx.save();
      ctx.shadowColor = color;
      ctx.shadowBlur = 10;
      ctx.fillStyle = color;
      ctx.fillRect(x, y, w2, h2);
      ctx.restore();
    };
    ctx.font = "700 11px 'Hanken Grotesk', sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    if (zone === "cityhall") {
      worldDrawPlant(ctx, 135, 135);
      worldDrawPlant(ctx, 585, 135);
      // Säulen vor der Nordwand
      for (const cx of [180, 540]) {
        ctx.fillStyle = "#3e465e";
        ctx.fillRect(cx - 9, 92, 18, 116);
        ctx.fillStyle = "#4a5470";
        ctx.fillRect(cx - 13, 86, 26, 8);
        ctx.fillRect(cx - 13, 204, 26, 8);
        ctx.fillStyle = "rgba(255,255,255,.10)";
        ctx.fillRect(cx - 3, 92, 5, 116);
      }
      // Stadtwappen-Banner (links der Raum-Beschriftung)
      ctx.fillStyle = "#2b3a5e";
      ctx.fillRect(208, 92, 76, 52);
      ctx.fillStyle = "#ffd166";
      ctx.fillRect(208, 92, 76, 6);
      ctx.font = "700 16px 'Hanken Grotesk', sans-serif";
      ctx.fillText("★", 246, 116);
      ctx.font = "700 9px 'Hanken Grotesk', sans-serif";
      ctx.fillStyle = "rgba(255,255,255,.78)";
      ctx.fillText("STADT", 246, 133);
      // Schwarzes Brett an der Ostwand
      ctx.fillStyle = "#4a3524";
      ctx.fillRect(564, 236, 44, 100);
      ctx.strokeStyle = "#5e4630";
      ctx.lineWidth = 3;
      ctx.strokeRect(564, 236, 44, 100);
      ["#f4efe4", "#ffd98c", "#c9e4f4", "#f4d8d8"].forEach((col, i) => {
        ctx.save();
        ctx.translate(571, 246 + i * 23);
        ctx.rotate((i % 2 ? 1 : -1) * 0.05);
        ctx.fillStyle = col;
        ctx.fillRect(0, 0, 30, 16);
        ctx.restore();
      });
      // Theke: Kasse + Unterlagen
      ctx.fillStyle = "#1c2030";
      ctx.fillRect(244, 138, 34, 14);
      ctx.fillStyle = "rgba(121,220,232,.5)";
      ctx.fillRect(248, 141, 10, 6);
      ctx.fillStyle = "#f4efe4";
      ctx.fillRect(300, 156, 24, 4);
      ctx.fillRect(300, 164, 24, 4);
      // Teppich mit Gold-Rahmen
      ctx.fillStyle = "rgba(255,255,255,.06)";
      ctx.fillRect(280, 300, 160, 60);
      ctx.strokeStyle = "rgba(255,209,102,.28)";
      ctx.lineWidth = 2;
      ctx.strokeRect(288, 308, 144, 44);
      ctx.fillStyle = "rgba(255,209,102,.65)";
      ctx.font = "700 11px 'Hanken Grotesk', sans-serif";
      ctx.fillText("STADTPROJEKTE • RANGLISTE", 360, 205);
    } else if (zone === "post") {
      worldDrawPlant(ctx, 715, 130);
      worldDrawPlant(ctx, 1085, 130);
      // Paketregale an der Nordwand
      ctx.fillStyle = "#4a3524";
      ctx.fillRect(700, 118, 130, 7);
      ctx.fillRect(700, 150, 130, 7);
      const pkCols = ["#8a6238", "#a67b48", "#93704a", "#7d5a34", "#8f6a3e"];
      for (let i = 0; i < 5; i++) {
        ctx.fillStyle = pkCols[i % pkCols.length];
        ctx.fillRect(706 + i * 25, 96, 20, 22);
        ctx.fillStyle = "rgba(255,209,102,.4)";
        ctx.fillRect(712 + i * 25, 103, 8, 6);
        ctx.fillStyle = pkCols[(i + 2) % pkCols.length];
        ctx.fillRect(710 + i * 25, 130, 18, 20);
        ctx.fillStyle = "rgba(255,209,102,.3)";
        ctx.fillRect(716 + i * 25, 136, 6, 5);
      }
      // Briefkästen an der Ostwand
      for (let r = 0; r < 4; r++) {
        ctx.fillStyle = "#3e465e";
        ctx.fillRect(1072, 206 + r * 42, 36, 34);
        ctx.fillStyle = "#1c2030";
        ctx.fillRect(1078, 212 + r * 42, 24, 7);
        ctx.fillStyle = "#79dce8";
        ctx.fillRect(1088, 226 + r * 42, 4, 4);
      }
      // Kasse + Anzeige auf der Theke
      ctx.fillStyle = "#1c2030";
      ctx.fillRect(776, 138, 34, 14);
      ctx.fillStyle = "rgba(121,220,232,.5)";
      ctx.fillRect(780, 141, 10, 6);
      ctx.fillStyle = "#f4efe4";
      ctx.fillRect(950, 156, 30, 4);
      ctx.fillRect(950, 164, 30, 4);
      // Paketstapel in der Ecke
      ctx.fillStyle = "#8a6238";
      ctx.fillRect(1040, 380, 28, 22);
      ctx.fillStyle = "#a67b48";
      ctx.fillRect(1046, 360, 28, 22);
      ctx.strokeStyle = "rgba(255,209,102,.5)";
      ctx.lineWidth = 2;
      ctx.strokeRect(1040, 380, 28, 22);
      ctx.strokeRect(1046, 360, 28, 22);
      ctx.fillStyle = "rgba(121,220,232,.65)";
      ctx.font = "700 11px 'Hanken Grotesk', sans-serif";
      ctx.fillText("JOB-TERMINAL", 900, 205);
    } else if (zone === "gaming") {
      // ===== LAN-Party: LED-Streifen, 3 PC-Setups, Xbox-, Switch- & Arcade-Ecke =====
      const b = W.bounds[zone];
      const led = (x, y, w2, h2, color) => {
        ctx.save();
        ctx.shadowColor = color;
        ctx.shadowBlur = 12;
        ctx.fillStyle = color;
        ctx.fillRect(x, y, w2, h2);
        ctx.restore();
      };
      // LED-Streifen an allen vier Wänden
      led(b.x + 14, b.y + 14, b.w - 28, 4, "rgba(121,220,232,.85)");
      led(b.x + 14, b.y + b.h - 18, b.w - 28, 4, "rgba(184,169,255,.8)");
      led(b.x + 14, b.y + 18, 4, b.h - 36, "rgba(184,169,255,.55)");
      led(b.x + b.w - 18, b.y + 18, 4, b.h - 36, "rgba(121,220,232,.55)");
      // Boden-Teppich (dezent mit Neon-Reflex)
      ctx.fillStyle = "rgba(184,169,255,.10)";
      ctx.fillRect(1290, 232, 130, 60);
      // Langer LAN-Tisch mit 3 Gaming-Setups (je eigene Akzentfarbe)
      ctx.fillStyle = "#3a2c1c";
      ctx.fillRect(1230, 118, 300, 36);
      ctx.fillStyle = "rgba(255,255,255,.12)";
      ctx.fillRect(1230, 118, 300, 6);
      const setups = [
        { mx: 1250, glow: "rgba(121,220,232,.95)", screen: "#0e2f3a" },  // Cyan
        { mx: 1350, glow: "rgba(184,169,255,.95)", screen: "#231447" },  // Violett
        { mx: 1450, glow: "rgba(255,163,107,.95)", screen: "#3a2414" },  // Orange
      ];
      for (const s of setups) {
        // Monitor mit leuchtendem Screen
        ctx.fillStyle = "#12141c";
        ctx.fillRect(s.mx - 4, 94, 52, 36);
        ctx.save();
        ctx.shadowColor = s.glow;
        ctx.shadowBlur = 10;
        ctx.fillStyle = s.screen;
        ctx.fillRect(s.mx, 98, 44, 28);
        ctx.restore();
        ctx.fillStyle = "rgba(255,255,255,.28)";
        ctx.fillRect(s.mx, 98, 44, 3);
        ctx.fillStyle = "#12141c";
        ctx.fillRect(s.mx + 18, 130, 8, 6);
        // Tastatur + Maus
        ctx.fillStyle = "#1c2030";
        ctx.fillRect(s.mx + 2, 140, 40, 7);
        ctx.fillStyle = "#2a3046";
        ctx.fillRect(s.mx + 46, 141, 7, 5);
        // PC-Tower mit LED-Streifen
        ctx.fillStyle = "#161a26";
        ctx.fillRect(s.mx + 54, 122, 18, 30);
        led(s.mx + 57, 126, 3, 22, s.glow);
        ctx.fillStyle = "#2a3046";
        ctx.fillRect(s.mx + 63, 126, 6, 4); // Lüfter
      }
      // Gaming-Stühle vor den Setups (Sitzplätze pc_1..3)
      for (const sx of [1272, 1372, 1472]) {
        ctx.fillStyle = "#242838";
        wRR(ctx, sx - 16, 174, 32, 28, 7); ctx.fill();
        ctx.fillStyle = "#323a58";
        wRR(ctx, sx - 16, 166, 32, 13, 6); ctx.fill();
        led(sx - 11, 170, 22, 3, "rgba(121,220,232,.6)");
      }
      // Xbox-Ecke: großer TV an der Ostwand, Konsole + Controller im Rack
      ctx.fillStyle = "#101018";
      ctx.fillRect(1452, 224, 114, 66);
      ctx.save();
      ctx.shadowColor = "rgba(121,220,232,.8)";
      ctx.shadowBlur = 12;
      ctx.fillStyle = "#0d3346";
      ctx.fillRect(1458, 230, 102, 54);
      ctx.restore();
      ctx.fillStyle = "rgba(121,220,232,.3)";
      ctx.fillRect(1458, 230, 102, 4);
      ctx.fillStyle = "rgba(255,255,255,.12)";
      ctx.fillText("XBOX", 1509, 262);
      ctx.fillStyle = "#241d14";
      ctx.fillRect(1450, 292, 116, 24);
      ctx.fillStyle = "#15181f";
      ctx.fillRect(1498, 296, 44, 15);
      led(1502, 300, 4, 7, "rgba(90,220,120,.95)");
      ctx.fillStyle = "#1c2030";
      ctx.fillRect(1462, 298, 26, 12);
      ctx.fillStyle = "rgba(90,220,120,.5)";
      ctx.fillRect(1466, 301, 5, 5); ctx.fillRect(1477, 301, 5, 5);
      // Sitzsack vorm Xbox-TV (xbox_1, generisch gezeichnet)
      // Switch-Ecke: TV an der Westwand + Dock auf Lowboard
      ctx.fillStyle = "#101018";
      ctx.fillRect(1194, 246, 72, 48);
      ctx.save();
      ctx.shadowColor = "rgba(255,163,107,.7)";
      ctx.shadowBlur = 10;
      ctx.fillStyle = "#0d2338";
      ctx.fillRect(1199, 251, 62, 38);
      ctx.restore();
      ctx.fillStyle = "rgba(255,255,255,.2)";
      ctx.fillRect(1199, 251, 62, 3);
      ctx.fillStyle = "#241d14";
      ctx.fillRect(1192, 296, 80, 22);
      // Switch-Dock mit Joy-Cons (rot/blau)
      ctx.fillStyle = "#2a2d38";
      ctx.fillRect(1218, 300, 30, 12);
      ctx.fillStyle = "#ff4554";
      ctx.fillRect(1214, 300, 6, 12);
      ctx.fillStyle = "#00c3e5";
      ctx.fillRect(1246, 300, 6, 12);
      // Arcade-Automaten (2 Stück, leuchtende Screens)
      for (const [ax, glow] of [[1230, "rgba(255,93,168,.9)"], [1282, "rgba(255,209,102,.9)"]]) {
        ctx.fillStyle = "#1c1428";
        ctx.fillRect(ax, 396, 34, 50);
        ctx.save();
        ctx.shadowColor = glow;
        ctx.shadowBlur = 10;
        ctx.fillStyle = "#160f22";
        ctx.fillRect(ax + 4, 402, 26, 20);
        ctx.restore();
        ctx.fillStyle = glow.replace(".9", ".28");
        ctx.fillRect(ax + 4, 428, 26, 12);
        ctx.fillStyle = "#3a2c1c";
        ctx.fillRect(ax + 8, 424, 18, 3);
      }
      // Pflanzen in den Ecken
      worldDrawPlant(ctx, 1552, 112);
      worldDrawPlant(ctx, 1204, 112);
      worldDrawPlant(ctx, 1548, 432);
    } else if (zone === "chill") {
      worldDrawPlant(ctx, 120, 850);
      worldDrawPlant(ctx, 460, 610);
      // Lichterkette an der Nordwand
      const fairy = ["rgba(255,209,102,.85)", "rgba(121,220,232,.85)", "rgba(255,141,138,.85)", "rgba(184,169,255,.85)"];
      for (let i = 0; i < 11; i++) {
        ledGlow(106 + i * 30, i % 2 ? 554 : 550, 6, 6, fairy[i % fairy.length]);
      }
      // Wandregal mit Büchern
      ctx.fillStyle = "#4a3524";
      ctx.fillRect(330, 548, 110, 7);
      ["#b04a5a", "#4a7ab0", "#c99b3f", "#5a9b6b", "#8a5ab0", "#c9703f"].forEach((col, i) => {
        ctx.fillStyle = col;
        ctx.fillRect(334 + i * 17, 534, 12, 14);
      });
      // Couchtisch mit Tasse + Buch
      ctx.fillStyle = "#6b4a2c";
      ctx.fillRect(250, 690, 110, 34);
      ctx.fillStyle = "rgba(255,255,255,.12)";
      ctx.fillRect(250, 690, 110, 6);
      ctx.fillStyle = "#e86a8a";
      ctx.fillRect(268, 700, 13, 11);
      ctx.fillStyle = "#f4efe4";
      ctx.fillRect(302, 700, 26, 16);
      ctx.strokeStyle = "#b04a5a";
      ctx.lineWidth = 2;
      ctx.strokeRect(302, 700, 26, 16);
      // Stehlampe mit warmem Schein
      ctx.fillStyle = "#3a2c1c";
      ctx.fillRect(437, 812, 5, 28);
      ctx.fillStyle = "#ffd166";
      wRR(ctx, 425, 800, 30, 16, 6);
      ctx.fill();
      const lg = ctx.createRadialGradient(439, 808, 4, 439, 808, 62);
      lg.addColorStop(0, "rgba(255,209,102,.28)");
      lg.addColorStop(1, "rgba(255,209,102,0)");
      ctx.fillStyle = lg;
      ctx.beginPath();
      ctx.arc(439, 808, 62, 0, Math.PI * 2);
      ctx.fill();
      // Teppich
      ctx.fillStyle = "rgba(255,255,255,.06)";
      ctx.fillRect(200, 700, 180, 60);
      ctx.fillStyle = "rgba(255,209,102,.5)";
      ctx.font = "700 11px 'Hanken Grotesk', sans-serif";
      ctx.fillText("CHILL", 290, 545);
    } else if (zone === "shop") {
      worldDrawPlant(ctx, 595, 560);
      // Gefüllte Regale (bunte Produkte)
      const prodCols = ["#e86a8a", "#ffd166", "#79dce8", "#95d5b2", "#b8a9ff", "#ffa36b"];
      let pi = 0;
      for (const [shx, shy] of [[620, 710], [810, 710], [620, 760], [810, 760]]) {
        for (let i = 0; i < 5; i++) {
          ctx.fillStyle = prodCols[pi++ % prodCols.length];
          ctx.fillRect(shx + 10 + i * 28, shy - 13, 20, 13);
        }
      }
      // Kasse auf der Theke + Schild über der Theke
      ctx.fillStyle = "#1c2030";
      ctx.fillRect(866, 548, 30, 14);
      ctx.fillStyle = "rgba(121,220,232,.5)";
      ctx.fillRect(870, 551, 12, 6);
      ctx.fillStyle = "#243c6e";
      ctx.fillRect(680, 534, 130, 24);
      ctx.fillStyle = "rgba(255,209,102,.85)";
      ctx.font = "700 10px 'Hanken Grotesk', sans-serif";
      ctx.fillText("MINI-MARKT", 745, 546);
      // Korb-Stapel in der Ecke
      for (let i = 0; i < 3; i++) {
        ctx.fillStyle = i % 2 ? "#c9563e" : "#d96b4f";
        ctx.fillRect(598, 826 - i * 11, 26, 11);
      }
    } else if (zone === "cafe") {
      worldDrawPlant(ctx, 1080, 850);
      worldDrawPlant(ctx, 1420, 610);
      // Menütafel an der Nordwand
      ctx.fillStyle = "#2b2318";
      ctx.fillRect(1140, 534, 200, 42);
      ctx.strokeStyle = "#5e4630";
      ctx.lineWidth = 4;
      ctx.strokeRect(1140, 534, 200, 42);
      ctx.strokeStyle = "rgba(255,235,210,.5)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(1154, 548); ctx.lineTo(1258, 548);
      ctx.moveTo(1154, 558); ctx.lineTo(1302, 558);
      ctx.moveTo(1154, 568); ctx.lineTo(1228, 568);
      ctx.stroke();
      // Espressomaschine auf dem Tresen
      ctx.fillStyle = "#8f97a8";
      ctx.fillRect(1118, 560, 42, 24);
      ctx.fillStyle = "#5b6270";
      ctx.fillRect(1118, 578, 42, 6);
      ctx.fillStyle = "#1c2030";
      ctx.fillRect(1126, 566, 10, 6);
      ctx.fillRect(1142, 566, 10, 6);
      ledGlow(1136, 563, 4, 3, "rgba(121,220,232,.9)");
      // Kuchenglocke
      ctx.fillStyle = "rgba(220,235,245,.4)";
      ctx.beginPath();
      ctx.arc(1320, 584, 14, Math.PI, 0);
      ctx.fill();
      ctx.fillStyle = "#8a6238";
      ctx.fillRect(1310, 582, 20, 5);
      ctx.fillStyle = "#e8eef4";
      ctx.beginPath();
      ctx.arc(1320, 568, 2.5, 0, Math.PI * 2);
      ctx.fill();
      // Hängelampen mit warmem Schein über den Tischen
      for (const tx of [1150, 1350]) {
        const cg = ctx.createRadialGradient(tx, 756, 4, tx, 756, 56);
        cg.addColorStop(0, "rgba(255,209,102,.24)");
        cg.addColorStop(1, "rgba(255,209,102,0)");
        ctx.fillStyle = cg;
        ctx.beginPath();
        ctx.arc(tx, 756, 56, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#3a2c1c";
        ctx.fillRect(tx - 2, 740, 4, 12);
        ctx.fillStyle = "#ffd166";
        ctx.beginPath();
        ctx.arc(tx, 756, 6, 0, Math.PI * 2);
        ctx.fill();
      }
      // Tische mit Tellern/Törtchen
      for (const tx of [1150, 1350]) {
        ctx.fillStyle = "#6b4a2c";
        ctx.beginPath(); ctx.arc(tx, 790, 20, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = "#8a6238";
        ctx.beginPath(); ctx.arc(tx, 790, 15, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = "#f4efe4";
        ctx.beginPath(); ctx.arc(tx - 5, 787, 4, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = "#e86a8a";
        ctx.beginPath(); ctx.arc(tx + 6, 794, 3, 0, Math.PI * 2); ctx.fill();
      }
    } else if (zone === "villa") {
      worldDrawPlant(ctx, 675, 430);
      worldDrawPlant(ctx, 1210, 100);
      // Wohnzimmer: Bild an der Wand
      ctx.fillStyle = "#5e4630";
      ctx.fillRect(742, 98, 76, 50);
      ctx.fillStyle = "#79dce8";
      ctx.fillRect(748, 104, 64, 38);
      ctx.fillStyle = "#2b6b6b";
      ctx.beginPath(); ctx.arc(770, 120, 9, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#ffd166";
      ctx.beginPath(); ctx.arc(794, 130, 6, 0, Math.PI * 2); ctx.fill();
      // Stehlampe in der Ecke
      ctx.fillStyle = "#3a2c1c";
      ctx.fillRect(668, 396, 5, 30);
      ctx.fillStyle = "#ffd166";
      wRR(ctx, 657, 386, 26, 14, 6);
      ctx.fill();
      const vg = ctx.createRadialGradient(670, 393, 4, 670, 393, 58);
      vg.addColorStop(0, "rgba(255,209,102,.26)");
      vg.addColorStop(1, "rgba(255,209,102,0)");
      ctx.fillStyle = vg;
      ctx.beginPath();
      ctx.arc(670, 393, 58, 0, Math.PI * 2);
      ctx.fill();
      // Lowboard + TV + Konsole (Wohnzimmer)
      ctx.fillStyle = "#241d14";
      ctx.fillRect(740, 360, 114, 20);
      ctx.fillStyle = "#1a1a22";
      ctx.fillRect(746, 326, 98, 34);
      ctx.save();
      ctx.shadowColor = "rgba(121,220,232,.6)";
      ctx.shadowBlur = 9;
      ctx.fillStyle = "#12283e";
      ctx.fillRect(750, 330, 90, 26);
      ctx.restore();
      ctx.fillStyle = "rgba(121,220,232,.25)";
      ctx.fillRect(750, 330, 90, 5);
      ctx.fillStyle = "#15181f";
      ctx.fillRect(768, 366, 26, 10);
      ctx.fillStyle = "#1c2030";
      ctx.fillRect(806, 366, 20, 9);
      // Studio: LED-Streifen (an der Wand) + Akustik-Paneele
      ledGlow(940, 68, 284, 4, "rgba(184,169,255,.85)");
      for (let i = 0; i < 7; i++) {
        ctx.fillStyle = "#241f33";
        ctx.fillRect(948 + i * 40, 100, 30, 30);
        ctx.strokeStyle = "rgba(184,169,255,.22)";
        ctx.lineWidth = 2;
        ctx.strokeRect(948 + i * 40, 100, 30, 30);
      }
      // Boxen
      ctx.fillStyle = "#1a1a22";
      ctx.fillRect(978, 106, 26, 44);
      ctx.fillRect(1126, 106, 26, 44);
      ctx.fillStyle = "rgba(184,169,255,.4)";
      ctx.fillRect(982, 112, 18, 10);
      ctx.fillRect(1130, 112, 18, 10);
      // Mischpult-Details
      ctx.fillStyle = "#1c1f2b";
      ctx.fillRect(1004, 154, 122, 22);
      for (let i = 0; i < 5; i++) {
        ctx.fillStyle = i % 2 ? "#b8a9ff" : "#79dce8";
        ctx.beginPath();
        ctx.arc(1016 + i * 14, 162, 3, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = "#79dce8";
      for (let i = 0; i < 4; i++) ctx.fillRect(1090 + i * 9, 158, 2, 12);
      // Kopfhörer-Ständer
      ctx.fillStyle = "#3a2c1c";
      ctx.fillRect(1150, 196, 4, 20);
      ctx.strokeStyle = "#1c1f2b";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(1152, 196, 8, Math.PI * 0.9, Math.PI * 2.1);
      ctx.stroke();
      // Noten-Teppich
      ctx.fillStyle = "rgba(180,120,255,.18)";
      ctx.fillRect(1010, 280, 160, 70);
      ctx.fillStyle = "rgba(180,120,255,.6)";
      ctx.font = "700 11px 'Hanken Grotesk', sans-serif";
      ctx.fillText("STUDIO", 1065, 250);
    }
    // Sitzgelegenheiten (außer Parkbänke — die sind draußen)
    for (const s of W.seats) {
      if (s.zone !== zone || s.kind === "bench") continue;
      worldDrawSeat(ctx, s);
    }
    // Türmatte (Ausgang)
    const exitIt = INTERACTABLES.find((it) => it.type === "zone" && it.id.startsWith("exit_") && it.zone === zone);
    if (exitIt) {
      ctx.fillStyle = "rgba(121,220,232,.20)";
      ctx.fillRect(exitIt.x - 36, exitIt.y - 20, 72, 40);
      ctx.strokeStyle = "rgba(121,220,232,.6)"; ctx.lineWidth = 2;
      ctx.strokeRect(exitIt.x - 36, exitIt.y - 20, 72, 40);
      ctx.fillStyle = "rgba(255,255,255,.8)";
      ctx.font = "700 10px 'Hanken Grotesk', sans-serif";
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText("AUSGANG [E]", exitIt.x, exitIt.y);
    }
  }
  // Möbel als Daten (y = Sortierkante): konsistente Shapes, keine Emoji-Deko.
  // Positionen in echten Villa-Räumen (kein Void).
  const WORLD_FURNITURE = []; // Rebuild: Deko kommt in späterer Phase datengetrieben dazu,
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
      // Speicher deckeln: max. 3 gecachte Zonen (Stadt + 2 Innenräume) —
      // spart auf Handys/älteren Geräten einiges an RAM.
      while (worldStaticCache.size > 3) {
        const oldest = worldStaticCache.keys().next().value;
        if (oldest === key) break;
        worldStaticCache.delete(oldest);
      }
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
    // Y-Sort: Spieler/NPCs/Marker nach Unterkante (keine Legacy-Doodads)
    const items = [];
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
      items.push({ y: worldPlayer.y, draw: () => worldDrawCharacter(ctx, { x: worldPlayer.x, y: worldPlayer.y, avatar: me.avatar, name: selfName, color: me.color, banned: worldSelfBanned, self: true, sitting: worldPlayer.sitting, speaking: worldSpeaking.get("local") === true, rankName: myProg?.rankName, rankColor: myProg?.rankColor, zombie: worldSelfZombie }) });
    }
    // Eigene Dimension: nur Spieler derselben Zone zeichnen
    worldRemotes.forEach((m, id) => {
      if (m.zone !== worldPlayer.zone || (m.floor || 0) !== (worldPlayer.floor || 0)) return;
      items.push({ y: m.y, draw: () => worldDrawCharacter(ctx, { x: m.x, y: m.y, avatar: m.avatar, name: m.username, color: m.color, banned: Boolean(m.banned || m.tempBanned), speaking: worldSpeaking.get(id) === true, sitting: Boolean(m.seat), rankName: m.rankName, rankColor: m.rankColor, zombie: Boolean(m.zombie) }) });
    });
    // Boden-Items (droppen/aufheben) — hüpfende Icons mit Glanz
    for (const d of groundItems) {
      if (d.zone !== worldPlayer.zone) continue;
      const bob = WORLD_REDUCED ? 0 : 3 * Math.sin(performance.now() / 300 + d.x);
      items.push({
        y: d.y,
        draw: () => {
          ctx.save();
          ctx.fillStyle = "rgba(255,209,102,.18)";
          ctx.beginPath(); ctx.ellipse(d.x, d.y + 10, 13, 5, 0, 0, Math.PI * 2); ctx.fill();
          ctx.font = "18px serif";
          ctx.textAlign = "center"; ctx.textBaseline = "middle";
          ctx.fillText(ITEM_EMOJI[d.itemId] || "📦", d.x, d.y - 6 + bob);
          ctx.restore();
        },
      });
    }
    // Zombie (nur draußen — er kommt nicht in Häuser)
    if (zombieEnt && worldPlayer.zone === "city") {
      const zx = zombieEnt.x, zy = zombieEnt.y;
      items.push({
        y: zy,
        draw: () => {
          ctx.save();
          ctx.fillStyle = "rgba(110,223,110,.18)";
          ctx.beginPath(); ctx.arc(zx, zy, 26, 0, Math.PI * 2); ctx.fill();
          ctx.beginPath(); ctx.arc(zx, zy, 19, 0, Math.PI * 2);
          ctx.fillStyle = "#142b14"; ctx.fill();
          ctx.lineWidth = 3; ctx.strokeStyle = "#6bdf6b"; ctx.stroke();
          ctx.font = "23px serif";
          ctx.textAlign = "center"; ctx.textBaseline = "middle";
          ctx.fillText("🧟", zx, zy + 1);
          ctx.font = "600 12px 'Hanken Grotesk', sans-serif";
          const tw = ctx.measureText("ZOMBIE").width;
          ctx.fillStyle = "rgba(4,16,31,.85)";
          if (ctx.roundRect) { ctx.beginPath(); ctx.roundRect(zx - tw / 2 - 7, zy - 50, tw + 14, 18, 9); ctx.fill(); }
          else ctx.fillRect(zx - tw / 2 - 7, zy - 50, tw + 14, 18);
          ctx.fillStyle = "#8ef58e";
          ctx.fillText("ZOMBIE", zx, zy - 41);
          ctx.restore();
        },
      });
    }
    // Wegweiser-Pfeil zum aktiven Auftragsziel (über Gebäudetüren, wenn Ziel in anderem Raum)
    if (activeJob && typeof activeJob.targetX === "number" && !worldPlayer.sitting) {
      let tx = activeJob.targetX, ty = activeJob.targetY;
      if (activeJob.zone !== worldPlayer.zone) {
        const door = JOB_DOOR_WAYPOINTS[activeJob.zone];
        if (door) { tx = door.x; ty = door.y; }
      }
      const ddx = tx - worldPlayer.x, ddy = ty - worldPlayer.y;
      const dist = Math.hypot(ddx, ddy);
      if (dist > 46) {
        const ang = Math.atan2(ddy, ddx);
        const bob = WORLD_REDUCED ? 0 : 3 * Math.sin(performance.now() / 280);
        const ax = worldPlayer.x + Math.cos(ang) * (40 + bob);
        const ay = worldPlayer.y + Math.sin(ang) * (40 + bob);
        items.push({
          y: worldPlayer.y + 1,
          draw: () => {
            ctx.save();
            ctx.translate(ax, ay);
            ctx.rotate(ang);
            ctx.fillStyle = "rgba(255,209,102,.95)";
            ctx.beginPath();
            ctx.moveTo(10, 0); ctx.lineTo(-7, -7); ctx.lineTo(-3, 0); ctx.lineTo(-7, 7);
            ctx.closePath();
            ctx.fill();
            ctx.restore();
          },
        });
      }
    }
    items.sort((a, b) => a.y - b.y);
    for (const it of items) it.draw();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    // ===== Stromausfall: dunkle Finsternis mit Lichtkreis (Taschenlampe) =====
    if (blackoutActive) {
      const pScreen = worldToScreen(worldPlayer.x, worldPlayer.y);
      const lightR = (flashOn && flashBattery > 0 ? 170 : 78) * worldCam.zoom;
      const grad = ctx.createRadialGradient(pScreen.x, pScreen.y, lightR * 0.35, pScreen.x, pScreen.y, lightR);
      grad.addColorStop(0, "rgba(3,8,18,0)");
      grad.addColorStop(1, "rgba(3,8,18,.9)");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      if (flashOn && flashBattery > 0) {
        ctx.fillStyle = "rgba(255,235,170,.06)";
        ctx.beginPath(); ctx.arc(pScreen.x, pScreen.y, lightR * 0.6, 0, Math.PI * 2); ctx.fill();
      }
    }
  }
  let worldLoopLast = 0, worldLoopFallback = 0;
  function worldLoop(ts) {
    if (!worldActive) return;
    // Low-End-Geräte: jede zweite Frame auslassen (~30 fps) — halbe Last,
    // Bewegung bleibt flüssig genug (dt verrechnet die Pause automatisch).
    if (LOW_END) {
      worldLoop._skip = !worldLoop._skip;
      if (worldLoop._skip) { worldRAF = requestAnimationFrame(worldLoop); return; }
    }
    worldLoopLast = performance.now();
    const dt = Math.min(0.05, (ts - (worldLoop._t || ts)) / 1000 || 0);
    worldLoop._t = ts;
    const moving = worldApplyInput(dt);
    if (moving) {
      const room = worldRoomAt(worldPlayer.x, worldPlayer.y);
      if (room && room !== worldPlayer.room) {
        worldPlayer.room = room;
        worldNote((ROOM_NAMES[room] || room) + " betreten.");
        worldVoiceUpdate();
      }
      worldEmitMove(false);
      worldStepSound();
    } else {
      stepInit = false; stepAcc = 0;
    }
    updateInteractPrompt();
    worldRemotes.forEach((m) => {
      if (m.tx === undefined) { m.tx = m.x; m.ty = m.y; }
      m.x += (m.tx - m.x) * 0.15;
      m.y += (m.ty - m.y) * 0.15;
    });
    // Zombie fließend zum letzten Server-Punkt bewegen
    if (zombieEnt) {
      if (zombieEnt.tx === undefined) { zombieEnt.tx = zombieEnt.x; zombieEnt.ty = zombieEnt.y; }
      zombieEnt.x += (zombieEnt.tx - zombieEnt.x) * 0.2;
      zombieEnt.y += (zombieEnt.ty - zombieEnt.y) * 0.2;
    }
    // Taschenlampe: Batterie nur im Licht-Modus verbrauchen (100 % ≈ 4 min)
    if (blackoutActive && flashOn) {
      flashBattery = Math.max(0, flashBattery - dt * (100 / 240));
      if (flashBattery <= 0) {
        flashOn = false;
        worldNote("🔦 Die Taschenlampe ist leer!");
      }
      const shown = Math.round(flashBattery);
      if (shown !== worldLoop._lastBattery) {
        worldLoop._lastBattery = shown;
        updateFlashBtn();
      }
    }
    worldLoop._f = (worldLoop._f || 0) + 1;
    if (worldLoop._f % 60 === 0) {
      worldVoiceUpdate(); // Nähe-Voice draußen regelmäßig prüfen
      if (worldHitsSolid(worldPlayer.x, worldPlayer.y)) worldUnstick();
    }
    if (worldLoop._f % 15 === 0) renderHungerBar();
    worldUpdateCamera(dt);
    worldDraw();
    worldUpdateStatus();
    if (worldBubbles.size) worldBubblesFrame();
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
      worldPlayer.zone = WORLD.spawn.zone;
      worldPlayer.floor = WORLD.spawn.floor;
      worldPlayer.room = WORLD.spawn.room;
      worldStarted = true;
    }
    worldClearKeys();
    worldCam.x = worldPlayer.x;
    worldCam.y = worldPlayer.y;
    worldJoinFresh = true;
    showVoiceNoticeOnce();
    // Präsenz unabhängig vom Voice-Modus. Je nach Modus: öffentlicher Voice
    // (Lobby) verbinden ODER Welt-Raum-Voice (verbindet sich selbstständig).
    socket.emit("worldJoin");
    if (voiceMode === "public" && !roomId && !joining) joinVoice();
    socket.emit("cityInfo");
    socket.emit("jobState");
    socket.emit("jobList");
    socket.emit("getEconomy");
    worldEmitMove(true);
    worldLoop._t = 0;
    bindJoystick();
    joyReset();
    if (isTouchDevice()) $("joyZone")?.classList.add("on");
    updateWorldVoiceBtn();
    // Fallback-Ticker: rAF pausiert in verdeckten/hintergrundigen Fenstern —
    // damit Welt-Status, Interact-Prompt und Cache-Rebuilds weiterlaufen.
    if (!worldLoopFallback) {
      worldLoopFallback = setInterval(() => {
        if (!worldActive) return;
        if (performance.now() - worldLoopLast < 400) return; // rAF läuft normal
        worldLoop(performance.now());
      }, 250);
    }
    worldRAF = requestAnimationFrame(worldLoop);
  }
  // Einmal-Hinweis beim ersten Voice-Autojoin (Checkbox = nicht mehr zeigen)
  function showVoiceNoticeOnce() {
    try {
      if (localStorage.getItem("cucuri_voice_notice") === "1") return;
    } catch { return; }
    const m = $("voiceNotice");
    if (m) m.classList.add("active");
  }
  function closeVoiceNotice() {
    try {
      if ($("voiceNoticeHide")?.checked) localStorage.setItem("cucuri_voice_notice", "1");
    } catch {}
    $("voiceNotice")?.classList.remove("active");
  }
  document.getElementById("voiceNoticeOk")?.addEventListener("click", closeVoiceNotice);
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
    let s;
    if (worldFlashMsg && Date.now() < worldFlashUntil) {
      s = worldFlashMsg;
    } else {
      const myRoom = worldPlayer.room;
      const here = Array.from(worldRemotes.values()).filter((m) => m.room === myRoom).map((m) => m.username);
      s = `${worldRoomLabel(myRoom)} • ${here.length + (worldPresent ? 1 : 0)} hier`;
      if (!worldPresent) s += " • 🟡 Verbinde …";
      if (roomId) s += " • 🔊 Öffentlich: Lobby (Welt-Voice aus)";
      else if (voiceMode === "public") s += " • 🔊 Öffentlich: verbinde …";
      else if (stream) s += ` • 🎙 Welt-Voice: ${here.length ? here.join(", ") : "niemand in Hörnähe"}`;
      else s += " • 🎙 Welt-Voice: nur Zuhören (kein Mikro)";
    }
    // PERFORMANZ: DOM nur anfassen, wenn sich der Text wirklich geändert hat
    // (vorher: 60 textContent-Writes pro Sekunde = Layout-Druck → Ruckeln).
    if (el.textContent !== s) el.textContent = s;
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
        worldSelfZombie = Boolean(u.zombie);
        worldPresent = true;
        sawSelf = true;
        return;
      }
      seen.add(u.socketId);
      const old = worldRemotes.get(u.socketId);
      const patch = { tx: u.x, ty: u.y, room: u.room, seat: u.seat, avatar: u.avatar, color: u.color, banned: u.banned, tempBanned: u.tempBanned, username: u.username, zone: u.zone, floor: u.floor || 0, level: u.level, rankName: u.rankName, rankColor: u.rankColor, zombie: Boolean(u.zombie) };
      if (old) Object.assign(old, patch);
      else worldRemotes.set(u.socketId, { username: u.username, x: u.x, y: u.y, ...patch });
    });
    Array.from(worldRemotes.keys()).forEach((id) => { if (!seen.has(id)) { worldRemotes.delete(id); worldPeerClose(id); } });
    if (!sawSelf) worldPresent = false;
    worldVoiceUpdate();
  });

  socket.on("worldJoined", ({ x, y, zone, floor, room }) => {
    if (!worldJoinFresh) return;
    worldJoinFresh = false;
    if (Number.isFinite(x) && Number.isFinite(y)) {
      worldPlayer.x = Math.max(20, Math.min(WORLD.w - 20, x));
      worldPlayer.y = Math.max(20, Math.min(WORLD.h - 20, y));
      if (zone && WORLD_ZONES.includes(zone)) worldPlayer.zone = zone;
      if (Number.isFinite(floor)) worldPlayer.floor = floor;
      worldPlayer.room = room || worldRoomAt(worldPlayer.x, worldPlayer.y, worldPlayer.zone) || worldPlayer.room;
      worldUnstick();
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
      if (m.username === username) return { x: m.x, y: m.y, zone: m.zone };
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
  let myProg = null; // { xp, level, rankName, rankColor, nextLevelXp, nextRank }
  let activeJob = null;
  let jobListCache = null;
  let leaderboardCache = null;
  let cityCache = null;
  const completedBuildings = new Set();
  function updateCoinPill(flash) {
    const el = $("coinPill");
    if (!el) return;
    const render = (prefix) => { el.textContent = prefix ? `${prefix} 🪙 ${myBalance ?? "–"}` : `🪙 ${myBalance ?? "–"}`; };
    render(null);
    el.classList.remove("hidden");
    if (flash) {
      el.classList.remove("coin-flash");
      void el.offsetWidth;
      render(flash);
      el.classList.add("coin-flash");
      // Nach der kurzen Animation wieder nur den echten Betrag zeigen
      clearTimeout(updateCoinPill._t);
      updateCoinPill._t = setTimeout(() => render(null), 850);
    }
  }
  function updateRankPill(flashLevelUp) {
    const el = $("rankPill");
    if (!el) return;
    if (!myProg) { el.classList.add("hidden"); return; }
    el.textContent = `${RANK_EMOJI[myProg.rankId] || "🎖"} ${myProg.rankName} • Lv ${myProg.level}`;
    el.style.borderColor = myProg.rankColor || "";
    el.classList.remove("hidden");
    if (flashLevelUp) {
      el.classList.remove("coin-flash");
      void el.offsetWidth;
      el.classList.add("coin-flash");
    }
  }
  const RANK_EMOJI = { bronze: "🥉", silber: "🥈", gold: "🥇", platin: "💠", diamant: "💎", divo: "👑" };
  socket.on("xpUpdate", (prog) => {
    if (!prog) return;
    const wasLevel = myProg?.level || null;
    myProg = prog;
    updateRankPill(prog.leveledUp);
    if (prog.leveledUp && wasLevel) {
      worldNote(`Level ${prog.level} erreicht! ${RANK_EMOJI[prog.rankId] || ""} ${prog.rankName}`);
      playSound("ui/success");
    }
    // Offene Job-Liste + Profil aktuell halten
    if ($("jobModal")?.classList.contains("active")) socket.emit("jobList");
    if (currentProfile === activeUser()) socket.emit("getProfile", { username: currentProfile });
  });
  socket.on("economyData", (data) => {
    if (!data) return;
    const old = myBalance;
    myBalance = data.balance ?? 0;
    myInventory = Array.isArray(data.inventory) ? data.inventory : [];
    updateCoinPill(typeof old === "number" && myBalance > old ? `+${myBalance - old}` : typeof old === "number" && myBalance < old ? `-${old - myBalance}` : null);
    renderWallet();
  });
  socket.on("jobListData", (data) => {
    if (!data) return;
    jobListCache = data;
    activeJob = data.activeJob || activeJob;
    syncJobInteractable();
    if ($("jobModal")?.classList.contains("active")) renderJobModal();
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
    if (data && data.completed) {
      worldNote(`Auftrag erledigt! +${data.completed.reward} 🪙 +${data.completed.xp} XP`);
      playSound("world/job_complete");
    }
    syncJobInteractable();
    renderJobPanel();
    if ($("jobModal")?.classList.contains("active")) renderJobModal();
  });
  // Abgabepunkt des aktiven Jobs als dynamisches Interactable synchron halten
  function syncJobInteractable() {
    const idx = dynamicInteractables.findIndex((it) => it.type === "dropoff");
    if (idx >= 0) dynamicInteractables.splice(idx, 1);
    if (activeJob && typeof activeJob.targetX === "number") {
      dynamicInteractables.push({
        id: "job_dropoff",
        type: "dropoff",
        spotId: activeJob.spotId,
        x: activeJob.targetX,
        y: activeJob.targetY,
        range: 90,
        zone: activeJob.zone,
      });
    }
  }
  socket.on("leaderboardData", (data) => {
    leaderboardCache = (data && data.list) || [];
    renderCity();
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
  // Gebäude aus City-State übernehmen: Türen/Interactables freischalten + Neuzeichnen.
  let __cityApplyCount = 0, __cityApplyLast = null;
  function applyCityBuildings(ids) {
    __cityApplyCount++;
    __cityApplyLast = { ids: [...(ids || [])], at: Date.now(), cacheBefore: [...worldStaticCache.keys()] };
    let changed = false;
    for (const id of ids || []) {
      if (id === "cafe" && !completedBuildings.has("cafe")) {
        completedBuildings.add("cafe");
        changed = true;
        worldNote("Café eröffnet! Der Eingang ist frei. 🎉");
      }
    }
    if (changed) {
      worldStaticCache.delete("city_0");
      worldStaticCache.delete("cafe_0");
    }
  }
  function renderWallet() {
    const bal = $("walletBalance");
    if (bal) {
      const h = Math.round(hungerNow());
      bal.textContent = `Kontostand: ${myBalance ?? 0} 🪙 • Hunger: ${h}%`;
    }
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
      n.textContent = `${ITEM_EMOJI[it.id] || "📦"} ${it.name || it.id} × ${it.qty || 0}`;
      row.appendChild(n);
      const actions = document.createElement("span");
      actions.className = "wallet-actions";
      const restore = EDIBLE_CLIENT[it.id];
      if (restore) {
        const eat = document.createElement("button");
        eat.type = "button";
        eat.className = "wallet-eat";
        eat.textContent = `Essen (+${restore})`;
        eat.title = "Füllt deinen Hunger-Balken";
        eat.addEventListener("click", () => socket.emit("eatItem", { itemId: it.id }));
        actions.appendChild(eat);
      }
      const drop = document.createElement("button");
      drop.type = "button";
      drop.textContent = "1 ablegen";
      drop.title = "Item auf den Boden legen — andere können es aufheben";
      drop.addEventListener("click", () => socket.emit("itemDrop", { itemId: it.id, qty: 1 }));
      actions.appendChild(drop);
      row.appendChild(actions);
      list.appendChild(row);
    });
    const hint = document.createElement("p");
    hint.className = "wallet-empty";
    hint.textContent = "Tipp: „1 ablegen“ legt den Gegenstand vor dir ab (PC: Taste Q) — jeder in der Nähe kann ihn mit E aufheben.";
    list.appendChild(hint);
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
      n.textContent = `${item.name}: ${item.price} 🪙`;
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
    h.textContent = "Job-Terminal";
    body.appendChild(h);
    if (myProg) {
      const p = document.createElement("p");
      p.className = "job-prog";
      p.textContent = `${RANK_EMOJI[myProg.rankId] || "🎖"} ${myProg.rankName} • Level ${myProg.level} • ${myProg.xp} XP`;
      body.appendChild(p);
    }
    if (activeJob) {
      const box = document.createElement("div");
      box.className = "job-row job-row--active";
      const progress = (activeJob.need || 1) > 1 ? ` (${activeJob.done || 0}/${activeJob.need})` : "";
      const t = document.createElement("strong");
      t.textContent = `📦 ${activeJob.name}${progress} → ${activeJob.targetLabel}`;
      const d = document.createElement("span");
      d.textContent = (activeJob.need || 1) > 1
        ? `Paket ${activeJob.done || 0}/${activeJob.need} abgegeben — Belohnung am Ende: ${activeJob.reward} 🪙 + ${activeJob.xp} XP`
        : `Belohnung: ${activeJob.reward} 🪙 + ${activeJob.xp} XP`;
      const abort = document.createElement("button");
      abort.type = "button";
      abort.textContent = "Abbrechen";
      abort.addEventListener("click", () => socket.emit("jobAbandon"));
      box.appendChild(t);
      box.appendChild(d);
      box.appendChild(abort);
      body.appendChild(box);
    }
    const jobs = (jobListCache && jobListCache.jobs) || [];
    if (!jobs.length) {
      const p = document.createElement("p");
      p.className = "wallet-empty";
      p.textContent = "Lade Aufträge …";
      body.appendChild(p);
    }
    for (const job of jobs) {
      const locked = job.locked || job.needsBuildingBlocked;
      const box = document.createElement("div");
      box.className = "job-row" + (locked ? " is-locked" : "");
      const t = document.createElement("strong");
      t.textContent = job.name;
      const d = document.createElement("span");
      d.textContent = job.locked
        ? `🔒 Rang ${job.minRankName} (Level ${job.minLevel}) nötig`
        : job.needsBuildingBlocked
          ? `🔒 Erst verfügbar, wenn das ${job.needsBuildingName} gebaut ist`
          : job.desc;
      const r = document.createElement("span");
      r.className = "job-reward";
      r.textContent = `${job.reward} 🪙 + ${job.xp} XP`;
      box.appendChild(t);
      box.appendChild(d);
      box.appendChild(r);
      if (!locked && !activeJob) {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = "Starten";
        b.addEventListener("click", () => socket.emit("jobStart", { jobId: job.id }));
        box.appendChild(b);
      }
      body.appendChild(box);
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
    t.textContent = "📦 " + (activeJob.name || "Auftrag");
    const progress = (activeJob.need || 1) > 1 ? ` ${activeJob.done || 0}/${activeJob.need}` : "";
    const d = document.createElement("span");
    d.textContent = `${progress} Ziel: ${activeJob.targetLabel} (Belohnung: ${activeJob.reward} 🪙 +${activeJob.xp || 0} XP)`;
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
    renderLeaderboard();
  }
  function renderLeaderboard() {
    const box = $("cityLeader");
    if (!box) return;
    box.innerHTML = "";
    const list = leaderboardCache || [];
    if (!list.length) {
      const p = document.createElement("p");
      p.className = "wallet-empty";
      p.textContent = "Lade Rangliste …";
      box.appendChild(p);
      return;
    }
    list.forEach((u, i) => {
      const row = document.createElement("div");
      row.className = "leaderboard-row" + (u.username === activeUser() ? " is-me" : "");
      const pos = document.createElement("span");
      pos.className = "leaderboard-pos";
      pos.textContent = `${i + 1}.`;
      const av = document.createElement("span");
      av.textContent = u.avatar || "👤";
      const nm = document.createElement("span");
      nm.className = "leaderboard-name";
      nm.textContent = u.username;
      if (u.color) nm.style.color = u.color;
      const rank = document.createElement("span");
      rank.className = "leaderboard-rank";
      rank.textContent = `${RANK_EMOJI[u.rankId] || "🎖"} ${u.rankName} • Lv ${u.level}`;
      rank.style.color = u.rankColor || "";
      const xp = document.createElement("span");
      xp.className = "leaderboard-xp";
      xp.textContent = `${u.xp} XP`;
      row.append(pos, av, nm, rank, xp);
      box.appendChild(row);
    });
  }
  // Job-Zielmarker (pulsierend) — nur in der Zone des Ziels sichtbar.
  function drawJobMarker(ctx) {
    if (!activeJob || typeof activeJob.targetX !== "number") return;
    if (activeJob.zone !== worldPlayer.zone) return;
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
      // Eigene Dimension: Bubbles aus fremden Zonen ausblenden
      if (!a || (a.zone && a.zone !== worldPlayer.zone)) { rec.col.style.display = "none"; return; }
      const s = worldToScreen(a.x, a.y - 52);
      if (s.x < -160 || s.y < -60 || s.x > view.w + 160 || s.y > view.h + 60) {
        rec.col.style.display = "none";
        return;
      }
      rec.col.style.display = "";
      rec.col.style.transform = `translate(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px) translate(-50%,-100%)`;
    });
  }

  // ===== Welt: Raum-/Nähe-Voice + Welt/Öffentlich-Modus =====
  // Welt-Modus: im selben Raum (draußen zusätzlich in Distanznähe) verbunden.
  // Öffentlich-Modus: World-Peers zu, stattdessen Lobby-Voice (joinVoice).
  const worldPeers = new Map();
  const PROX_NEAR = 260; // verbinden ab dieser Distanz (nur draußen)
  const PROX_FAR = 330;  // Hysterese: erst darüber wieder trennen
  function worldPeerClose(id) {
    worldPeers.get(id)?.close();
    worldPeers.delete(id);
    stopSpeakingMonitor(id);
    document.querySelector(`audio[data-world-peer="${id}"]`)?.remove();
  }
  function worldPeerCloseAll() { Array.from(worldPeers.keys()).forEach(worldPeerClose); }
  // Welt-Voice aktiv = Welt offen + Welt-Modus + kein öffentlicher Raum.
  // Mikro optional: ohne Mikro wird eine receive-only-Spur verhandelt (Zuhören).
  function worldCanListen() { return worldActive && voiceMode === "world" && !roomId; }
  // Soll ich mit dem Remote verbunden sein? Draußen mit Nähe-Radius + Hysterese.
  function worldPeerWanted(id, m) {
    if (!m || m.room !== worldPlayer.room) return false;
    if (worldPlayer.room !== "city") return true; // drinnen: ganzer Raum
    const d = Math.hypot(m.x - worldPlayer.x, m.y - worldPlayer.y);
    return worldPeers.has(id) ? d <= PROX_FAR : d <= PROX_NEAR;
  }
  function worldMakePeer(id) {
    const peer = new RTCPeerConnection(rtcConfig);
    if (stream && stream.getAudioTracks().length) stream.getTracks().forEach((t) => peer.addTrack(t, stream));
    else peer.addTransceiver("audio", { direction: "recvonly" }); // nur Zuhören
    peer.onicecandidate = ({ candidate }) => candidate && socket.emit("worldIce", { targetId: id, candidate });
    peer.onconnectionstatechange = () => { if (peer.connectionState === "failed") worldPeerClose(id); };
    peer.ontrack = ({ streams }) => {
      let audio = document.querySelector(`audio[data-world-peer="${id}"]`);
      if (!audio) { audio = document.createElement("audio"); audio.autoplay = true; audio.playsInline = true; audio.dataset.worldPeer = id; document.body.appendChild(audio); }
      audio.srcObject = streams[0];
      startSpeakingMonitor(streams[0], id);
    };
    worldPeers.set(id, peer);
    return peer;
  }
  function worldVoiceUpdate() {
    if (!worldCanListen()) { worldPeerCloseAll(); return; }
    worldPeers.forEach((_, id) => {
      if (!worldPeerWanted(id, worldRemotes.get(id))) worldPeerClose(id);
    });
    worldRemotes.forEach((m, id) => {
      if (!worldPeerWanted(id, m) || worldPeers.has(id)) return;
      // Glare-Schutz: deterministic initiator — der kleinere socket.id bietet an,
      // die andere Seite wartet auf worldOffer und antwortet.
      if (id > socket.id) return;
      try {
        const peer = worldMakePeer(id);
        peer.createOffer()
          .then((offer) => peer.setLocalDescription(offer))
          .then(() => socket.emit("worldOffer", { targetId: id, offer: peer.localDescription }))
          .catch(() => worldPeerClose(id));
      } catch { worldPeerClose(id); }
    });
  }
  socket.on("worldOffer", async ({ fromId, offer }) => {
    if (!worldCanListen()) return;
    const m = worldRemotes.get(fromId);
    if (!m || !worldPeerWanted(fromId, m)) return;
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
  // ===== Voice-Modus-Wechsel (Welt <-> Öffentlich) =====
  function updateWorldVoiceBtn() {
    const b = $("worldVoiceBtn");
    if (!b) return;
    const on = voiceMode === "world";
    b.textContent = on ? "🎙 Welt-Voice: An" : "🔊 Öffentlich: Lobby";
    b.classList.toggle("is-off", !on);
    b.title = on
      ? "Welt-Voice ausschalten → du landest im öffentlichen Voice (Lobby)"
      : "Welt-Voice einschalten → nur dein Raum/Umgebung hört dich";
  }
  function saveVoiceMode() {
    try { localStorage.setItem("cucuri_voice_mode", voiceMode); } catch {}
  }
  function setVoiceMode(mode) {
    if (mode !== "world" && mode !== "public") return;
    if (mode === voiceMode && (mode === "world" || roomId)) return;
    voiceMode = mode;
    saveVoiceMode();
    updateWorldVoiceBtn();
    if (mode === "public") {
      worldPeerCloseAll();
      if (!roomId && !joining) joinVoice();
      worldNote("Welt-Voice aus — du bist jetzt im öffentlichen Voice (Lobby).");
    } else {
      if (roomId) { playSound("voice/leave"); leaveVoice(); }
      else worldVoiceUpdate();
      worldNote("Welt-Voice an — dein Raum hört dich.");
    }
  }
  $("worldVoiceBtn")?.addEventListener("click", () => {
    playSound("ui/click");
    setVoiceMode(voiceMode === "world" ? "public" : "world");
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
    // Öffentlicher Voice = Welt-Voice aus (ein Modus aktiv zur Zeit).
    voiceMode = "public";
    saveVoiceMode();
    updateWorldVoiceBtn();
    worldPeerCloseAll();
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
  socket.on("voicePeers", async (ids) => { setVoiceStatus(listenOnly ? "Mit der Lobby verbunden (nur Zuhören)" : "Mit der Lobby verbunden", true); updateVoiceButtons(); if (!voiceJoinPlayed) { voiceJoinPlayed = true; playSound("voice/join"); } for (const id of ids) { const peer = peerFor(id); peers.set(id, peer); const offer = await peer.createOffer(); await peer.setLocalDescription(offer); socket.emit("offer", { targetId: id, offer }); } });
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
    // In Welt-Voice gibt es keinen Server-Raum: Mute wirkt nur lokal (Track aus).
    if (!stream || (!roomId && !worldActive)) return;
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
    const button = event.target.closest(".voice-panel .voice-action");
    if (!button || button.disabled) return;
    if (button.classList.contains("voice-action--primary")) joinVoice();
    else if (button.classList.contains("voice-action--danger")) { if (roomId) playSound("voice/leave"); leaveVoice(); }
    else toggleMute();
  });
  // Tastenkürzel: V = Voice-Modus wechseln (in der Welt) bzw. Lobby beitreten/verlassen,
  // M = stumm/aktiv (nicht beim Tippen)
  document.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const t = event.target;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
    if (!activeUser() || chatContainer?.classList.contains("hidden")) return;
    const key = event.key?.toLowerCase();
    if (key === "v") {
      event.preventDefault();
      if (worldActive) setVoiceMode(voiceMode === "world" ? "public" : "world");
      else if (roomId) { playSound("voice/leave"); leaveVoice(); }
      else joinVoice();
    }
    else if (key === "m") { event.preventDefault(); toggleMute(); }
  });
  // E = interagieren, Q = erstes Item ablegen (nur Welt), R = Inventar (Geldbörse),
  // F = Taschenlampe (nur bei Stromausfall), Escape = Modals schließen / aufstehen.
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
    if (event.code === "KeyR") {
      event.preventDefault();
      socket.emit("getEconomy");
      renderWallet();
      openGameModal("walletModal");
      return;
    }
    if (event.code === "KeyF") {
      event.preventDefault();
      toggleFlash();
      return;
    }
    if (event.code === "KeyQ") {
      if (!worldActive || !myInventory.length) return;
      event.preventDefault();
      const first = myInventory[0];
      socket.emit("itemDrop", { itemId: first.id, qty: 1 });
      worldNote(`${ITEM_EMOJI[first.id] || "📦"} ${ITEM_CATALOG_NAME(first.id)} abgelegt — mit Q kannst du weitere ablegen.`);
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
  // Debug-Hook (Konsole):Live-Zustand der Welt inspizieren.
  window.__worldDebug = () => ({
    zone: worldPlayer.zone,
    floor: worldPlayer.floor,
    room: worldPlayer.room,
    pos: { x: Math.round(worldPlayer.x), y: Math.round(worldPlayer.y) },
    stuck: worldHitsSolid(worldPlayer.x, worldPlayer.y, worldPlayer.zone),
    completed: [...completedBuildings],
    cafeDrawDone: (() => { const b = WORLD.buildings.find((x) => x.id === "cafe"); return !b.needsBuilding || completedBuildings.has(b.needsBuilding); })(),
    cityApply: { count: __cityApplyCount, last: __cityApplyLast },
    cacheKeys: [...worldStaticCache.keys()],
    remotes: worldRemotes.size,
    present: worldPresent,
    voiceMode,
    lowEnd: Boolean(LOW_END),
    cam: { x: Math.round(worldCam.x), y: Math.round(worldCam.y), zoom: Number(worldCam.zoom.toFixed(3)) },
    view: { w: $("worldCanvas").clientWidth, h: $("worldCanvas").clientHeight, bw: $("worldCanvas").width, bh: $("worldCanvas").height },
  });
  // Debug-Teleport (Konsole): Innenräume schnell prüfen. Der Server validiert
  // Zone/Room ohnehin; Jobs werden serverseitig gegen echte Präsenz geprüft.
  window.__worldTp = (x, y, zone) => {
    worldPlayer.x = x;
    worldPlayer.y = y;
    if (zone && WORLD.bounds[zone]) worldPlayer.zone = zone;
    worldPlayer.room = worldRoomAt(x, y, worldPlayer.zone) || worldPlayer.room;
    worldCam.x = x;
    worldCam.y = y;
    worldEmitMove(true);
  };
  window.__worldEmit = (ev, data) => socket.emit(ev, data);
});
