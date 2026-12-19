const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");
const path = require("node:path");
const test = require("node:test");

async function unavailable(t, uri, { expectsLocal }) {
  const source = `
    require("dotenv").config = () => ({ parsed: {} });
    const mongoose = require("mongoose");
    mongoose.connect = () => {
      process.send("connect-called");
      return new Promise(() => {});
    };
    const http = require("node:http").Server.prototype;
    const listen = http.listen;
    http.listen = function (_port, _host, callback) {
      return listen.call(this, 0, "127.0.0.1", () => {
        callback();
        process.send(this.address().port);
      });
    };
    require("./server");
  `;
  const child = spawn(process.execPath, ["-e", source], {
    cwd: path.resolve(__dirname, ".."),
    env: { ...process.env, MONGO_URI: uri, RENDER: "",
      CUCURI_TURN_URLS: "", CUCURI_TURN_SECRET: "" },
    stdio: ["ignore", "ignore", "pipe", "ipc"],
    windowsHide: true,
  });
  const closed = once(child, "exit");
  let errors = "";
  child.stderr.on("data", (chunk) => { errors += chunk; });
  const messages = [];
  child.on("message", (message) => messages.push(message));
  t.after(async () => {
    child.kill();
    await closed;
    assert.equal(errors.replaceAll("\r\n", "\n"), expectsLocal ? "" :
      "MongoDB-Start gesperrt: Lokale Ausführung benötigt eine Loopback-Datenbank.\n");
  });
  const readyPort = new Promise((resolve) => child.on("message", (value) => {
    if (Number.isInteger(value)) resolve(value);
  }));
  const port = await Promise.race([
    readyPort,
    closed.then(() => { throw new Error("Testserver wurde vor dem Healthcheck beendet."); }),
    delay(5000, undefined, { ref: false }).then(() => { throw new Error("Testserver meldete keinen Port."); }),
  ]);
  const health = await fetch("http://127.0.0.1:" + port + "/healthz");
  assert.equal(health.status, 503);
  assert.deepEqual(await health.json(), { ready: false });
  assert.equal(health.headers.get("cache-control"), "no-store");
  assert.equal(messages.includes("connect-called"), expectsLocal);
}

test("Healthcheck bleibt vor der Datenbank-Initialisierung geschlossen", { timeout: 10000 }, async (t) => {
  await unavailable(t, "mongodb://127.0.0.1:1/cucuri_test_readiness", { expectsLocal: true });
});

test("Lokaler Anwendungsstart mit fremder MongoDB-URI ruft den Treiber nicht auf", { timeout: 10000 }, async (t) => {
  await unavailable(t, "mongodb+srv://example.invalid/cucuri_test_readiness", { expectsLocal: false });
});

test("9B.1 Render bricht bei fehlender Admin-ID oder unsicherer Origin vor dem Treiberaufruf ab", { timeout: 10000 }, async () => {
  for (const [adminId, origin, reason] of [
    ["", "https://example.invalid", /benötigt/],
    ["123456789012345678901234", "http://example.invalid", /exakte HTTPS-Origin/],
  ]) {
    const child = spawn(process.execPath, ["-e", `
      require('dotenv').config = () => ({ parsed: {} });
      require('mongoose').connect = () => process.exit(44);
      require('./server');
    `], {
      cwd: path.resolve(__dirname, ".."),
      env: { ...process.env, RENDER: "true", MONGO_URI: "mongodb://127.0.0.1:1/cucuri_test_readiness",
        CUCURI_ADMIN_USER_ID: adminId, CORS_ORIGIN: origin, CUCURI_TURN_URLS: "", CUCURI_TURN_SECRET: "" },
      stdio: ["ignore", "ignore", "pipe"], windowsHide: true,
    });
    let errors = "";
    child.stderr.on("data", (chunk) => { errors += chunk; });
    const [exit] = await once(child, "close");
    assert.equal(exit, 1);
    assert.match(errors, reason);
  }
});
