const { activeUntil } = require("./community-controls");
const { memberAction, perMinute } = require("./community-rpc");

const ACCOUNT_PAUSE = 5000;
const ACCOUNT_WINDOW = 30_000;
const ROOM_PAUSE = 1550;

function createSoundboard({ io, User, controls, sameMember, voiceRoomsUsers, validSessionFilter, catalog, now = Date.now }) {
  const options = { controls, sameMember, feature: "soundboard", limit: perMinute(36) };
  const preferenceOptions = { ...options, limit: perMinute(90) };
  const recent = new Map(), rooms = new Map();
  let sequence = 0;

  function voice(socket) {
    const { member, voiceRoomId, voiceSoundboard } = socket.data;
    if (!sameMember(socket, member) || member.expiresAt.getTime() <= Date.now() ||
        !voiceSoundboard || !voiceRoomsUsers.get(voiceRoomId)?.has(socket.id)) return null;
    return { member, room: voiceRoomId, policy: voiceSoundboard, version: voiceSoundboard.version };
  }

  function state(socket, cancel = false) {
    const current = voice(socket);
    if (!current) return;
    const { room, version, policy } = current;
    socket.emit("soundboardState", { room, version, now: now(), cancel,
      allowed: !policy.roomDisabled && !policy.userDisabled && !activeUntil(policy.voiceBlockedUntil),
      roomDisabled: policy.roomDisabled === true });
  }

  function moderate(scope, id, enabled) {
    for (const [room, connections] of voiceRoomsUsers) {
      if (scope === "room" && room !== id) continue;
      for (const connection of connections) {
        const socket = io.sockets.sockets.get(connection);
        const current = socket && voice(socket);
        if (!current) continue;
        if (scope === "room") {
          current.policy.roomDisabled = !enabled;
          state(socket, !enabled);
        } else if (current.member.userId === id) {
          current.policy.userDisabled = !enabled;
          state(socket);
        }
        if (!enabled && scope === "user" && rooms.get(room)?.source === id) {
          socket.emit("soundboardStop", { room, version: current.version, sequence: rooms.get(room).sequence });
        }
      }
    }
  }

  function prune(time) {
    for (const [key, history] of recent) if (history.at(-1) <= time - ACCOUNT_WINDOW) recent.delete(key);
    for (const [key, slot] of rooms) if (slot.until <= time) rooms.delete(key);
  }

  function play(socket, { sound }, member) {
    if (!catalog.has(sound)) return { error: "Dieser Sound ist nicht verfügbar." };
    const current = voice(socket);
    if (!current || current.member !== member) return { error: "Tritt einem Voice-Raum bei." };
    const { room, policy } = current;
    if (policy.roomDisabled || policy.userDisabled || activeUntil(policy.voiceBlockedUntil)) {
      return { error: "Das Soundboard ist hier gerade gesperrt." };
    }
    const time = now();
    prune(time);
    const history = (recent.get(member.userId) || []).filter((entry) => entry > time - ACCOUNT_WINDOW);
    const personalUntil = Math.max((history.at(-1) ?? -Infinity) + ACCOUNT_PAUSE,
      history.length >= 5 ? history[0] + ACCOUNT_WINDOW : -Infinity);
    if (personalUntil > time) return { error: "Warte vor dem nächsten Sound.", retryMs: personalUntil - time };
    if (rooms.has(room)) return { error: "Im Raum läuft bereits ein Sound.", retryMs: rooms.get(room).until - time };

    recent.set(member.userId, [...history, time]);
    const slot = { until: time + ROOM_PAUSE, source: member.userId, sequence: ++sequence };
    rooms.set(room, slot);
    const delivered = new Set();
    const candidates = [socket.id, ...voiceRoomsUsers.get(room)];
    for (const id of candidates) {
      const receiver = io.sockets.sockets.get(id);
      const target = receiver && voice(receiver);
      if (!target || target.room !== room || delivered.has(target.member.userId) ||
          receiver.data.blockedIds?.has(member.userId) || socket.data.blockedIds?.has(target.member.userId)) continue;
      delivered.add(target.member.userId);
      receiver.emit("soundboardSound", { sound, room, name: socket.data.voiceUsername, sequence: slot.sequence,
        version: target.version, expiresAt: slot.until });
    }
    return { ok: true, retryMs: ACCOUNT_PAUSE };
  }

  const project = (user) => ({ favorites: (user?.soundboardFavorites || []).filter((id) => catalog.has(id)),
    version: user?.soundboardPreferencesVersion || 0 });
  function preferences(socket, user) {
    socket.emit("soundboardPreferences", project(user));
  }
  function initialize(socket, user) {
    socket.emit("soundboardCatalog", [...catalog.values()].map(({ id, name, category, color, icon }) =>
      ({ id, name, category, color, icon })));
    preferences(socket, user);
  }

  function attach(socket) {
    memberAction(socket, options, "soundboardPlay", (input, member) => play(socket, input, member));
    memberAction(socket, preferenceOptions, "soundboardFavorite", async ({ sound, favorite }, member) => {
      if (!catalog.has(sound) || typeof favorite !== "boolean") return;
      const user = await User.findOneAndUpdate({ _id: member.userId, ...validSessionFilter(member.hash) }, {
        [favorite ? "$addToSet" : "$pull"]: { soundboardFavorites: sound },
        $inc: { soundboardPreferencesVersion: 1 },
      }, { returnDocument: "after", projection: "soundboardFavorites soundboardPreferencesVersion" }).lean();
      if (!user || !sameMember(socket, member)) return;
      for (const peer of io.sockets.sockets.values()) {
        const other = peer.data.member;
        if (other?.userId === member.userId && other.hash === member.hash &&
            other.expiresAt.getTime() > Date.now()) preferences(peer, user);
      }
      return { ok: true, ...project(user) };
    });
  }
  return { attach, moderate, initialize, state };
}
module.exports = { createSoundboard };
