const assert = require("node:assert/strict");
const { readFile, writeFile } = require("node:fs/promises");
const { randomBytes } = require("node:crypto");
const path = require("node:path");
const io = require(path.join(path.dirname(require.resolve("socket.io")), "../client-dist/socket.io.js"));
const { readTestConfig, atlasOptions, inspect, diagnosis } = require("./atlas-test.cjs");
const { MongoClient, ObjectId } = require("mongoose").mongo;
const { berlinDay, shiftDay } = require("../lib/berlin-calendar");

const origin = "http://127.0.0.1:3002";
const sockets = [];
let step = "initialization";

function expectEvent(socket, event, predicate = () => true) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, receive);
      reject(new Error("atlas-event-timeout"));
    }, 10000);
    function receive(value) {
      if (!predicate(value)) return;
      clearTimeout(timer);
      socket.off(event, receive);
      resolve(value);
    }
    socket.on(event, receive);
  });
}

function request(socket, event, result, data, predicate) {
  const pending = expectEvent(socket, result, predicate);
  socket.emit(event, data);
  return pending;
}

function socket() {
  const connection = io(origin, { transports: ["websocket"], reconnection: false });
  sockets.push(connection);
  return connection;
}

function ack(connection, event, data) {
  return connection.timeout(10000).emitWithAck(event, data);
}

async function login(connection, username, credential, tokenLogin = false) {
  const session = await request(connection, tokenLogin ? "loginWithToken" : "login", "loginSuccess",
    { username, [tokenLogin ? "token" : "password"]: credential });
  assert.equal(session.username, username);
  assert.ok(session.token);
  return session.token;
}

function api(route, token, body, method = body === undefined ? "GET" : "POST") {
  return fetch(origin + route, {
    method, headers: { ...(token && { Authorization: "Bearer " + token }),
      ...(body && { "Content-Type": "application/json" }) },
    ...(body && { body: JSON.stringify(body) }),
  });
}
async function adminAction(token, type, fields) {
  const result = await api("/api/admin/actions", token, { type, ...fields });
  assert.equal(result.status, 200);
  return result.json();
}

async function schema(db, collections) {
  const indexes = [
    ["users", "username_1", (index) => index.unique],
    ["messages", "community_chat_text", (index) => index.weights.msg === 1],
    ["community_invites", "hash_1", (index) => index.unique],
    ["class_calendar_reminders", "event_1_owner_1", (index) => index.unique],
    ["community_notifications", "expiresAt_1", (index) => index.expireAfterSeconds === 0],
    ["admin_audit", "at_1", (index) => index.expireAfterSeconds > 0],
  ];
  assert.ok(collections.length >= 12);
  for (const [collection, name, valid] of indexes) {
    const index = (await db.collection(collection).indexes()).find((value) => value.name === name);
    assert.ok(index && valid(index));
  }
  console.log("Collections: " + collections.length + "; sechs Unique-, Text- und TTL-Indizes geprüft.");
}

async function before(file, db, admin, root) {
  const username = "AtlasTest" + randomBytes(4).toString("hex");
  const password = randomBytes(24).toString("base64url");
  const member = socket();
  step = "invite";
  assert.equal((await (await api("/api/access")).json()).registration, "invite");
  await request(member, "register", "registerError", { username, password });
  const { data: invite } = await adminAction(root, "invite.create");
  await request(member, "register", "registerSuccess", { username, password, invitation: invite.code });
  assert.equal((await db.collection("community_invites").findOne({ _id: new ObjectId(invite.id) })).status, "used");
  await request(socket(), "register", "registerError", { username: username + "X", password, invitation: invite.code });
  const memberToken = await login(member, username, password);
  const record = await db.collection("users").findOne({ username }, { projection: { _id: 1 } });
  const id = String(record._id);
  assert.equal((await api("/api/admin/state", memberToken)).status, 403);
  console.log("Einladung, einmalige Einlösung, Anmeldung und Admin-Abgrenzung geprüft.");

  step = "chat-xp";
  const text = "Synthetischer Atlas-Test " + username;
  const progress = expectEvent(member, "xpUpdate", ({ xp }) => xp >= 3);
  await request(member, "chatMessage", "chatMessage", text, ({ msg }) => msg === text);
  assert.ok((await progress).level >= 1);
  assert.ok(await db.collection("messages").findOne({ username, msg: text }));
  console.log("Chat, Datenbankpersistenz, Chat-XP und Level geprüft.");

  step = "calendar";
  const day = shiftDay(berlinDay.format(new Date()), 1);
  const entry = await ack(member, "calendarSave", { title: "Synthetischer Atlas-Termin", day, allDay: true,
    category: "other", visibility: "private" });
  assert.ok(entry.ok);
  assert.ok((await ack(member, "calendarList", { target: entry.id })).event);
  assert.ok((await ack(admin, "calendarList", { target: entry.id })).error);
  console.log("Privater Kalendertermin und Zugriffsbeschränkung geprüft.");

  step = "games-inbox";
  const { game } = await ack(admin, "gameCreate", { type: "ttt", private: true, title: "Synthetische Atlas-Runde" });
  assert.ok((await ack(admin, "gameInvite", { id: game.id, username })).ok);
  let note;
  for (let attempt = 0; attempt < 8 && !note; attempt++) {
    note = (await ack(member, "notificationList")).rows.find(({ target }) => target === game.id);
    if (!note) await new Promise((resolve) => setTimeout(resolve, 200));
  }
  assert.ok(note);
  assert.ok((await ack(member, "gameJoin", { id: game.id })).game);
  for (const player of [admin, member]) {
    const state = (await ack(player, "gameView", { id: game.id })).game;
    assert.ok((await ack(player, "gameAct", { id: game.id, version: state.version, action: "ready" })).ok);
  }
  let state = (await ack(admin, "gameView", { id: game.id })).game;
  assert.ok((await ack(admin, "gameAct", { id: game.id, version: state.version, action: "start" })).ok);
  state = (await ack(admin, "gameView", { id: game.id })).game;
  assert.ok((await ack(admin, "gameAct", { id: game.id, version: state.version, action: "move", cell: 0 })).ok);
  console.log("Private Multiplayer-Lobby, Inbox-Einladung und serverseitiger Spielzug geprüft.");

  step = "vote";
  const poll = await (await api("/api/jugendwort", memberToken)).json();
  assert.equal(poll.candidates.length, 10);
  const acceptsVotes = poll.published && !poll.closed;
  if (poll.published) {
    assert.equal(Date.parse(poll.closesAt) - Date.parse(poll.opensAt), 7 * 86400000);
  } else {
    assert.equal(poll.closesAt, undefined);
    assert.equal((await api("/api/jugendwort/ballot", memberToken, { candidateId: "skyrr" }, "PUT")).status, 409);
  }
  if (acceptsVotes) {
    assert.equal((await api("/api/jugendwort/ballot", memberToken, { candidateId: "skyrr" }, "PUT")).status, 200);
    const ballot = await (await api("/api/jugendwort/ballot", memberToken)).json();
    assert.equal(ballot.selection, "skyrr");
    assert.equal(ballot.result, undefined);
  }
  assert.equal((await api("/api/jugendwort/ballot")).status, 401);
  console.log("Jugendwort geprüft; geschlossener Status: " + Boolean(poll.closed));

  step = "logout";
  await login(socket(), username, memberToken, true);
  assert.deepEqual(await member.timeout(10000).emitWithAck("logout"), { revoked: true });
  assert.equal((await api("/api/jugendwort", memberToken)).status, 401);
  await writeFile(file, JSON.stringify({ username, id, text, calendar: entry.id, testedBallot: acceptsVotes }), { flag: "wx" });
  console.log("Token-Wiederanmeldung und persistierter Widerruf geprüft.");
}

