function attachScreenShare({ socket, room, iceConfig, showFeedback }) {
  const consent = document.getElementById("screenShareConsent");
  const player = document.getElementById("screenSharePlayer");
  const video = player.querySelector("video");
  const playerStatus = player.querySelector(".screen-player-status");
  const playButton = player.querySelector(".screen-player-play");
  const fullscreen = player.querySelector(".screen-player-fullscreen");
  const report = player.querySelector(".screen-player-report");
  const panels = [...document.querySelectorAll(".screen-share-controls")];
  const peers = new Map();
  const supported = () => window.isSecureContext && typeof navigator.mediaDevices?.getDisplayMedia === "function";
  const canPlay = () => typeof RTCPeerConnection === "function";
  let live, occupied, capture, watching, picking;
  let status = "";
  let audioButton;

  function render() {
    for (const panel of panels) {
      panel.hidden = !room();
      const label = panel.querySelector(".screen-live");
      label.hidden = !live;
      label.textContent = live ? `Live · ${live.username}${live.own ? " · " + live.count + (live.count === 1 ? " schaut zu" : " schauen zu") : ""}` : "";
      const toggle = panel.querySelector(".screen-share-toggle");
      toggle.hidden = occupied && !capture && !picking;
      toggle.disabled = Boolean(picking);
      toggle.textContent = picking ? "Freigabe wird geöffnet …" : capture ? "Freigabe beenden" : "Bildschirm teilen";
      toggle.classList.toggle("is-sharing", Boolean(capture));
      const open = panel.querySelector(".screen-share-open");
      open.hidden = !live;
      open.disabled = Boolean(live?.full && !live.own);
      open.textContent = live?.own ? "Vorschau öffnen" : live?.full ? "Zuschauerplätze belegt" : "Übertragung öffnen";
      const message = panel.querySelector(".screen-share-status");
      message.textContent = status;
      message.hidden = !status;
    }
  }
  function message(text) { status = text; render(); }
  function showPlayer(title, preview) {
    player.querySelector("h2").textContent = title;
    playerStatus.textContent = preview ? "Lokale Vorschau · stumm" : "Bildschirmverbindung wird aufgebaut …";
    report.hidden = preview;
    fullscreen.hidden = !(video.requestFullscreen || video.webkitEnterFullscreen);
    playButton.hidden = true;
    audioButton.hidden = true;
    audioButton.textContent = "Systemaudio einschalten";
    video.muted = true;
    if (!player.open) player.showModal();
  }
  function hidePlayer() {
    if (document.fullscreenElement === video) document.exitFullscreen().catch(() => {});
    if (video.webkitDisplayingFullscreen) video.webkitExitFullscreen?.();
    video.pause();
    video.srcObject = null;
    if (player.open) player.close();
  }
  function closePeer(entry) {
    clearTimeout(entry.connectionTimer);
    clearTimeout(entry.disconnectTimer);
    entry.peer.onicecandidate = entry.peer.onconnectionstatechange = entry.peer.ontrack = null;
    entry.peer.close();
    if (!entry.sending) entry.media.getTracks().forEach((track) => track.stop());
    entry.candidates.length = 0;
  }
  function stopCapture(notify = true) {
    const current = capture;
    capture = null;
    picking = null;
    if (consent.open) consent.close();
    if (!current) { render(); return; }
    if (notify && socket.connected) socket.emit("screenStop", { captureId: current.captureId });
    current.video.removeEventListener("ended", current.ended);
    current.media.getTracks().forEach((track) => track.stop());
    for (const entry of peers.values()) closePeer(entry);
    peers.clear();
    hidePlayer();
    render();
  }
  function stopWatching(notify = true) {
    const entry = watching;
    watching = null;
    if (!entry) return;
    if (notify && socket.connected) socket.emit("screenUnwatch", { viewerId: entry.id });
    closePeer(entry);
    hidePlayer();
  }
  function reset() {
    stopCapture(false);
    stopWatching(false);
    live = null;
    occupied = false;
    message("");
  }
  function request(event, data) {
    return new Promise((resolve) => socket.timeout(7000).emit(event, data, (error, response) => {
      resolve(error || !response ? { error: "Der Voice-Raum antwortet gerade nicht." } : response);
    }));
  }
  async function startCapture() {
    if (!room() || occupied || capture || picking || !supported() || !canPlay() || !socket.connected) return;
    const attempt = {};
    const audio = consent.querySelector(".screen-share-audio").checked;
    picking = attempt;
    consent.close();
    message("");
    let media;
    try {
      media = await navigator.mediaDevices.getDisplayMedia({ video: {
        width: { ideal: 1920, max: 1920 }, height: { ideal: 1080, max: 1080 }, frameRate: { ideal: 30, max: 30 },
      }, audio, systemAudio: audio ? "include" : "exclude", selfBrowserSurface: "exclude" });
      if (picking !== attempt || !room() || !socket.connected) return;
      const track = media.getVideoTracks()[0];
      if (!track || track.readyState !== "live") throw new Error("NoDisplayTrack");
      if ("contentHint" in track) track.contentHint = "detail";
      const current = {
        captureId: crypto.randomUUID(), media, video: track, ended: () => {
          if (capture !== current) return;
          stopCapture();
          message("Die Bildschirmfreigabe wurde beendet.");
        },
      };
      capture = current;
      picking = null;
      track.addEventListener("ended", current.ended, { once: true });
      const response = await request("screenStart", { captureId: current.captureId });
      if (capture !== current) return;
      if (!response.ok) {
        stopCapture();
        message(response.error);
        return;
      }
      current.id = response.streamId;
      if (audio && !media.getAudioTracks().length) message("Diese Quelle liefert kein Systemaudio.");
      render();
    } catch (error) {
      if (picking !== attempt) return;
      message(["NotAllowedError", "AbortError"].includes(error.name) ? "Die Bildschirmfreigabe wurde abgebrochen oder blockiert." :
        "Der Bildschirm konnte nicht freigegeben werden. Prüfe Browser und Systemberechtigungen.");
    } finally {
      if (picking === attempt) { picking = null; render(); }
      if (media && capture?.media !== media) media.getTracks().forEach((track) => track.stop());
    }
  }

  function currentPeer(entry) { return entry.sending ? peers.get(entry.id) === entry : watching === entry; }
  function signal(entry, type, value) {
    if (currentPeer(entry) && room() && socket.connected) {
      socket.emit("screenSignal", { streamId: entry.streamId, viewerId: entry.id, type, value });
    }
  }
  function dropPeer(entry) {
    if (!currentPeer(entry)) return;
    if (entry.sending) {
      peers.delete(entry.id);
      closePeer(entry);
      if (socket.connected) socket.emit("screenDropViewer", { streamId: entry.streamId, viewerId: entry.id });
      tunePeers();
    } else {
      stopWatching();
      message("Bildschirmverbindung unterbrochen. Öffne die Übertragung erneut.");
    }
  }
  function makePeer(id, streamId, sending) {
    const peer = new RTCPeerConnection(iceConfig());
    const entry = { id, streamId, sending, peer, candidates: [], media: sending ? capture.media : new MediaStream() };
    entry.connectionTimer = setTimeout(() => dropPeer(entry), 15000);
    peer.onicecandidate = ({ candidate }) => {
      if (candidate) signal(entry, "ice", candidate.toJSON());
    };
    peer.onconnectionstatechange = () => {
      clearTimeout(entry.disconnectTimer);
      if (peer.connectionState === "connected") clearTimeout(entry.connectionTimer);
      if (peer.connectionState === "failed") dropPeer(entry);
      if (peer.connectionState === "disconnected") entry.disconnectTimer = setTimeout(() => dropPeer(entry), 5000);
    };
    if (!sending) peer.ontrack = ({ track }) => {
      if (!currentPeer(entry)) return;
      entry.media.addTrack(track);
      if (track.kind === "audio") audioButton.hidden = false;
      if (track.kind === "video") {
        video.srcObject = entry.media;
        playerStatus.textContent = "";
        playVideo();
      }
    };
    return entry;
  }
  function tunePeers() {
    const count = peers.size;
    const maxBitrate = Math.min(2500000, Math.floor(3200000 / Math.max(1, count)));
    for (const entry of peers.values()) {
      entry.tuning = (entry.tuning || Promise.resolve()).then(async () => {
        const sender = entry.videoSender;
        if (!currentPeer(entry) || !sender) return;
        const params = sender.getParameters();
        if (!params.encodings?.length) return;
        Object.assign(params.encodings[0], { maxBitrate, maxFramerate: 30, scaleResolutionDownBy: count > 2 ? 1.5 : 1 });
        await sender.setParameters(params);
      }).catch(() => {});
    }
  }
  function playVideo() {
    const media = video.srcObject;
    video.play().then(() => { if (video.srcObject === media) playButton.hidden = true; })
      .catch(() => { if (player.open && video.srcObject === media) playButton.hidden = false; });
  }
  async function openStream() {
    if (!room() || !live || !socket.connected) return;
    if (live.own && capture) {
      showPlayer("Deine Bildschirmvorschau", true);
      video.srcObject = capture.media;
      playVideo();
      return;
    }
    if (live.own || watching) return;
    if (!canPlay()) return message("Dieser Browser unterstützt keine Bildschirmübertragung.");
    let entry;
    try {
      entry = makePeer(crypto.randomUUID(), live.id, false);
    } catch {
      return message("Die Bildschirmverbindung konnte nicht gestartet werden.");
    }
    watching = entry;
    showPlayer("Bildschirm · " + live.username, false);
    report.disabled = true;
    const response = await request("screenWatch", { streamId: entry.streamId, viewerId: entry.id });
    if (!currentPeer(entry)) return;
    if (!response.ok) { stopWatching(); message(response.error); }
    else report.disabled = false;
  }
  socket.on("screenState", ({ room: updatedRoom, live: sharing, occupied: reserved }) => {
    if (!room() || room() !== updatedRoom) return;
    live = sharing;
    occupied = reserved;
    render();
  });
  socket.on("screenEnded", ({ streamId, reason }) => {
    if (capture?.id !== streamId) return;
    stopCapture(false);
    message(reason || "Die Bildschirmfreigabe wurde beendet.");
  });
  socket.on("screenViewingEnded", ({ viewerId, reason }) => {
    if (watching?.id !== viewerId) return;
    stopWatching(false);
    message(reason || "Die Bildschirmfreigabe wurde beendet.");
  });
  socket.on("screenViewerJoined", async ({ streamId, viewerId }) => {
    if (capture?.id !== streamId || peers.has(viewerId)) return;
    let entry;
    try {
      entry = makePeer(viewerId, streamId, true);
      peers.set(viewerId, entry);
      for (const track of entry.media.getTracks()) {
        const options = { direction: "sendonly", streams: [entry.media] };
        if (track.kind === "video") options.sendEncodings = [{
          maxBitrate: Math.min(2500000, Math.floor(3200000 / peers.size)), maxFramerate: 30,
          scaleResolutionDownBy: peers.size > 2 ? 1.5 : 1,
        }];
        const transceiver = entry.peer.addTransceiver(track, options);
        if (track.kind === "video") entry.videoSender = transceiver.sender;
      }
      await entry.peer.setLocalDescription(await entry.peer.createOffer());
      signal(entry, "offer", entry.peer.localDescription.toJSON());
      tunePeers();
    } catch {
      if (entry) dropPeer(entry);
      else if (socket.connected) socket.emit("screenDropViewer", { streamId, viewerId });
    }
  });
  socket.on("screenViewerLeft", ({ viewerId }) => {
    const entry = peers.get(viewerId);
    if (!entry) return;
    peers.delete(viewerId);
    closePeer(entry);
    tunePeers();
  });
  socket.on("screenSignal", async ({ streamId, viewerId, type, value }) => {
    const entry = peers.get(viewerId) || (watching?.id === viewerId && watching);
    if (!entry || entry.streamId !== streamId) return;
    const { peer } = entry;
    try {
      if (type === "ice") {
        if (peer.remoteDescription) await peer.addIceCandidate(value);
        else if (entry.candidates.length < 48) entry.candidates.push(value);
        return;
      }
      if (type !== (entry.sending ? "answer" : "offer")) return;
      await peer.setRemoteDescription(value);
      for (const queued of entry.candidates.splice(0)) await peer.addIceCandidate(queued);
      if (!entry.sending && currentPeer(entry)) {
        for (const receiver of peer.getTransceivers()) receiver.direction = "recvonly";
        await peer.setLocalDescription(await peer.createAnswer());
        signal(entry, "answer", peer.localDescription.toJSON());
      }
    } catch { dropPeer(entry); }
  });

  consent.querySelector(".screen-consent-confirm").addEventListener("click", startCapture);
  for (const panel of panels) {
    panel.querySelector(".screen-share-toggle").addEventListener("click", () => {
      if (capture) { stopCapture(); return; }
      if (!supported() || !canPlay()) return message("Dieser Browser kann keinen Bildschirm teilen. Nutze einen unterstützten Desktop-Browser über HTTPS oder localhost.");
      if (!consent.open) {
        consent.querySelector(".screen-share-audio").checked = false;
        consent.showModal();
      }
    });
    panel.querySelector(".screen-share-open").addEventListener("click", openStream);
  }
  function closePlayer() {
    if (watching) stopWatching();
    else hidePlayer();
  }
  player.addEventListener("cancel", (event) => { event.preventDefault(); closePlayer(); });
  player.querySelector(".screen-player-close").addEventListener("click", closePlayer);
  fullscreen.addEventListener("click", async () => {
    try {
      if (video.requestFullscreen) await video.requestFullscreen();
      else video.webkitEnterFullscreen();
    } catch { playerStatus.textContent = "Vollbild ist gerade nicht verfügbar."; }
  });
  playButton.addEventListener("click", playVideo);
  audioButton = player.querySelector(".screen-player-audio");
  audioButton.addEventListener("click", () => {
    video.muted = !video.muted;
    audioButton.textContent = video.muted ? "Systemaudio einschalten" : "Systemaudio stummschalten";
    playVideo();
  });
  report.addEventListener("click", async () => {
    const entry = watching;
    if (!entry) return;
    const reason = prompt("Warum möchtest du diese Übertragung melden?")?.trim();
    if (!reason) return;
    const response = await request("screenReport", { streamId: entry.streamId, reason: reason.slice(0, 240) });
    const text = response.ok ? "Meldung an die Moderation gesendet." : response.error;
    if (watching === entry) playerStatus.textContent = text;
    else showFeedback(text);
  });
  window.addEventListener("pagehide", () => { stopCapture(); stopWatching(); });
  return { render, reset };
}
