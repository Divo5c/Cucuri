const { randomUUID } = require("node:crypto");

function createScreenShare({ sockets, roomMembers, available, description, candidate, report }) {
  const rooms = new Map();
  const maxViewers = 4;
  const id = (value) => typeof value === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
  const roomOf = (socket) => {
    const room = socket?.data.voiceRoomId;
    return roomMembers.get(room)?.has(socket.id) && available(socket) ? room : undefined;
  };
  const canWatch = (owner, viewer) => roomOf(owner) && roomOf(owner) === roomOf(viewer) &&
    owner.data.userId !== viewer.data.userId &&
    !owner.data.blockedIds?.has(viewer.data.userId) && !viewer.data.blockedIds?.has(owner.data.userId);

  function state(socket, room = roomOf(socket)) {
    if (!room || roomOf(socket) !== room) return;
    const stream = rooms.get(room);
    const visible = stream && (stream.owner === socket || canWatch(stream.owner, socket));
    socket.emit("screenState", { room, live: visible ? {
      id: stream.id, username: stream.username, own: stream.owner === socket,
      count: stream.viewers.size, full: stream.viewers.size >= maxViewers,
    } : null, occupied: Boolean(stream) });
  }
  function publish(room) {
    for (const socketId of roomMembers.get(room) || []) {
      const socket = sockets.get(socketId);
      if (socket) state(socket, room);
    }
  }
  function removeViewer(stream, viewerId, reason = "") {
    const viewer = stream.viewers.get(viewerId);
    if (!viewer) return;
    stream.viewers.delete(viewerId);
    stream.owner.emit("screenViewerLeft", { viewerId });
    viewer.socket.emit("screenViewingEnded", { viewerId, reason });
    publish(stream.room);
  }
  function stop(room, expectedId, reason = "") {
    const stream = rooms.get(room);
    if (!stream || stream.id !== expectedId) return false;
    rooms.delete(room);
    stream.owner.emit("screenEnded", { streamId: stream.id, reason });
    for (const [viewerId, { socket }] of stream.viewers) {
      socket.emit("screenViewingEnded", { viewerId, reason });
    }
    stream.viewers.clear();
    publish(room);
    return true;
  }
  function leave(socket, room) {
    const stream = rooms.get(room);
    if (!stream) return;
    if (stream.owner === socket) stop(room, stream.id);
    else for (const [viewerId, viewer] of stream.viewers) {
      if (viewer.socket === socket) removeViewer(stream, viewerId);
    }
  }
  function refresh(socket) {
    const room = roomOf(socket);
    const stream = rooms.get(room);
    if (!stream) return;
    for (const [viewerId, viewer] of stream.viewers) {
      if (!canWatch(stream.owner, viewer.socket)) removeViewer(stream, viewerId, "Übertragung nicht mehr verfügbar.");
    }
    publish(room);
  }
  function attach(socket) {
    const on = (event, handler) => socket.on(event, (payload, ack) => {
      const reply = typeof ack === "function" ? ack : () => {};
      const room = roomOf(socket);
      if (!room) return reply({ error: "Tritt zuerst einem Voice-Raum bei." });
      handler(payload || {}, room, rooms.get(room), reply);
    });
    on("screenStart", ({ captureId }, room, stream, reply) => {
      if (!id(captureId)) return reply({ error: "Ungültige Freigabe." });
      if (stream) return reply({ error: "In diesem Raum läuft bereits eine Bildschirmfreigabe." });
      const streamId = randomUUID();
      rooms.set(room, { id: streamId, captureId, room, owner: socket, username: socket.data.voiceUsername, viewers: new Map() });
      reply({ ok: true, streamId });
      publish(room);
    });
    on("screenStop", ({ captureId }, room, stream) => {
      if (stream?.owner === socket && stream.captureId === captureId) stop(room, stream.id);
    });
    on("screenWatch", ({ streamId, viewerId }, room, stream, reply) => {
      if (!stream || stream.id !== streamId || !id(viewerId) || !canWatch(stream.owner, socket)) {
        return reply({ error: "Übertragung nicht verfügbar." });
      }
      if (stream.viewers.size >= maxViewers) return reply({ error: "Alle Zuschauerplätze sind belegt." });
      if (stream.viewers.has(viewerId) || [...stream.viewers.values()].some(({ socket: viewer }) =>
        viewer.data.userId === socket.data.userId)) return reply({ error: "Du schaust bereits zu." });
      stream.viewers.set(viewerId, { socket, offer: false, answer: false });
      reply({ ok: true });
      stream.owner.emit("screenViewerJoined", { streamId, viewerId });
      publish(room);
    });
    on("screenUnwatch", ({ viewerId }, _room, stream) => {
      if (stream?.viewers.get(viewerId)?.socket === socket) removeViewer(stream, viewerId);
    });
    on("screenDropViewer", ({ streamId, viewerId }, _room, stream) => {
      if (stream?.id === streamId && stream?.owner === socket) removeViewer(stream, viewerId, "Bildschirmverbindung unterbrochen.");
    });
    on("screenSignal", ({ streamId, viewerId, type, value }, _room, stream) => {
      if (!stream || stream.id !== streamId || !id(viewerId)) return;
      const viewer = stream.viewers.get(viewerId);
      if (!viewer || !canWatch(stream.owner, viewer.socket)) return;
      const sender = stream.owner === socket;
      if (!sender && viewer.socket !== socket) return;
      let signal;
      if (type === "ice") signal = candidate(value);
      else if ((type === "offer" && sender && !viewer.offer) || (type === "answer" && !sender && viewer.offer && !viewer.answer)) {
        signal = description(value, type);
        const media = signal?.sdp.match(/^m=(\S+)/gm) || [];
        if (media.filter((line) => line === "m=video").length !== 1 ||
          media.filter((line) => line === "m=audio").length > 1 ||
          media.some((line) => !["m=video", "m=audio"].includes(line))) return;
        if (signal) viewer[type] = true;
      }
      if (signal) (sender ? viewer.socket : stream.owner).emit("screenSignal", { streamId, viewerId, type, value: signal });
    });
    on("screenReport", ({ streamId, reason }, _room, stream, reply) => {
      if (!stream || stream.id !== streamId || typeof reason !== "string" || !reason.trim() || reason.length > 240 ||
          !canWatch(stream.owner, socket) || ![...stream.viewers.values()].some((viewer) => viewer.socket === socket)) {
        return reply({ error: "Die Übertragung ist für diese Meldung nicht verfügbar." });
      }
      report({ messageId: "screen:" + stream.id, reporter: socket.data.userId, username: stream.username, reason: reason.trim() })
        .then(() => reply({ ok: true }))
        .catch(() => reply({ error: "Meldung konnte nicht gespeichert werden." }));
    });
  }
  return {
    attach, state, leave, refresh, stop,
    live: () => Object.fromEntries([...rooms].map(([room, stream]) => [room, { id: stream.id, username: stream.username }])),
  };
}

module.exports = { createScreenShare };
