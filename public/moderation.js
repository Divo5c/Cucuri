function attachCommunityModeration({ socket, activeUser, isAdmin }) {
  const feedback = document.getElementById("moderationFeedback");
  const feedbackText = feedback.querySelector("[role=status]");
  const profileButton = document.getElementById("profileBlock");
  const blockedUsers = new Set();
  let currentProfile;
  let feedbackTimer;

  function dismissFeedback() {
    clearTimeout(feedbackTimer);
    feedback.hidden = true;
  }
  feedback.querySelector("button").addEventListener("click", dismissFeedback);
  function show(message) {
    if (feedbackText.textContent !== message) feedbackText.textContent = message;
    feedback.hidden = false;
    clearTimeout(feedbackTimer);
    feedbackTimer = setTimeout(dismissFeedback, 7000);
  }
  function updateProfile() {
    profileButton.classList.toggle("hidden", !currentProfile);
    profileButton.textContent = blockedUsers.has(currentProfile) ? "Blockierung aufheben" : "Chat und Voice blockieren";
  }
  profileButton.addEventListener("click", () => {
    if (activeUser() && currentProfile) socket.emit("setUserBlocked", { username: currentProfile, blocked: !blockedUsers.has(currentProfile) });
  });
  socket.on("blockedUsers", (names) => {
    if (!activeUser()) return;
    blockedUsers.clear();
    for (const name of names) blockedUsers.add(name);
    for (const item of document.querySelectorAll("#messages [data-author]")) item.hidden = blockedUsers.has(item.dataset.author);
    for (const audio of document.querySelectorAll("audio[data-voice-username]")) audio.muted = blockedUsers.has(audio.dataset.voiceUsername);
    updateProfile();
  });
  socket.on("moderationFeedback", (message) => { if (activeUser()) show(message); });
  socket.on("chatSettings", ({ chatLocked, slowSeconds }) => {
    if (activeUser() && !isAdmin() && (chatLocked || slowSeconds)) {
      show(chatLocked ? "Chat durch die Moderation gesperrt." : "Slowmode aktiv: " + slowSeconds + " Sekunden.");
    }
  });
  const username = document.getElementById("regUsername");
  let registrationMode, localDivoClaim = false;
  const updateInvitationField = () => {
    document.getElementById("invitationField").hidden = registrationMode !== "invite" &&
      !(localDivoClaim && username.value.trim() === "Divo");
  };
  username?.addEventListener("input", updateInvitationField);
  function access({ maintenance, registration, localDivoClaim: available }) {
    const adminLogin = new URLSearchParams(location.search).get("access") === "admin";
    if (maintenance && !isAdmin() && !adminLogin) {
      location.replace("/maintenance.html");
      return;
    }
    registrationMode = registration;
    if (typeof available === "boolean") localDivoClaim = available;
    updateInvitationField();
    document.getElementById("registerBtn").disabled = registration === "closed" || maintenance === true;
    document.getElementById("continueAsGuest").hidden = maintenance === true;
    document.getElementById("switchToRegister").hidden = maintenance === true || registration === "closed";
    document.getElementById("guestRegister").hidden = maintenance === true || registration === "closed";
  }
  socket.on("communityAccess", access);
  fetch("/api/access").then((response) => response.ok ? response.json() : null).then((data) => {
    if (data) access(data);
  }).catch(() => {});
  return {
    show,
    reset() {
      blockedUsers.clear();
      currentProfile = undefined;
      updateProfile();
      dismissFeedback();
    },
    blocked: (username) => blockedUsers.has(username),
    profile(username, own) {
      currentProfile = own ? undefined : username;
      updateProfile();
    },
    addReport(row, message) {
      row.hidden = blockedUsers.has(message.username);
      if (!message._id || message.username === activeUser()) return;
      const report = document.createElement("button");
      report.type = "button";
      report.className = "report-message";
      report.textContent = "Melden";
      report.addEventListener("click", () => {
        const reason = prompt("Warum möchtest du diese Nachricht melden?");
        if (reason?.trim()) socket.emit("reportMessage", { messageId: message._id, reason: reason.trim().slice(0, 240) });
      });
      row.querySelector(".msg-header").append(report);
    },
    async openAdmin(inNewTab = false) {
      const session = cucuriSession.load();
      if (!session || !isAdmin()) return;
      const tab = inNewTab ? window.open("about:blank", "_blank") : null;
      if (inNewTab && !tab) {
        show("Das Admin Center konnte nicht in einem neuen Tab geöffnet werden.");
        return;
      }
      if (tab) tab.opener = null;
      try {
        const response = await fetch("/api/admin/open", { method: "POST", headers: { Authorization: "Bearer " + session.token } });
        if (!response.ok) throw new Error();
        (tab || window).location.assign("/admin");
      } catch {
        tab?.close();
        show("Das Admin Center ist gerade nicht erreichbar.");
      }
    },
  };
}

if (document.body.classList.contains("maintenance-page")) {
  const refresh = () => fetch("/api/access").then((response) => response.ok ? response.json() : {}).then(({ maintenance, message, endsAt }) => {
    if (maintenance === false) return location.replace("/");
    document.getElementById("maintenanceMessage").textContent = message || "Wir arbeiten gerade an Cucuri.";
    document.getElementById("maintenanceEnd").textContent = endsAt ? "Voraussichtlich bis " +
      new Intl.DateTimeFormat("de-DE", { dateStyle: "long", timeStyle: "short", timeZone: "Europe/Berlin" }).format(new Date(endsAt)) + " Uhr" : "";
  }).catch(() => {});
  void refresh();
  setInterval(refresh, 15000);
}
