const assert = require("node:assert/strict");
const test = require("node:test");
const { EventEmitter } = require("node:events");
const { createSoundboard } = require("../lib/soundboard");

test("8E.6 Soundboard: rolling 30-second limit and retry after a busy room", async () => {
  const sockets = new Map(), voiceRoomsUsers = new Map();
  let time = Date.now();
  const soundboard = createSoundboard({ io: { sockets: { sockets } }, controls: { get: () => ({ features: {} }) },
    sameMember: (socket, member) => member && socket.data.member === member, voiceRoomsUsers,
    catalog: new Map([["test-bell", { id: "test-bell" }]]), now: () => time });
  function connect(id, userId, room) {
    const socket = new EventEmitter();
    socket.id = id;
    socket.data = { member: { userId, expiresAt: new Date(Date.now() + 60_000) },
      voiceRoomId: room, voiceUsername: userId, voiceSoundboard: { version: 1 } };
    sockets.set(id, socket);
    if (!voiceRoomsUsers.has(room)) voiceRoomsUsers.set(room, new Set());
    voiceRoomsUsers.get(room).add(id);
    soundboard.attach(socket);
    return (sound = "test-bell") => new Promise((resolve) => socket.emit("soundboardPlay", { sound }, resolve));
  }
  const play = connect("sender", "account", "class");
  const tab = connect("tab", "account", "other-room");
  const other = connect("other", "other-account", "class");
  assert.ok((await play()).ok);
  assert.equal((await other()).retryMs, 1550);
  assert.equal((await tab()).retryMs, 5000);
  time += 1550;
  assert.ok((await other()).ok);
  time += 3450;
  for (let count = 0; count < 4; count++, time += 5000) assert.ok((await tab()).ok);
  assert.equal((await play()).retryMs, 5000);
  time += 4999;
  assert.equal((await play()).retryMs, 1);
  time++;
  assert.ok((await play()).ok);
});