async function after(file, db, admin, root) {
  step = "restart";
  const { username, id, text, calendar, testedBallot } = JSON.parse(await readFile(file, "utf8"));
  assert.match(username, /^AtlasTest[a-f0-9]{8}$/);
  assert.ok(await db.collection("users").findOne({ _id: new ObjectId(id), username, xp: { $gte: 3 } }));
  const results = await ack(admin, "chatSearch", { term: username });
  assert.ok(results.rows.some((row) => row.text === text));
  assert.ok(await db.collection("class_calendar").findOne({ _id: new ObjectId(calendar), owner: id }));
  if (testedBallot) assert.ok(await db.collection("jugendwort_events").findOne({ ["votes." + id]: "skyrr" }));
  console.log("Nach Prozessneustart Anmeldung, Chat-Suche, XP, Kalender und synthetischer Stimmzustand geprüft.");
  step = "account-erasure";
  await adminAction(root, "user.delete", { id, name: username, confirm: true });
  assert.equal(await db.collection("users").countDocuments({ _id: new ObjectId(id) }), 0);
  assert.equal(await db.collection("messages").countDocuments({ username, msg: text }), 0);
  assert.equal(await db.collection("class_calendar").countDocuments({ owner: id }), 0);
  assert.equal(await db.collection("community_notifications").countDocuments({ recipient: id }), 0);
  assert.equal(await db.collection("jugendwort_events").countDocuments({ ["votes." + id]: { $exists: true } }), 0);
  console.log("Gezielte Kontolöschung für genau das synthetische Testmitglied geprüft.");
}

async function main() {
  const mode = process.argv[2];
  assert.ok(["before", "after"].includes(mode));
  const file = path.resolve(process.argv[3]);
  const report = path.resolve(process.argv[4]);
  const { uri, host } = readTestConfig(file);
  const fixture = JSON.parse(await readFile(path.join(path.dirname(file), "atlas-preview-login.json"), "utf8"));
  assert.equal(fixture.username, "AtlasTestAdmin");
  assert.equal(fixture.host, host);
  const client = new MongoClient(uri, atlasOptions());
  try {
    await client.connect();
    const { db, collections } = await inspect(client);
    assert.ok(await db.collection("atlas_preview_marker").findOne({ _id: "cucuri-atlas-test-9b2", host, syntheticOnly: true }));
    await schema(db, collections);
    step = "admin";
    assert.equal((await api("/healthz")).status, 200);
    const admin = socket();
    const root = await login(admin, fixture.username, fixture.password);
    assert.equal((await api("/api/admin/state", root)).status, 200);
    if (mode === "after") {
      const grant = await api("/api/admin/open", root, undefined, "POST");
      assert.equal(grant.status, 200);
      const cookie = grant.headers.get("set-cookie");
      assert.match(cookie, /^cucuri_atlas_admin_view=/);
      assert.equal((await fetch(origin + "/admin", { headers: { Cookie: cookie.split(";")[0] } })).status, 200);
      assert.equal((await fetch(origin + "/admin", { headers: { Cookie: "cucuri_admin_view=" + root } })).status, 403);
    }
    if (mode === "before") await before(report, db, admin, root);
    else await after(report, db, admin, root);
  } finally {
    sockets.forEach((connection) => connection.disconnect());
    await client.close();
  }
}
main().catch((error) => { console.error("Atlas-Funktionstest (" + step + "): " + diagnosis(error)); process.exitCode = 1; });
