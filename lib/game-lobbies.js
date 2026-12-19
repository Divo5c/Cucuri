const { ObjectId } = require("mongoose").mongo;
const { RULES } = require("./game-rules");
const { blockFilter, activeUntil } = require("./community-controls");
const { isId, trimText } = require("./chat-community");
const { memberAction, perMinute } = require("./community-rpc");
const MAX_LOBBIES = 30;

function createGameLobbies({ User, io, controls, sameMember, accountSockets, notify, now = Date.now }) {
  const lobbies = new Map();
  const options = { controls, sameMember, feature: "games", limit: perMinute(235) };
  const enabled = () => controls.get().features.games !== false;
  const hubChanged = () => io.to("community:members").emit("gameHubChanged");
  const everyone = (lobby) => Array.from(lobby.players.keys());
  const canStart = (lobby) => lobby.phase === "waiting" && lobby.players.size >= 2 &&
    [...lobby.players.values()].every(({ ready }) => ready);
  const publicLobby = (lobby) => ({
    id: lobby.id, type: lobby.type, size: lobby.players.size, capacity: lobby.capacity, private: lobby.private,
    title: lobby.title, phase: lobby.phase,
  });
  const hosts = (id) => [...lobbies.values()].filter((lobby) => lobby.players.has(id));
  const canList = (lobby, id) => lobby.players.has(id) ||
    (lobby.phase === "waiting" && now() - lobby.updated <= 12 * 60_000 && (!lobby.private || lobby.invites.has(id)));
  function view(lobby, id) {
    const players = (lobby.seats || everyone(lobby)).map((key) => {
      const current = lobby.players.get(key);
      const data = current || lobby.participants?.get(key);
      return { name: data.name, avatar: data.avatar, ready: data.ready, you: key === id, host: key === lobby.host,
        again: lobby.again.has(key), connected: Boolean(current && (key === id || current.present)), left: !current };
    });
    const seat = lobby.seats?.indexOf(id) ?? -1;
    return { ...publicLobby(lobby), players, host: lobby.host === id, canStart: lobby.host === id && canStart(lobby),
      match: lobby.match || 0, version: lobby.version, seat,
      settings: lobby.settings, reason: lobby.reason, winnerName: lobby.winnerName, now: now(),
      state: lobby.state && seat >= 0 ? RULES[lobby.type].view(lobby.state, seat, now()) : null };
  }
  function publish(lobby, listChanged = false) {
    lobby.version++;
    lobby.updated = now();
    for (const id of lobby.players.keys()) {
      for (const socket of accountSockets(id)) {
        if (socket.data.member?.expiresAt.getTime() > Date.now()) socket.emit("gameState", view(lobby, id));
      }
    }
    if (listChanged) hubChanged();
  }
  function publishStroke(lobby) {
    lobby.version++;
    lobby.updated = now();
    const data = { id: lobby.id, version: lobby.version, stroke: lobby.state.strokes.at(-1) };
    for (const id of lobby.players.keys()) for (const socket of accountSockets(id)) {
      if (socket.data.member?.expiresAt.getTime() > Date.now()) socket.emit("gameStroke", data);
    }
  }
  function finish(lobby, reason, winner = null) {
    lobby.phase = "finished";
    lobby.reason = reason;
    lobby.winnerName = winner == null ? null : lobby.players.get(lobby.seats?.[winner])?.name;
    if (lobby.state && !lobby.state.result) lobby.state.result = { winner, reason };
  }
  function leave(lobby, id, reason = "Teilnahme beendet.") {
    if (!lobby.players.has(id)) return;
    if (lobby.phase === "playing") {
      const theWinner = lobby.seats.length === 2 ? lobby.seats.findIndex((player) => player !== id) : null;
      finish(lobby, reason, theWinner);
    }
    lobby.players.delete(id);
    lobby.again.delete(id);
    for (const socket of accountSockets(id)) socket.emit("gameLeft", { id: lobby.id, reason });
    if (!lobby.players.size) { lobbies.delete(lobby.id); hubChanged(); return; }
    if (lobby.host === id) lobby.host = everyone(lobby)[0];
    publish(lobby, true);
  }
  function cancel(id, reason = "Das Spiel wurde durch die Moderation beendet.") {
    const lobby = lobbies.get(id);
    if (!lobby) return false;
    finish(lobby, reason);
    publish(lobby, true);
    return true;
  }
  function tick() {
    const time = now();
    for (const lobby of lobbies.values()) {
      if (!enabled() || (lobby.phase !== "playing" && time - lobby.updated > 12 * 60_000) ||
          (lobby.phase === "playing" && time - lobby.updated > 45 * 60_000)) {
        for (const id of lobby.players.keys()) for (const socket of accountSockets(id)) {
          socket.emit("gameLeft", { id: lobby.id, reason: "Die Lobby wurde geschlossen." });
        }
        lobbies.delete(lobby.id);
        hubChanged();
        continue;
      }
      let presenceChanged = false;
      for (const [id, player] of lobby.players) {
        const present = Boolean(accountSockets(id).length);
        if (player.present !== present) { player.present = present; presenceChanged = true; }
        if (present) player.lastSeen = time;
        else if (time - player.lastSeen > 180_000) leave(lobby, id, "Verbindung dauerhaft getrennt.");
      }
      if (presenceChanged && lobbies.has(lobby.id)) {
        const connected = (lobby.seats || everyone(lobby)).map((id) => lobby.players.get(id)?.present === true);
        for (const id of lobby.players.keys()) {
          for (const socket of accountSockets(id)) socket.emit("gamePresence", { id: lobby.id, connected });
        }
      }
      if (lobby.phase !== "playing") continue;
      if (RULES[lobby.type].tick?.(lobby.state, time)) {
        if (lobby.state.result) finish(lobby, lobby.state.result.reason, lobby.state.result.winner);
        publish(lobby, lobby.phase === "finished");
      }
    }
  }
  function start(lobby) {
    lobby.seats = everyone(lobby);
    lobby.participants = new Map([...lobby.players].map(([id, { name, avatar, ready }]) => [id, { name, avatar, ready }]));
    lobby.match = (lobby.match || 0) + 1;
    lobby.state = RULES[lobby.type].start(lobby.settings, lobby.seats.length, now());
    lobby.phase = "playing";
    lobby.reason = "";
    lobby.winnerName = null;
    lobby.again.clear();
    publish(lobby, true);
  }
  async function allowedAccount(id) {
    return User.findOne({ _id: id, ...blockFilter() }, "username avatar blockedUsers chatBlockedUntil").lean();
  }
  function compatible(account, lobby) {
    const id = String(account._id);
    return [...lobby.players].every(([key, player]) => key === id ||
      (!player.blocks.has(id) && !account.blockedUsers?.some((blocked) => String(blocked) === key)));
  }
  function addPlayer(lobby, account) {
    lobby.players.set(String(account._id), {
      name: account.username, avatar: account.avatar, ready: false, present: true, lastSeen: now(), blocks: new Set(account.blockedUsers?.map(String)),
    });
  }
  function updateBlocks(id, blocked) {
    for (const lobby of hosts(id)) {
      const player = lobby.players.get(id);
      player.blocks = new Set(blocked.map(String));
      if (everyone(lobby).some((other) => other !== id && player.blocks.has(other))) leave(lobby, id);
    }
  }
  function invitePreview(id, recipient, blockedIds, key) {
    if (!enabled()) return null;
    const lobby = lobbies.get(id);
    if (!lobby) return { invite: "expired" };
    if (!lobby.invites.has(recipient) || (key && lobby.invites.get(recipient) !== key) ||
        everyone(lobby).some((player) => blockedIds?.has(player) || lobby.players.get(player).blocks.has(recipient))) return null;
    if (lobby.phase !== "waiting" || now() - lobby.updated > 12 * 60_000) return { invite: "expired" };
    return { invite: lobby.players.size < lobby.capacity ? "active" : "full", title: lobby.title,
      gameType: lobby.type, seats: lobby.players.size, capacity: lobby.capacity };
  }
  const unavailableInvite = () => ({ error: "Diese Einladung ist abgelaufen oder die Lobby wurde geschlossen." });
  async function join(socket, member, id, invitation = null) {
    const lobby = lobbies.get(id);
    const recipient = member.userId;
    const inviteOnly = invitation !== null;
    if (!lobby) return inviteOnly ? unavailableInvite() : undefined;
    if (!inviteOnly && lobby.players.has(recipient)) return { game: view(lobby, recipient) };
    const account = await allowedAccount(recipient);
    if (!account || activeUntil(account.chatBlockedUntil) || !sameMember(socket, member) || !enabled() ||
      lobbies.get(id) !== lobby || !compatible(account, lobby)) return inviteOnly ? unavailableInvite() : undefined;
    if (!inviteOnly && lobby.players.has(recipient)) return { game: view(lobby, recipient) };
    if (inviteOnly ? lobby.invites.get(recipient) !== invitation || now() - lobby.updated > 12 * 60_000 : !canList(lobby, recipient)) {
      return inviteOnly ? unavailableInvite() : undefined;
    }
    if (lobby.phase !== "waiting" || lobby.capacity <= lobby.players.size || hosts(recipient).length >= 3) {
      return { error: "Die Lobby ist voll oder bereits gestartet." };
    }
    addPlayer(lobby, account);
    lobby.invites.delete(recipient);
    publish(lobby, true);
    return { game: view(lobby, recipient) };
  }
  async function respondInvite(socket, member, id, action, key) {
    if (!key) return unavailableInvite();
    if (action === "accept") return join(socket, member, id, key);
    const preview = invitePreview(id, member.userId, socket.data.blockedIds, key);
    if (!sameMember(socket, member) || !preview || preview.invite === "expired") return unavailableInvite();
    lobbies.get(id).invites.delete(member.userId);
    for (const active of accountSockets(member.userId)) active.emit("gameHubChanged");
    return { ok: true };
  }
  function attach(socket) {
    const handle = (event, run) => memberAction(socket, options, event, run);
    handle("gameHub", (_input, { userId }) => ({
      rooms: [...lobbies.values()].filter((lobby) => canList(lobby, userId) &&
        !everyone(lobby).some((id) => socket.data.blockedIds?.has(id) || lobby.players.get(id).blocks.has(userId))).map((lobby) => ({
          ...publicLobby(lobby), hostName: lobby.players.get(lobby.host)?.name, own: lobby.players.has(userId),
          invited: lobby.phase === "waiting" && lobby.invites.has(userId),
        })),
    }));
    handle("gameView", ({ id }, member) => {
      const lobby = lobbies.get(id);
      return lobby?.players.has(member.userId) ? { game: view(lobby, member.userId) } : undefined;
    });
    handle("gameCreate", async ({ type, title, private: restricted, seconds = 75, minutes = 0, hints = true }, member) => {
      const name = trimText(title, 45);
      if (!Object.hasOwn(RULES, type) || !name || typeof restricted !== "boolean" ||
          ![0, 5, 10, 15].includes(minutes) || !Number.isInteger(seconds) || seconds < 45 || seconds > 120 || typeof hints !== "boolean") return;
      const account = await allowedAccount(member.userId);
      if (!account || activeUntil(account.chatBlockedUntil) || !sameMember(socket, member) || !enabled()) return;
      if (lobbies.size >= MAX_LOBBIES || hosts(member.userId).length >= 3) return { error: "Das Lobby-Limit ist erreicht." };
      const id = String(new ObjectId());
      const lobby = { id, title: name, type, private: restricted, capacity: type === "drawing" ? 8 : 2,
        phase: "waiting", host: member.userId, players: new Map(), invites: new Map(), again: new Set(),
        version: 0, updated: now(), settings: { seconds, minutes, hints } };
      addPlayer(lobby, account);
      lobbies.set(id, lobby);
      publish(lobby, true);
      return { game: view(lobby, member.userId) };
    });
    handle("gameJoin", ({ id }, member) => join(socket, member, id));
    handle("gameInvite", async ({ id, username }, member) => {
      const lobby = lobbies.get(id);
      if (lobby?.host !== member.userId || lobby.phase !== "waiting" || lobby.invites.size >= 16 ||
          typeof username !== "string" || !/^[\p{L}\p{N}_-]{3,20}$/u.test(username)) return;
      const account = await User.findOne({ username, ...blockFilter() }, "username blockedUsers chatBlockedUntil")
        .collation({ locale: "de", strength: 2 }).lean();
      if (!account || activeUntil(account.chatBlockedUntil) || !sameMember(socket, member) || lobby.host !== member.userId ||
        lobby.phase !== "waiting" || lobby.invites.size >= 16 || lobbies.get(id) !== lobby ||
        !enabled() || now() - lobby.updated > 12 * 60_000 || !compatible(account, lobby)) return;
      const recipient = String(account._id);
      if (lobby.players.has(recipient) || lobby.invites.has(recipient)) return { error: "Bereits eingeladen oder beigetreten." };
      const key = String(new ObjectId());
      lobby.invites.set(recipient, key);
      void notify(recipient, "gameInvite", lobby.id, member.userId, key);
      for (const active of accountSockets(recipient)) active.emit("gameHubChanged");
      return { ok: true };
    });
    handle("gameAct", async ({ id, version, action, ...input }, member) => {
      const lobby = lobbies.get(id);
      if (!lobby?.players.has(member.userId)) return;
      if (action === "leave") { leave(lobby, member.userId); return { ok: true }; }
      if (action === "guess") {
        const account = await allowedAccount(member.userId);
        if (!account || activeUntil(account.chatBlockedUntil) || !sameMember(socket, member) ||
            !lobbies.has(id) || !lobby.players.has(member.userId) || !enabled()) return;
      }
      if (lobby.version !== version) return { error: "Der Spielstand wurde aktualisiert.", game: view(lobby, member.userId) };
      const player = lobby.players.get(member.userId);
      if (action === "ready" && lobby.phase === "waiting") player.ready = !player.ready;
      else if (action === "start" && lobby.host === member.userId && canStart(lobby)) {
        start(lobby);
        return { ok: true };
      } else if (action === "abort" && lobby.host === member.userId) {
        cancel(lobby.id, "Das Spiel wurde durch den Host beendet.");
        return { ok: true };
      } else if (action === "again" && lobby.phase === "finished" && lobby.players.size >= 2) {
        lobby.again.add(member.userId);
        if (everyone(lobby).every((id) => lobby.again.has(id))) {
          start(lobby);
          return { ok: true };
        }
      } else if (lobby.phase === "playing") {
        const rules = RULES[lobby.type];
        const time = now();
        if (rules.tick?.(lobby.state, time)) {
          if (lobby.state.result) finish(lobby, lobby.state.result.reason, lobby.state.result.winner);
          publish(lobby);
          return { error: "Die Zeit ist abgelaufen." };
        }
        const seat = lobby.seats.indexOf(member.userId);
        if (seat < 0 || !rules.action(lobby.state, seat, action, input, time)) return { error: "Dieser Zug ist nicht möglich." };
        if (lobby.type === "drawing" && action === "stroke") {
          publishStroke(lobby);
          return { ok: true };
        }
        if (lobby.state.result) finish(lobby, lobby.state.result.reason, lobby.state.result.winner);
      } else return { error: "Diese Aktion ist gerade nicht möglich." };
      publish(lobby, lobby.phase === "finished");
      return { ok: true };
    });
    handle("gameReport", async ({ id, reason, kind, guess }, member) => {
      const lobby = lobbies.get(id);
      if (lobby?.type !== "drawing" || !lobby.state || !lobby.players.has(member.userId) ||
          !["drawing", "guess"].includes(kind) || !trimText(reason, 240)) return;
      const selected = kind === "guess" && Number.isInteger(guess) ? lobby.state.guesses[guess] : null;
      if (kind === "guess" && !selected) return;
      const reported = lobby.seats[selected ? selected.player : lobby.state.drawer];
      if (reported === member.userId) return;
      const messageId = `game:${id}:${lobby.state.round}:${kind}:${reported}`;
      await controls.reports.updateOne({ messageId, reporter: member.userId }, { $setOnInsert: {
        messageId, reporter: member.userId, roomId: id, username: lobby.players.get(reported)?.name,
        status: "open", at: new Date(), kind: "game", reason: reason.trim(), ...(selected && { excerpt: selected.text }),
      } }, { upsert: true });
      return { ok: true };
    });
  }
  const timer = setInterval(tick, 1000).unref();
  return {
    attach, cancel, updateBlocks, tick, close: () => clearInterval(timer),
    removeMember: (id) => hosts(id).forEach((lobby) => leave(lobby, id, "Teilnahme durch Moderation beendet.")),
    admin: () => [...lobbies.values()].map(publicLobby),
    invitePreview, respondInvite,
  };
}
module.exports = { createGameLobbies };
