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
    method: "POST", redirect: "manual", headers: site === undefined ? {} : { Origin: site },
    body: new URLSearchParams({ access: value }),
  });
  assert.equal((await unlock("https://elsewhere.invalid", password)).status, 403);
  assert.equal((await unlock(undefined, password)).status, 403);
  assert.equal((await unlock("null", password)).status, 403);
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

test("Staging-Anmeldung sendet im nativen Browserformular die eigene Origin", {
  skip: !process.env.CUCURI_TEST_PLAYWRIGHT_PATH && "Playwright konfigurieren",
  timeout: 30000,
}, async (t) => {
  const { chromium } = require(process.env.CUCURI_TEST_PLAYWRIGHT_PATH);
  const password = randomBytes(24).toString("base64url");
  const app = express();
  const server = createServer(app);
  const gate = createStagingGate(password, { originAllowed: ({ headers }) => headers.origin === origin, admit: () => true });
  app.use((_req, res, next) => {
    res.set("Referrer-Policy", "no-referrer");
    next();
  });
  app.use(gate.middleware);
  app.get("/", (_req, res) => res.send("Geschützter Inhalt"));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const origin = "http://127.0.0.1:" + server.address().port;
  const postUrl = origin + "/__staging_access";
  const browser = await chromium.launch({ executablePath: process.env.CUCURI_TEST_BROWSER_EXECUTABLE });
  try {
    const page = await browser.newPage();
    const initial = await page.goto(origin);
    assert.equal(initial.status(), 401);
    const submit = async (value) => {
      await page.getByLabel("Staging-Zugang").fill(value);
      const result = page.waitForResponse((response) => response.url() === postUrl && response.request().method() === "POST");
      await page.getByRole("button", { name: "Weiter" }).click();
      const response = await result;
      assert.equal(await response.request().headerValue("origin"), origin);
      return response;
    };

    const denied = await submit("falsches-testpasswort");
    assert.equal(denied.status(), 403);
    assert.equal(await denied.headerValue("set-cookie"), null);
    assert.equal(await denied.headerValue("referrer-policy"), "same-origin");
    assert.equal(await initial.headerValue("referrer-policy"), "same-origin");

    const privatePage = page.waitForResponse((response) => response.url() === origin + "/" && response.status() === 200);
    const login = await submit(password);
    assert.equal(login.status(), 303);
    assert.match(await login.headerValue("set-cookie"), /HttpOnly; Secure; SameSite=Strict/);
    assert.equal(await (await privatePage).headerValue("referrer-policy"), "no-referrer");
    await page.getByText("Geschützter Inhalt").waitFor();
  } finally { await browser.close(); }
});
