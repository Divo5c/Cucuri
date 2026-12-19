const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { once } = require("node:events");
const { randomBytes } = require("node:crypto");
const express = require("express");
const socketIo = require("socket.io");
const test = require("node:test");
const WebSocket = require("ws");
const { createStagingGate } = require("../lib/staging-gate");
const { hostedTarget } = require("../lib/fresh-start");

test("9B.4 Online-Staging akzeptiert nur den eigenen Atlas-Namespace und Dienstbenutzer", () => {
  const host = "synthetic.cluster.mongodb.net";
  const uri = (user, database) => new URL("mongodb+srv://" + user + ":test@" + host + "/" + database);
  const staging = uri("cucuri_staging_app", "cucuri_online_staging");
  assert.equal(hostedTarget(staging, host, "staging").database, "cucuri_online_staging");
  assert.throws(() => hostedTarget(staging, host, "production"));
  assert.throws(() => hostedTarget(uri("cucuri_staging_app", "cucuri"), host, "staging"));
  assert.throws(() => hostedTarget(uri("cucuri_prod", "cucuri_online_staging"), host, "staging"));
  assert.throws(() => hostedTarget(staging, "different.cluster.mongodb.net", "staging"));
});

test("9B.3 Staging-Gate sperrt Seiten, API und Socket.IO vor Freigabe", async (t) => {
  const password = randomBytes(24).toString("base64url");
  const app = express();
  const server = createServer(app);
  const allowed = "https://staging.example.invalid";
  const checkOrigin = ({ headers }) => headers.origin === allowed;
  const gate = createStagingGate(password, { originAllowed: checkOrigin, admit: () => true });
  const io = socketIo(server, { allowRequest: (req, cb) => cb(null, Boolean(checkOrigin(req) && gate.expiry(req))) });
  app.use(gate.middleware);
  app.get("/healthz", (_req, res) => res.json({ ready: true }));
  app.get("/api/access", (_req, res) => res.json({ private: true }));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => io.close());
  const origin = "http://127.0.0.1:" + server.address().port;
  const engine = origin + "/socket.io/?EIO=4&transport=polling";
  assert.equal((await fetch(origin + "/healthz")).status, 200);
  assert.equal((await fetch(origin + "/api/access")).status, 401);
  assert.equal((await fetch(engine, { headers: { Origin: allowed } })).status, 403);
  const unlock = (site, value) => fetch(origin + "/__staging_access", {
    method: "POST", redirect: "manual", headers: { Origin: site }, body: new URLSearchParams({ access: value }),
  });
  assert.equal((await unlock("https://elsewhere.invalid", password)).status, 403);
  assert.equal((await unlock(allowed, "wrong")).status, 403);
  const response = await unlock(allowed, password);
  assert.equal(response.status, 303);
  const header = response.headers.get("set-cookie");
  assert.match(header, /HttpOnly; Secure; SameSite=Strict/);
  const cookie = header.split(";")[0];
  assert.equal((await fetch(origin + "/api/access", { headers: { Cookie: cookie } })).status, 200);
  assert.equal((await fetch(engine, { headers: { Cookie: cookie, Origin: allowed } })).status, 200);
  assert.equal((await fetch(engine, { headers: { Cookie: cookie + "a", Origin: allowed } })).status, 403);
  const wsUrl = origin.replace("http:", "ws:") + "/socket.io/?EIO=4&transport=websocket";
  const denied = new WebSocket(wsUrl, { origin: allowed });
  const [, upgradeResponse] = await once(denied, "unexpected-response");
  assert.equal(upgradeResponse.statusCode, 400);
  upgradeResponse.resume();
  const socket = new WebSocket(wsUrl, { origin: allowed, headers: { Cookie: cookie } });
  await once(socket, "open");
  socket.close();
  await once(socket, "close");
});
