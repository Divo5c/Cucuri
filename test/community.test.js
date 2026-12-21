const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const { copyFileSync, mkdtempSync, rmSync, rmdirSync, unlinkSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const test = require("node:test");
const bcrypt = require("bcrypt");
const { MongoClient, ObjectId } = require("mongoose").mongo;
const { resetPhase3Xp } = require("../scripts/reset-phase3-xp");
const { hashToken } = require("../lib/session-security");
const { EVENT_ID } = require("../lib/jugendwort");
const { initializeFreshDatabase, verifyFreshAdmin } = require("../lib/fresh-start");
const { createCommunityControls } = require("../lib/community-controls");
const { writeSyntheticSnapshot, restoreSyntheticSnapshot } = require("../scripts/local-bson-rehearsal.cjs");

const project = path.resolve(__dirname, "..");
const clientBundle = path.join(path.dirname(require.resolve("socket.io")), "../client-dist/socket.io.js");
const io = require(clientBundle);
const testMongo = process.env.CUCURI_TEST_MONGO_URI;
const password = "Cucuri-Synthetic-Account";
const testAdminId = new ObjectId();
// The fake media tests connect browser contexts on one machine without mDNS or a relay.
const loopbackMediaFlags = [
  "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
  "--allow-loopback-in-peer-connection", "--disable-features=WebRtcHideLocalIpsWithMdns",
];
const testRelaySecret = process.env.CUCURI_CI_TURN_SECRET || "";

async function mediaDiagnostics(page) {
  return page.evaluate(async () => Promise.all((window.screenTestPeers || window.testPeers || []).map(async (peer) => {
    const stats = [...(await peer.getStats()).values()];
    return {
      state: peer.connectionState,
      ice: peer.iceConnectionState,
      candidates: stats.filter((entry) => ["local-candidate", "remote-candidate"].includes(entry.type))
        .map(({ type, candidateType }) => [type, candidateType]),
      pairs: stats.filter(({ type }) => type === "candidate-pair").map(({ state, nominated }) => [state, nominated]),
      streams: stats.filter(({ type }) => ["inbound-rtp", "outbound-rtp"].includes(type))
        .map(({ type, kind, packetsReceived, packetsSent }) => ({ type, kind, packetsReceived, packetsSent })),
    };
  })));
}

function makeSoundboardFixture(t) {
  const directory = mkdtempSync(path.join(tmpdir(), "cucuri-soundboard-test-"));
  const clips = [
    ["test-applause", "Testapplaus", "Reaktionen"],
    ["test-bell", "Testglocke", "Effekte"],
    ["test-error", "Testfehler", "Effekte"],
    ["test-cat", "Testkatze", "Memes"],
    ["test-pop", "Test-Pop", "Memes"],
    ["test-retro", "Test-Retro", "Memes"],
    ["test-trumpet", "Testtrompete", "Memes"],
  ].map(([id, name, category]) => ({ id, name, category, file: id + ".wav" }));
  const copied = [];
  t.after(() => {
    for (const filename of copied) unlinkSync(filename);
    rmdirSync(directory);
  });
  for (const clip of clips) {
    const filename = path.join(directory, clip.file);
    copyFileSync(path.join(project, "public", "game-assets", "finish.wav"), filename);
    copied.push(filename);
  }
  return { directory, clips };
}

function receive(socket, name, matches = () => true) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(name, handler);
      reject(new Error(`Keine passende Antwort für ${name}`));
    }, 5000);
    function handler(value) {
      if (!matches(value)) return;
      clearTimeout(timer);
      socket.off(name, handler);
      resolve(value);
    }
    socket.on(name, handler);
  });
}

function request(socket, event, result, data) {
  const response = receive(socket, result);
  socket.emit(event, data);
  return response;
}

function acknowledge(socket, event, data) {
  return new Promise((resolve, reject) => {
    socket.timeout(5000).emit(event, data, (error, value) => error ? reject(error) : resolve(value));
  });
}

async function communityFixture(t, names, options) {
  const uri = isolatedTestUri();
  const mongo = await new MongoClient(uri).connect();
  const db = mongo.db();
  const hash = await bcrypt.hash(password, 4);
  const docs = names.map((username) => ({ username, password: hash, _id: username === "Divo" ? testAdminId : new ObjectId() }));
  await db.collection("users").insertMany(docs);
  const started = await startServer(t, uri, options);
  const origin = started.origin || started;
  t.after(async () => { await db.dropDatabase(); await mongo.close(); });
  const connect = () => {
    const socket = io(origin, { transports: ["websocket"], reconnection: false });
    t.after(() => socket.disconnect());
    return socket;
  };
  const peers = await Promise.all(docs.map(async (doc) => {
    const socket = connect();
    const { session } = await login(socket, doc.username);
    return { doc, socket, token: session.token };
  }));
  return { uri, origin, connect, db, peers, started };
}

test("9B.5 Games-Navigation und synthetische Termine in Monat, Woche und Terminliste", {
  skip: (!testMongo || !process.env.CUCURI_TEST_PLAYWRIGHT_PATH) && "MongoDB und Playwright konfigurieren",
  timeout: 35000,
}, async (t) => {
  const { chromium } = require(process.env.CUCURI_TEST_PLAYWRIGHT_PATH);
  const { berlinDay, shiftDay } = require("../lib/berlin-calendar");
  const { origin, peers: [admin] } = await communityFixture(t, ["Divo"]);
  const today = berlinDay.format(new Date());
  const examples = [
    { title: "[Demo] Lernrunde", day: today, allDay: true, category: "event" },
    { title: "[Demo] Gruppenprojekt", day: today, end: shiftDay(today, 2), allDay: true, category: "organization" },
    { title: "[Demo] Schreibwerkstatt", day: today, time: "15:30", endTime: "16:15", category: "event" },
  ];
  for (const example of examples) {
    assert.ok((await acknowledge(admin.socket, "calendarAdminAction", { action: "publish", confirm: true, ...example })).ok);
  }
  const browser = await chromium.launch({ executablePath: process.env.CUCURI_TEST_BROWSER_EXECUTABLE });
  t.after(() => browser.close());
  const visuals = process.env.CUCURI_9B5_VISUALS;
  for (const width of [1440, 390, 320]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, isMobile: width <= 390,
      hasTouch: width <= 390, reducedMotion: "reduce" });
    const save = async (label) => {
      if (!visuals) return;
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: path.join(visuals, width + "-" + label + ".png"), animations: "disabled" });
    };
    try {
      await page.goto(origin);
      await page.locator("#loginUsername").fill("Divo");
      await page.locator("#loginPassword").fill(password);
      await page.locator("#loginBtn").click();
      const nav = page.getByRole("navigation", { name: "Hauptnavigation" });
      const games = nav.getByRole("link", { name: process.env.CUCURI_BROWSER_BASELINE ? "Spiele" : "Games", exact: true });
      await games.waitFor();
      const readNavStyles = () => nav.locator(":scope > a, #toggleGamesBtn").evaluateAll((buttons) =>
        buttons.map((button) => {
          const css = getComputedStyle(button);
          return { id: button.id, color: css.color, background: css.backgroundColor, border: css.borderTopColor, shadow: css.boxShadow };
        }));
      const assertNavState = async (...active) => {
        await page.mouse.move(1, 880);
        const styles = await readNavStyles();
        const yellow = "rgb(250, 204, 21)";
        assert.deepEqual(styles.filter(({ color }) => color === yellow).map(({ id }) => id), active);
        const expectedNeutral = { color: "rgb(255, 255, 255)", background: "rgba(0, 0, 0, 0)",
          border: "rgba(255, 255, 255, 0.28)", shadow: "none" };
        for (const { id, ...style } of styles) {
          if (!active.includes(id)) assert.deepEqual(style, expectedNeutral, id);
        }
      };
      assert.equal(await page.locator('header a[href="/games"]').count(), 1);
      const bounds = await nav.locator(":scope > a, #toggleGamesBtn").evaluateAll((links) =>
        links.map((link) => link.getBoundingClientRect().toJSON()));
      assert.ok(bounds.every((rect, i) => rect.left >= 0 && rect.right <= width &&
        bounds.slice(0, i).every((other) => other.right <= rect.left || other.bottom <= rect.top)),
      JSON.stringify({ width, bounds }));
      if (!process.env.CUCURI_BROWSER_BASELINE) {
        assert.ok(await nav.evaluate((navigation) => {
          const navBox = navigation.getBoundingClientRect();
          const title = document.querySelector(".chat-title").getBoundingClientRect();
          return navBox.top >= title.bottom || navBox.left >= title.right + 4;
        }));
      }
      if (!process.env.CUCURI_BROWSER_BASELINE) await assertNavState("communityChatHome");
      await save("navigation");
      if (!process.env.CUCURI_BROWSER_BASELINE) {
        const linksTrigger = nav.getByRole("button", { name: "Spielelinks", exact: true });
        const links = page.locator("#gamesMenu");
        assert.equal(await page.locator("#toggleGamesBtn").count(), 1);
        assert.equal(await links.count(), 1);
        assert.equal(await page.locator(".chat-header-actions #toggleGamesBtn").count(), 0);
        await linksTrigger.click();
        await links.waitFor();
        assert.equal(await linksTrigger.getAttribute("aria-expanded"), "true");
        await assertNavState("communityChatHome", "toggleGamesBtn");
        assert.deepEqual(await links.getByRole("link").evaluateAll((items) => items.map((item) => item.getAttribute("href"))), [
          "https://makeitmeme.com/de/", "https://skribbl.io/", "https://agar.io/",
          "https://openguessr.com/multiplayer", "/spiel.html",
        ]);
        assert.ok(await links.evaluate((panel) => {
          const bounds = panel.getBoundingClientRect();
          const trigger = document.getElementById("toggleGamesBtn").getBoundingClientRect();
          return bounds.left >= 0 && bounds.right <= innerWidth && bounds.top >= trigger.bottom && bounds.bottom <= innerHeight;
        }));
        await save("spielelinks");
        await page.keyboard.press("Escape");
        await links.waitFor({ state: "hidden" });
        assert.equal(await linksTrigger.evaluate((button) => button === document.activeElement), true);
        await linksTrigger.click();
        await page.locator(".chat-title").click();
        await links.waitFor({ state: "hidden" });
        assert.equal(await linksTrigger.getAttribute("aria-expanded"), "false");
        await assertNavState("communityChatHome");
        if (width === 1440) {
          const calendarLink = nav.getByRole("link", { name: "Kalender", exact: true });
          for (const item of [calendarLink, games, linksTrigger]) {
            await item.hover();
            assert.equal(await item.evaluate((element) => getComputedStyle(element).backgroundColor), "rgba(250, 204, 21, 0.07)");
          }
          await assertNavState("communityChatHome");
        }
      }
      await games.click();
      await page.getByRole("heading", { name: "Games Hub", exact: true }).waitFor();
      if (!process.env.CUCURI_BROWSER_BASELINE) await assertNavState("communityGames");
      await nav.getByRole("link", { name: "Kalender", exact: true }).click();
      const calendar = page.locator("#calendarPanel");
      if (!process.env.CUCURI_BROWSER_BASELINE) await assertNavState("communityCalendar");
      for (const view of ["Monat", "Woche", process.env.CUCURI_BROWSER_BASELINE ? "Agenda" : "Terminliste"]) {
        await calendar.getByRole("button", { name: view, exact: true }).click();
        await calendar.locator(".calendar-content").getByRole("button", { name: /\[Demo\] Lernrunde/ }).waitFor();
        await save(view.toLowerCase());
      }
    } finally { await page.context().close(); }
  }
});

test("9B.3 Fresh Start, Freigabe und einmaliger 8c-Start über sieben Tage", { skip: !testMongo }, async (t) => {
  const uri = isolatedTestUri();
  const client = await new MongoClient(uri).connect();
  const db = client.db();
  t.after(async () => { await db.dropDatabase(); await client.close(); });
  const rootId = await initializeFreshDatabase(client, db, "production", password);
  assert.ok(await verifyFreshAdmin(db, "production", String(rootId)));
  assert.equal(await verifyFreshAdmin(db, "staging", String(rootId)), false);
  assert.equal(await verifyFreshAdmin(db, "production", String(testAdminId)), false);
  await assert.rejects(initializeFreshDatabase(client, db, "production", password), /leere Datenbank/);
  const startsAt = Date.parse("2027-01-11T17:00:00Z");
  let server = await startServer(t, uri, { pollTime: startsAt, unpublishedPoll: true, adminOverride: rootId });
  const connect = () => {
    const socket = io(server.origin, { transports: ["websocket"], reconnection: false });
    t.after(() => socket.disconnect());
    return socket;
  };
  const admin = connect();
  const root = (await login(admin, "Divo")).session.token;
  const call = (route, token, body, method) => fetch(server.origin + route, {
    method: method || (body ? "POST" : "GET"), headers: {
      ...(token && { Authorization: "Bearer " + token }), ...(body && { "Content-Type": "application/json" }),
    }, ...(body && { body: JSON.stringify(body) }),
  });
  const action = (token, type, fields) => call("/api/admin/actions", token, { type, confirm: true, ...fields });
  assert.equal((await (await call("/api/access")).json()).registration, "closed");
  const member = connect();
  await request(member, "register", "registerError", { username: "Neumitglied", password });
  assert.equal((await action(root, "system.registration", { mode: "approval" })).status, 200);
  await request(member, "register", "registerError", { username: "dIvO", password });
  assert.deepEqual(await request(member, "register", "registerSuccess", { username: "Neumitglied", password }), { pending: true });
  assert.match(await request(member, "login", "loginError", { username: "Neumitglied", password }), /manuelle Freigabe/);
  const account = await db.collection("users").findOne({ username: "Neumitglied" });
  assert.equal(account.authTokenHash, undefined);
  assert.equal((await action(root, "user.approve", { id: String(account._id) })).status, 200);
  assert.equal((await action(root, "user.approve", { id: String(account._id) })).status, 400);
  const approved = await login(member, "Neumitglied");
  const memberToken = approved.session.token;
  assert.equal(approved.progress.level, 1);
  const before = await (await call("/api/jugendwort", memberToken)).json();
  assert.equal(before.published, false);
  assert.equal(before.closesAt, undefined);
  assert.equal(before.candidates.length, 10);
  const vote = (candidateId) => call("/api/jugendwort/ballot", memberToken, { candidateId }, "PUT");
  assert.equal((await vote("trei")).status, 409);
  assert.equal((await action(memberToken, "poll.startClassVote")).status, 403);
  const launch = await Promise.all([action(root, "poll.startClassVote"), action(root, "poll.startClassVote")]);
  assert.deepEqual(launch.map(({ status }) => status).sort(), [200, 400]);
  const active = await (await call("/api/jugendwort", memberToken)).json();
  assert.equal(Date.parse(active.opensAt), startsAt);
  const end = startsAt + 7 * 86400_000;
  assert.equal(Date.parse(active.closesAt), end);
  assert.ok((await Promise.all([vote("trei"), vote("skyrr")])).every((response) => response.ok));
  assert.equal(Object.keys((await db.collection("jugendwort_events").findOne({ _id: EVENT_ID })).votes).length, 1);
  await server.stop();
  server = await startServer(t, uri, { pollTime: end - 1, unpublishedPoll: true, adminOverride: rootId });
  assert.equal((await (await call("/api/jugendwort", memberToken)).json()).opensAt, active.opensAt);
  assert.equal((await vote("trei")).status, 200);
  await server.tick(end);
  assert.equal((await vote("skyrr")).status, 409);
  const final = await (await call("/api/jugendwort/ballot", memberToken)).json();
  assert.equal(final.closed, true);
  assert.deepEqual(final.result.winners, ["trei"]);
});

test("Offene Registrierung im Produktionsprofil: Sofortlogin, Rollen, Datenschutz und Wartung", { skip: !testMongo }, async (t) => {
  const uri = isolatedTestUri();
  const client = await new MongoClient(uri).connect();
  const db = client.db();
  t.after(async () => { await db.dropDatabase(); await client.close(); });
  const adminId = await initializeFreshDatabase(client, db, "production", password);
  const origin = await startServer(t, uri, { hostProfile: "production", adminOverride: adminId });
  const connect = () => {
    const socket = io(origin, { transports: ["websocket"], reconnection: false });
    t.after(() => socket.disconnect());
    return socket;
  };
  const call = (route, token, body) => fetch(origin + route, {
    method: body ? "POST" : "GET",
    headers: {
      ...(token && { Authorization: "Bearer " + token }),
      ...(body && { "Content-Type": "application/json" }),
    },
    ...(body && { body: JSON.stringify(body) }),
  });
  const changeRegistration = (token, mode) =>
    call("/api/admin/actions", token, { type: "system.registration", mode, confirm: true });

  const root = (await login(connect(), "Divo")).session;
  const modes = (await (await call("/api/admin/state", root.token)).json()).registrationModes;
  assert.deepEqual(modes, ["closed", "approval", "open"]);
  const guest = connect();
  const credentials = { username: "OffenesTestkonto", password };
  assert.match(await request(guest, "register", "registerError", credentials), /geschlossen/);
  assert.equal((await changeRegistration(null, "open")).status, 403);
  assert.equal((await changeRegistration(root.token, "invite")).status, 400);
  assert.equal((await changeRegistration(root.token, "open")).status, 200);
  const stagingControls = createCommunityControls(db, { hostProfile: "staging" });
  assert.equal((await stagingControls.initialize()).registration, "closed");
  await assert.rejects(stagingControls.save({ registration: "open" }), /Unzulässiger Registrierungsmodus/);
  assert.match(await request(guest, "register", "registerError", { ...credentials, username: "dIvO" }), /nicht verfügbar/);
  assert.match(await request(guest, "register", "registerError", { ...credentials, password: "kurz" }), /Passwort/);

  const adminSocket = connect();
  const currentRoot = (await login(adminSocket, "Divo")).session;
  const date = "2027-01-15";
  const privateEvent = await acknowledge(adminSocket, "calendarSave", {
    title: "Privater synthetischer Termin", day: date, allDay: true, category: "other", visibility: "private",
  });
  assert.equal(privateEvent.ok, true);
  const { session, progress } = await registerOpen(guest, credentials.username);
  assert.equal(progress.level, 1);
  assert.equal(progress.xp, 0);
  assert.equal(session.isAdmin, false);
  assert.equal(session.remembered, false);
  const account = await db.collection("users").findOne({ username: credentials.username });
  assert.ok(await bcrypt.compare(password, account.password));
  assert.match(account.authTokenHash, /^[a-f0-9]{64}$/);
  assert.notEqual(account.authTokenHash, session.token);
  assert.equal(account.approvalPending, undefined);
  assert.equal(await db.collection("community_invites").countDocuments(), 0);
  assert.match(await request(connect(), "register", "registerError", credentials), /nicht verfügbar/);

  assert.equal((await call("/api/admin/state", session.token)).status, 403);
  assert.equal((await changeRegistration(session.token, "closed")).status, 403);
  assert.deepEqual((await acknowledge(guest, "calendarList", { from: date, to: date })).entries, []);
  assert.ok((await acknowledge(guest, "calendarList", { target: privateEvent.id })).error);
  assert.deepEqual((await acknowledge(guest, "notificationList")).rows, []);

  assert.equal((await call("/api/admin/actions", currentRoot.token,
    { type: "system.maintenance", enabled: true, confirm: true })).status, 200);
  assert.match(await request(connect(), "register", "registerError", { ...credentials, username: "WartungsKonto" }), /geschlossen/);
  assert.equal((await changeRegistration(currentRoot.token, "closed")).status, 200);
  assert.deepEqual(await db.collection("community_config").findOne({ _id: "settings" }, { projection: { _id: 0, registration: 1, maintenance: 1 } }),
    { registration: "closed", maintenance: true });
  assert.equal(await db.collection("users").countDocuments(), 2);
});

test("9B.1 Registrierung ist ohne lokale Freigabe geschlossen und widerrufene Sitzungen bleiben gesperrt", { skip: !testMongo }, async (t) => {
  const { origin, uri, connect, peers: [admin, member], started } =
    await communityFixture(t, ["Divo", "TestAbmeldung"], {
      openRegistration: false, loadProbe: true, sessionResetOnRestart: true, logoutFailure: true,
    });
  const guest = connect();
  const denied = await request(guest, "register", "registerError", { username: "NeuesKonto", password });
  assert.match(denied, /geschlossen/);
  const tab = connect();
  await login(tab, member.doc.username, member.token);
  const ejected = receive(tab, "guestSession");
  const revoked = await member.socket.timeout(5000).emitWithAck("logout");
  assert.deepEqual(revoked, { revoked: false });
  await ejected;
  const auth = (token) => ({ headers: { Authorization: "Bearer " + token } });
  assert.equal((await fetch(origin + "/api/admin/state", auth(admin.token))).status, 200);
  await started.stop();
  const booted = await startServer(t, uri, { openRegistration: false, loadProbe: true, sessionResetOnRestart: true });
  assert.equal((await fetch(booted.origin + "/api/admin/state", auth(admin.token))).status, 403);
  assert.equal((await fetch(booted.origin + "/api/jugendwort", auth(member.token))).status, 401);
});

test("9B.1 Kontolöschung entfernt private Bezüge und erhält veröffentlichte Stimmen anonym", { skip: !testMongo }, async (t) => {
  const { origin, db, peers: [admin, member, other] } = await communityFixture(t, ["Divo", "Loeschprobe", "WeiteresKonto"]);
  const user = member.doc._id;
  const id = String(user);
  const messages = db.collection("messages");
  const own = (await messages.insertOne({ authorId: user, username: member.doc.username, msg: "Synthetischer Beitrag" })).insertedId;
  const surviving = (await messages.insertOne({ authorId: other.doc._id, username: other.doc.username, msg: "Synthetische Antwort",
    replyTo: own, mentions: [user], reactions: [{ user, emoji: "👍" }] })).insertedId;
  const privateEvent = (await db.collection("class_calendar").insertOne({ owner: id, status: "private", day: "2026-12-20" })).insertedId;
  await db.collection("class_calendar_reminders").insertOne({ owner: id, event: privateEvent });
  await db.collection("community_notification_preferences").insertOne({ _id: id });
  await db.collection("community_reports").insertOne({ reporter: id, messageId: String(surviving), reason: "Synthetische Begründung" });
  await db.collection("jugendwort_events").updateOne({ _id: EVENT_ID },
    { $set: { finalizedAt: new Date(), ["votes." + id]: "skyrr" } });
  const open = (await db.collection("jugendwort_future").insertOne({ closesAt: new Date(Date.now() + 60_000),
    votes: { [id]: "c0" } })).insertedId;
  const remove = () => fetch(origin + "/api/admin/actions", { method: "POST",
    headers: { Authorization: "Bearer " + admin.token, "Content-Type": "application/json" },
    body: JSON.stringify({ type: "user.delete", id, name: member.doc.username, confirm: true }) });
  await db.command({ collMod: "community_reports", validator: { reporter: id } });
  assert.equal((await remove()).ok, false);
  assert.ok(await db.collection("users").findOne({ _id: user }));
  assert.ok(await messages.findOne({ _id: own }));
  assert.ok(await db.collection("class_calendar").findOne({ _id: privateEvent }));
  await db.command({ collMod: "community_reports", validator: {} });
  const kick = receive(member.socket, "guestSession");
  const result = await remove();
  assert.equal(result.status, 200);
  await kick;
  assert.equal(await db.collection("users").findOne({ _id: user }), null);
  assert.equal(await messages.findOne({ _id: own }), null);
  const row = await messages.findOne({ _id: surviving });
  assert.equal(row.replyTo, undefined);
  assert.deepEqual(row.reactions, []);
  assert.deepEqual(row.mentions, []);
  assert.equal(await db.collection("class_calendar").countDocuments({ owner: id }), 0);
  assert.equal(await db.collection("class_calendar_reminders").countDocuments({ owner: id }), 0);
  assert.equal(await db.collection("community_notification_preferences").countDocuments({ _id: id }), 0);
  const report = await db.collection("community_reports").findOne({ messageId: String(surviving) });
  assert.match(report.reporter, /^erased:/);
  assert.equal(report.reason, undefined);
  const closed = await db.collection("jugendwort_events").findOne({ _id: EVENT_ID });
  assert.deepEqual(Object.values(closed.votes), ["skyrr"]);
  assert.equal(closed.votes[id], undefined);
  assert.deepEqual((await db.collection("jugendwort_future").findOne({ _id: open })).votes, {});
});

test("9B.1 synthetisches BSON-Rehearsal für V1-Anlauf, V2-Backup und Wiederherstellung", { skip: !testMongo }, async (t) => {
  const uris = Array.from({ length: 3 }, () => isolatedTestUri());
  const clients = await Promise.all(uris.map((uri) => new MongoClient(uri).connect()));
  const [legacy, upgraded, recovered] = clients.map((client) => client.db());
  const directory = mkdtempSync(path.join(tmpdir(), "cucuri-bson-test-"));
  t.after(async () => {
    for (const client of clients) { await client.db().dropDatabase(); await client.close(); }
    rmSync(directory, { recursive: true, force: true });
  });
  const id = new ObjectId();
  const rawToken = "f".repeat(64);
  await legacy.collection("users").createIndex({ username: 1 }, { unique: true });
  await legacy.collection("users").insertOne({ _id: id, username: "AltKonto", password, authToken: rawToken, xp: 77, jugendwortChoice: "legacy" });
  await legacy.collection("messages").insertOne({ username: "AltKonto", msg: "Historische Testnachricht" });
  await legacy.collection("citystates").insertOne({ _id: "fixture", world: { x: 5 } });
  const v1 = path.join(directory, "legacy.bson");
  await writeSyntheticSnapshot(legacy, v1);
  await restoreSyntheticSnapshot(upgraded, v1);
  await assert.rejects(restoreSyntheticSnapshot(upgraded, v1), /leer sein/);
  const first = await startServer(t, uris[1], { loadProbe: true, openRegistration: false, pollTime: 0 });
  const socket = io(first.origin, { transports: ["websocket"], reconnection: false });
  t.after(() => socket.disconnect());
  const legacySession = await request(socket, "loginWithToken", "loginError", { username: "AltKonto", token: rawToken });
  assert.ok(legacySession);
  await login(socket, "AltKonto");
  const current = await upgraded.collection("users").findOne({ _id: id });
  assert.ok(await bcrypt.compare(password, current.password));
  assert.equal(current.authToken, undefined);
  assert.equal(current.xp, 77);
  assert.equal(current.jugendwortChoice, "legacy");
  assert.equal(await upgraded.collection("jugendwort_events").countDocuments(), 1);
  await upgraded.collection("class_calendar").insertOne({ owner: String(id), title: "Test", day: "2026-12-20", status: "private" });
  await first.stop();
  const v2 = path.join(directory, "upgraded.bson");
  await writeSyntheticSnapshot(upgraded, v2);
  await restoreSyntheticSnapshot(recovered, v2);
  const second = await startServer(t, uris[2], { loadProbe: true, openRegistration: false, pollTime: 0 });
  assert.equal((await fetch(second.origin + "/healthz")).status, 200);
  assert.equal(await recovered.collection("class_calendar").countDocuments({ owner: String(id) }), 1);
  assert.equal(await recovered.collection("citystates").countDocuments(), 1);
  assert.equal(await recovered.collection("messages").countDocuments({ msg: "Historische Testnachricht" }), 1);
  assert.equal((await recovered.collection("users").findOne({ _id: id })).password, current.password);
  assert.ok((await recovered.collection("messages").indexes()).some(({ name }) => name === "community_chat_text"));
  assert.ok((await recovered.collection("community_notifications").indexes()).some(({ expireAfterSeconds }) => expireAfterSeconds === 0));
});

test("8E.1.1 Einzelreaktionen: Wechsel, parallele Tabs, weitere Nutzer und Altdaten", { skip: !testMongo }, async (t) => {
  const { db, connect, peers: [first, second] } = await communityFixture(t, ["TestDivo", "Divo"]);
  const id = new ObjectId();
  await db.collection("messages").insertOne({ _id: id, username: first.doc.username, authorId: first.doc._id, msg: "Oha" });
  const peer = connect();
  await login(peer, first.doc.username, first.token);
  const change = (socket, emoji, active) => acknowledge(socket, "chatMutate", { id: String(id), action: "react", emoji, active });
  const votes = async () => (await db.collection("messages").findOne({ _id: id })).reactions
    .map(({ user, emoji }) => [String(user), emoji]);
  const one = String(first.doc._id), two = String(second.doc._id);
  const update = (socket, filter) => receive(socket, "chatEntryChanged", (data) => data._id === String(id) && filter(data.reactions));
  const added = update(peer, (reactions) => reactions.some((reaction) => reaction.emoji === "👍" && reaction.own));
  assert.ok((await change(first.socket, "👍", true)).ok);
  await added;
  assert.deepEqual(await votes(), [[one, "👍"]]);
  const switched = update(second.socket, (reactions) => reactions.length === 1 && reactions[0].emoji === "❤️");
  assert.ok((await change(peer, "❤️", true)).ok);
  assert.deepEqual((await switched).reactions, [{ emoji: "❤️", count: 1, own: false }]);
  assert.deepEqual(await votes(), [[one, "❤️"]]);
  assert.ok((await change(first.socket, "❤️", false)).ok);
  assert.deepEqual(await votes(), []);
  await Promise.all([change(first.socket, "👍", true), change(peer, "❤️", true),
    change(peer, "❤️", true), change(second.socket, "❤️", true)]);
  const concurrent = await votes();
  assert.equal(concurrent.filter(([uid]) => uid === one).length, 1);
  assert.deepEqual(concurrent.filter(([uid]) => uid === two), [[two, "❤️"]]);
  await db.collection("messages").updateOne({ _id: id }, { $set: { reactions: [
    { user: first.doc._id, emoji: "👍" }, { user: first.doc._id, emoji: "❤️" }, { user: second.doc._id, emoji: "👍" },
  ] } });
  const history = await acknowledge(peer, "chatTarget", { id: String(id) });
  assert.deepEqual(history.messages.find((message) => message._id === String(id)).reactions, [{ emoji: "👍", count: 2, own: true }]);
  assert.ok((await change(first.socket, "❤️", true)).ok);
  assert.ok((await change(peer, "👍", false)).ok);
  assert.deepEqual((await votes()).sort(), [[one, "❤️"], [two, "👍"]].sort());
  const users = await db.collection("users").find({ _id: { $in: [first.doc._id, second.doc._id] } }).toArray();
  assert.ok(users.every((user) => (user.xp ?? 0) === 0));
});

test("8E Chat: Randpositionen, Reaktionen, Fokus, Inline-Edit und Pins mit zwei Rollen", {
  skip: (!testMongo || !process.env.CUCURI_TEST_PLAYWRIGHT_PATH) && "MongoDB und Playwright erforderlich",
  timeout: 60000,
}, async (t) => {
  const { chromium } = require(process.env.CUCURI_TEST_PLAYWRIGHT_PATH);
  const { origin, peers: [admin, member] } = await communityFixture(t, ["Divo", "TestDivo"]);
  const long = "LangesWortOhneLeerzeichen".repeat(4);
  const initial = await request(member.socket, "chatMessage", "chatMessage", long);
  const original = await request(admin.socket, "chatMessage", "chatMessage", "Entwurf für die Klassennotizen");
  const notice = receive(member.socket, "chatNotice", (data) => data.kind === "announcement");
  const response = await fetch(origin + "/api/admin/actions", { method: "POST",
    headers: { Authorization: "Bearer " + admin.token, "Content-Type": "application/json" },
    body: JSON.stringify({ type: "chat.announce", text: "Offizielle Testnotiz" }) });
  assert.equal(response.status, 200);
  const announcement = await notice;
  assert.match((await acknowledge(member.socket, "chatMutate", { id: announcement._id, action: "pin", pinned: true })).error, /Moderation/);
  const browser = await chromium.launch({ executablePath: process.env.CUCURI_TEST_BROWSER_EXECUTABLE });
  t.after(() => browser.close());
  const desktop = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const phone = await browser.newPage({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" });
  const errors = [];
  for (const [page, name] of [[desktop, admin.doc.username], [phone, member.doc.username]]) {
    page.setDefaultTimeout(7500);
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(origin);
    await page.locator("#loginUsername").fill(name);
    await page.locator("#loginPassword").fill(password);
    await page.locator("#loginBtn").click();
    await page.getByText("Offizielle Testnotiz", { exact: true }).waitFor();
  }
  const item = (page, id) => page.locator('[data-mid="' + id + '"].message');
  const own = item(desktop, original._id);
  const menu = (page) => page.locator("#chatActionMenu");
  const more = (row) => row.getByRole("button", { name: "Nachrichtenaktionen", exact: true });
  async function actions(row) { await row.hover(); await more(row).click(); }
  async function fits(locator, width) {
    const box = await locator.boundingBox();
    assert.ok(box && box.x >= 8 && box.y >= 8 && box.x + box.width <= width - 8 && box.y + box.height <= 792,
      "Das Menü muss innerhalb des Viewports bleiben.");
  }
  for (const width of [1920, 1440, 1024, 820, 390, 320]) {
    const page = width <= 390 ? phone : desktop;
    await page.setViewportSize({ width, height: 800 });
    const row = item(page, initial._id);
    if (page === phone) await more(row).tap();
    else {
      await row.click({ button: "right", position: { x: 8, y: 8 } });
      assert.equal(await menu(page).locator("button").first().evaluate((node) => node === document.activeElement), true);
    }
    await fits(menu(page), width);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    assert.ok(await page.locator("#logoutBtn").evaluate((node) => node.getBoundingClientRect().right <= innerWidth));
    if (page === phone) assert.equal(await menu(page).getByRole("button", { name: "Anpinnen", exact: true }).count(), 0);
    await page.keyboard.press("Escape");
    await menu(page).waitFor({ state: "hidden" });
  }
  const phoneRow = item(phone, original._id);
  const box = await phoneRow.locator(".msg-text").boundingBox();
  const touch = await phone.context().newCDPSession(phone);
  await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: box.x + 12, y: box.y + 8 }] });
  await menu(phone).waitFor();
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await fits(menu(phone), 320);
  await phone.locator("#messageInput").tap();
  await menu(phone).waitFor({ state: "hidden" });
  await desktop.setViewportSize({ width: 1440, height: 900 });
  await own.hover();
  const geometry = await own.boundingBox();
  assert.equal(await own.locator(".chat-reacts").count(), 0);
  await own.getByRole("button", { name: "Reagieren", exact: true }).click();
  const picker = desktop.locator("#chatReactionMenu");
  await picker.getByRole("button", { name: "Weitere Emojis" }).click();
  await picker.getByRole("button", { name: "Einverstanden" }).click();
  const chip = own.getByRole("button", { name: "Einverstanden, 1 Reaktion" });
  await chip.waitFor();
  assert.equal(await chip.getAttribute("aria-pressed"), "true");
  const reacted = await own.boundingBox();
  assert.equal(reacted.width, geometry.width);
  assert.ok(reacted.height > geometry.height);
  await own.hover();
  await own.getByRole("button", { name: "Reagieren", exact: true }).click();
  await picker.getByRole("button", { name: "Herz", exact: true }).click();
  await chip.waitFor({ state: "detached" });
  const heart = own.getByRole("button", { name: "Herz, 1 Reaktion" });
  await heart.click();
  await heart.waitFor({ state: "detached" });
  assert.deepEqual(await own.boundingBox(), geometry);
  await actions(own);
  await menu(desktop).getByRole("button", { name: "Antworten", exact: true }).click();
  await desktop.locator("#chatCompose").getByText("Antwort an Divo").waitFor();
  const compose = desktop.locator("#messageInput");
  assert.equal(await compose.evaluate((node) => node === document.activeElement), true);
  await compose.fill("Synthetische Antwort");
  await compose.press("Enter");
  await desktop.locator(".chat-quote").getByText("Entwurf für die Klassennotizen").click();
  await own.and(desktop.locator(".chat-highlight")).waitFor();
  await actions(own);
  await menu(desktop).getByRole("button", { name: "Bearbeiten", exact: true }).click();
  const editor = own.getByRole("textbox", { name: "Nachricht bearbeiten" });
  await editor.fill("Bearbeitung abbrechen");
  assert.equal((await own.boundingBox()).width, geometry.width);
  await editor.press("Escape");
  assert.equal(await own.locator(".msg-text").textContent(), "Entwurf für die Klassennotizen");
  await actions(own);
  await menu(desktop).getByRole("button", { name: "Bearbeiten", exact: true }).click();
  await editor.fill("Aktualisierte Klassennotizen");
  await own.getByRole("button", { name: "Speichern" }).click();
  await own.getByText("Bearbeitet", { exact: true }).waitFor();
  await phone.locator("#chatPins").click();
  const pins = phone.locator("#chatPinsPanel");
  const official = item(desktop, announcement._id);
  await actions(own);
  await menu(desktop).getByRole("button", { name: "Anpinnen", exact: true }).click();
  await pins.getByRole("button", { name: /Aktualisierte Klassennotizen/ }).waitFor();
  await actions(own);
  await menu(desktop).getByRole("button", { name: "Pin entfernen", exact: true }).click();
  await pins.getByRole("button", { name: /Aktualisierte Klassennotizen/ }).waitFor({ state: "hidden" });
  await actions(official);
  await menu(desktop).getByRole("button", { name: "Anpinnen", exact: true }).click();
  const pin = pins.getByRole("button", { name: /Offizielle Testnotiz/ });
  await pin.waitFor();
  await pin.tap();
  await item(phone, announcement._id).and(phone.locator(".chat-highlight")).waitFor();
  await actions(official);
  await menu(desktop).getByRole("button", { name: "Pin entfernen", exact: true }).click();
  await phone.locator("#chatPins").click();
  await pins.getByText("Keine angepinnten Nachrichten.", { exact: true }).waitFor();
  await actions(own);
  await menu(desktop).getByRole("button", { name: "Löschen", exact: true }).click();
  await menu(desktop).getByText("Nachricht löschen?").waitFor();
  await menu(desktop).getByRole("button", { name: "Abbrechen" }).click();
  await own.waitFor();
  await actions(own);
  await menu(desktop).getByRole("button", { name: "Löschen", exact: true }).click();
  await menu(desktop).getByRole("button", { name: "Löschen", exact: true }).click();
  await own.waitFor({ state: "detached" });
  assert.deepEqual(errors, []);
});

test("8D lokale Klassenlast mit 10, 20 und 30 Socket-Clients", { skip: !testMongo, timeout: 60000 }, async (t) => {
  for (const count of [10, 20, 30]) {
    await t.test(String(count), async (caseTest) => {
      const { peers, started } = await communityFixture(caseTest,
        Array.from({ length: count }, (_, index) => "LastKonto" + index), { loadProbe: true });
      let inbound = 0, outbound = 0;
      const bytes = ({ data }) => typeof data === "string" ? Buffer.byteLength(data) : data?.length || 0;
      for (const { socket } of peers) {
        socket.io.engine.on("packet", (packet) => { inbound += bytes(packet); });
        socket.io.engine.on("packetCreate", (packet) => { outbound += bytes(packet); });
      }
      const before = await started.sample();
      const since = performance.now();
      const room = (await request(peers[0].socket, "getVoiceRooms", "voiceRoomsList"))[0]._id;
      for (const { socket } of peers.slice(0, Math.min(10, count))) {
        await request(socket, "joinVoiceRoom", "voicePeers", { roomId: room });
      }
      for (const [index, { socket }] of peers.slice(0, Math.floor(count / 5)).entries()) {
        const { game } = await acknowledge(socket, "gameCreate", { title: "Testlobby " + index, type: "ttt", private: false });
        assert.ok(game?.id);
      }
      for (let wave = 0; wave < 5; wave++) {
        await request(peers[wave].socket, "chatMessage", "chatMessage", "Klassenlast Welle " + wave);
        const results = await Promise.all(peers.map(({ socket }, ordinal) => acknowledge(socket,
          ["gameHub", "notificationList", "chatSearch", "calendarList"][(wave + ordinal) % 4],
          { term: "Klassenlast", from: "2026-12-01", to: "2026-12-31" })));
        assert.ok(results.every((result) => !result.error));
        await new Promise((resolve) => setTimeout(resolve, 120));
      }
      const after = await started.sample();
      const elapsed = performance.now() - since;
      const cpuMs = (after.cpu.user - before.cpu.user + after.cpu.system - before.cpu.system) / 1000;
      caseTest.diagnostic(JSON.stringify({ clients: count, elapsedMs: Math.round(elapsed), cpuMs: Math.round(cpuMs),
        cpuPctOneCore: Math.round(cpuMs / elapsed * 100), rssBeforeMiB: Math.round(before.memory.rss / 1048576),
        rssAfterMiB: Math.round(after.memory.rss / 1048576), receivedBytes: inbound, sentBytes: outbound }));
    });
  }
});

test("8E.5 Spielelast: 15 gleichzeitige Partien", { skip: !testMongo, timeout: 60000 }, async (t) => {
  const { peers, started } = await communityFixture(t,
    Array.from({ length: 30 }, (_, index) => "SpieleLast" + index), { loadProbe: true });
  let receivedBytes = 0, sentBytes = 0;
  for (const { socket } of peers) {
    socket.io.engine.on("packet", ({ data }) => { if (typeof data === "string") receivedBytes += Buffer.byteLength(data); });
    socket.io.engine.on("packetCreate", ({ data }) => { if (typeof data === "string") sentBytes += Buffer.byteLength(data); });
  }
  const before = await started.sample(), since = performance.now();
  await Promise.all(Array.from({ length: 15 }, async (_, index) => {
    const [host, member] = peers.slice(index * 2, index * 2 + 2).map(({ socket }) => socket);
    const type = index % 2 ? "four" : "ttt";
    const { game: { id } } = await acknowledge(host, "gameCreate", { title: "Testlobby " + index, type, private: false });
    assert.ok((await acknowledge(member, "gameJoin", { id })).game);
    const act = async (socket, action, input = {}) => {
      const { game } = await acknowledge(socket, "gameView", { id });
      assert.ok((await acknowledge(socket, "gameAct", { id, version: game.version, action, ...input })).ok);
    };
    await act(host, "ready");
    await act(member, "ready");
    await act(host, "start");
    const moves = type === "four" ? [0, 1, 0, 1, 0, 1, 0] : [0, 3, 1, 4, 2];
    for (const [ply, cell] of moves.entries()) await act(ply % 2 ? member : host, "move", { cell });
    assert.equal((await acknowledge(member, "gameView", { id })).game.winnerName, peers[index * 2].doc.username);
  }));
  const after = await started.sample(), elapsed = performance.now() - since;
  const cpuMs = (after.cpu.user - before.cpu.user + after.cpu.system - before.cpu.system) / 1000;
  t.diagnostic(JSON.stringify({ clients: 30, games: 15, elapsedMs: Math.round(elapsed), cpuMs: Math.round(cpuMs),
    cpuPctOneCore: Math.round(cpuMs / elapsed * 100), rssBeforeMiB: Math.round(before.memory.rss / 1048576),
    rssAfterMiB: Math.round(after.memory.rss / 1048576), receivedBytes, sentBytes }));
});

test("8E.7 Browser: Hauptoberflächen, Fokus und Navigation in sechs Breiten", {
  skip: (!testMongo || !process.env.CUCURI_TEST_PLAYWRIGHT_PATH) && "MongoDB und Playwright erforderlich", timeout: 100000,
}, async (t) => {
  const { chromium } = require(process.env.CUCURI_TEST_PLAYWRIGHT_PATH);
  const { berlinDay } = require("../lib/berlin-calendar");
  const { origin, started, peers: [admin, member] } =
    await communityFixture(t, ["Divo", "LangerBenutzername8c"], { pollTime: pollDeadline - 86_400_000 });
  const long = "LangerBenutzername8c " + "NachrichtMitLangemUngetrenntemWort".repeat(4);
  await request(member.socket, "chatMessage", "chatMessage", long);
  await request(member.socket, "chatMessage", "chatMessage", "@Divo Synthetischer Hinweis");
  const day = berlinDay.format(new Date());
  await acknowledge(admin.socket, "calendarAdminAction", { action: "publish", confirm: true, day, category: "event",
    title: "Langer Termin zur Abstimmung der Klassengemeinschaft" });
  assert.equal((await fetch(origin + "/api/jugendwort/ballot", { method: "PUT",
    headers: { Authorization: "Bearer " + member.token, "Content-Type": "application/json" },
    body: JSON.stringify({ candidateId: "skyrr" }) })).status, 200);
  const browser = await chromium.launch({ executablePath: process.env.CUCURI_TEST_BROWSER_EXECUTABLE });
  t.after(() => browser.close());
  const visual = process.env.CUCURI_POLISH_VISUAL_DIR;
  const performanceRuns = [];
  for (const width of [1920, 1440, 1024, 820, 390, 320, 844]) {
    const mobile = width <= 390 || width === 844;
    const page = await browser.newPage({ viewport: { width, height: width === 844 ? 390 : 850 },
      isMobile: mobile, hasTouch: mobile, reducedMotion: "reduce" });
    page.setDefaultTimeout(7500);
    const errors = [];
    let sockets = 0;
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("websocket", () => sockets++);
    await page.addInitScript(() => {
      window.polishSamples = { shifts: 0, long: 0 };
      for (const [type, track] of [["layout-shift", (e) => { if (!e.hadRecentInput) window.polishSamples.shifts += e.value; }],
        ["longtask", () => window.polishSamples.long++]]) {
        new PerformanceObserver((list) => list.getEntries().forEach(track)).observe({ type, buffered: true });
      }
    });
    const meter = await page.context().newCDPSession(page);
    await meter.send("Performance.enable");
    const save = async (label, fullPage = false) => {
      await page.evaluate(() => document.fonts.ready);
      if (visual) await page.screenshot({ path: path.join(visual, width + "-" + label + ".png"), animations: "disabled", fullPage });
    };
    await page.goto(origin);
    if (width === 844 && !process.env.CUCURI_BROWSER_BASELINE) {
      assert.equal(await page.locator("#continueAsGuest").evaluate((button) => {
        const bounds = button.getBoundingClientRect();
        const modal = button.closest(".modal-content").getBoundingClientRect();
        return bounds.bottom <= Math.min(modal.bottom, innerHeight);
      }), true, "Gastzugang bleibt im Querformat ohne Scrollen sichtbar");
    }
    await save("login");
    await page.locator("#continueAsGuest").click();
    await page.locator("body.is-guest").waitFor();
    await save("gast");
    await page.locator("#guestLogin").click();
    await page.locator("#loginUsername").fill("Divo");
    await page.locator("#loginPassword").fill(password);
    await page.locator("#loginBtn").click();
    await page.getByText("Synthetischer Hinweis", { exact: false }).first().waitFor();
    await save("chat");
    const row = page.locator(".message").filter({ hasText: long }).first();
    if (mobile) await row.getByRole("button", { name: "Nachrichtenaktionen", exact: true }).tap();
    else await row.click({ button: "right", position: { x: 8, y: 8 } });
    await page.locator("#chatActionMenu").waitFor();
    await save("kontext");
    if (visual) {
      await page.locator("#chatActionMenu").getByRole("button", { name: /Reagieren/ }).click();
      await page.locator("#chatReactionMenu").waitFor();
      await save("reaktionen");
    }
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+k");
    await page.locator("#chatSearchPanel").waitFor();
    await save("suche");
    await page.keyboard.press("Escape");
    await page.locator("#communityBell").click();
    await page.locator("#notificationsPanel").waitFor();
    await save("inbox");
    await page.keyboard.press("Escape");
    await page.locator("#profileBtn").click();
    await page.locator("#profileSettings").waitFor();
    await save("profil");
    await page.locator("#profileSettings").click();
    await page.locator("#settingsModal.active").waitFor();
    await save("einstellungen");
    await page.locator("#settingsClose").click();
    for (let cycle = 0; cycle < 3; cycle++) {
      await page.locator("#communityCalendar").click();
      await page.locator("#calendarPanel").waitFor();
      if (!cycle) {
        await save("kalender");
        await page.locator("#calendarPanel").getByRole("button", { name: "Neuer Termin", exact: true }).click();
        await save("kalendereditor");
        await page.locator("#calendarPanel").getByRole("button", { name: "Abbrechen", exact: true }).click();
        await page.locator("#calendarImport").click();
        await page.getByLabel("Kopierte Terminliste oder JSON-Datei").waitFor();
        await save("schulimport");
        await page.keyboard.press("Escape");
      }
      await page.locator("#communityGames").click();
      await page.locator("#gamesPanel").getByRole("heading", { name: "Games Hub", exact: true }).waitFor();
      if (!cycle) await save("games");
      await page.locator("#gamesPanel .games-home").click();
      await page.locator("#messages").waitFor();
      assert.equal(new URL(page.url()).pathname, "/");
    }
    assert.ok(sockets <= 1, "höchstens eine WebSocket-Verbindung pro Dokument");
    const resources = await page.evaluate(() => {
      const entries = performance.getEntriesByType("resource").filter((entry) => new URL(entry.name).origin === location.origin);
      const bytes = (matches) => entries.filter(matches).reduce((sum, entry) => sum + entry.encodedBodySize, 0);
      const nav = performance.getEntriesByType("navigation")[0];
      const extension = (e) => new URL(e.name).pathname.split(".").at(-1);
      return { requests: entries.length + 1, js: bytes((e) => extension(e) === "js"),
        css: bytes((e) => extension(e) === "css"),
        media: bytes((e) => ["svg", "png", "woff2", "mp3", "wav"].includes(extension(e))),
        domMs: Math.round(nav.domContentLoadedEventEnd), loadMs: Math.round(nav.loadEventEnd),
        overflow: document.documentElement.scrollWidth - innerWidth, ...window.polishSamples };
    });
    const { metrics } = await meter.send("Performance.getMetrics");
    const get = (name) => metrics.find((metric) => metric.name === name)?.value;
    performanceRuns.push({ width, ...resources, sockets, nodes: get("Nodes"), listeners: get("JSEventListeners"),
      scriptMs: Math.round(get("ScriptDuration") * 1000), heapMiB: +(get("JSHeapUsedSize") / 1048576).toFixed(2) });
    if (visual) {
      await page.goto(origin + "/Jugendwort/");
      await page.locator("#candidate-list:not([disabled])").waitFor();
      await save("jugendwort", true);
      if (width === 844) {
        await started.tick(pollDeadline + 60_000);
        await page.reload();
        await page.locator("#result").waitFor();
        await save("jugendwort-ergebnis", true);
      }
      await page.goto(origin + "/datenschutz.html");
      await save("datenschutz", true);
      await page.goto(origin + "/impressum.html");
      await save("impressum", true);
      await page.goto(origin + "/spiel.html");
      await save("minispiel", true);
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
  t.diagnostic(JSON.stringify(performanceRuns));
});

test("8E.7 Einstellungen und Hauptnavigation mit aktiver Voice- und Bildschirmverbindung", {
  skip: (!testMongo || !process.env.CUCURI_TEST_PLAYWRIGHT_PATH) && "MongoDB und Playwright erforderlich", timeout: 60000,
}, async (t) => {
  const { chromium } = require(process.env.CUCURI_TEST_PLAYWRIGHT_PATH);
  const { origin, db, peers: [admin] } = await communityFixture(t, ["Divo"]);
  const browser = await chromium.launch({ executablePath: process.env.CUCURI_TEST_BROWSER_EXECUTABLE,
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
  t.after(() => browser.close());
  const axe = process.env.CUCURI_AXE_SCRIPT;
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce",
    bypassCSP: Boolean(axe) });
  const page = await context.newPage();
  page.setDefaultTimeout(7500);
  await page.addInitScript(() => {
    navigator.mediaDevices.getDisplayMedia = async () => {
      const fixture = document.createElement("canvas");
      window.polishStream = fixture.captureStream(10);
      return window.polishStream;
    };
  });
  const visual = process.env.CUCURI_POLISH_VISUAL_DIR;
  const snap = async (label) => {
    if (visual) await page.screenshot({ path: path.join(visual, page.viewportSize().width + "-" + label + ".png"), animations: "disabled" });
  };
  const audits = [];
  async function audit(label) {
    if (!axe) return;
    if (!await page.evaluate(() => Boolean(window.axe))) await page.addScriptTag({ path: axe });
    const result = await page.evaluate(async () => window.axe.run({
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
    }));
    audits.push({ label, passed: result.passes.length,
      incomplete: result.incomplete.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) })),
      violations: result.violations.map(({ id, impact, nodes }) => ({ id, impact, nodes: nodes.map(({ target }) => target) })) });
  }
  await page.goto(origin);
  await audit("Login");
  await page.locator("#loginUsername").fill("Divo");
  await page.locator("#loginPassword").fill(password);
  await page.locator("#loginBtn").click();
  await page.locator("#communityChatHome[aria-current=page]").waitFor();
  const voice = page.locator("#voiceSidebar");
  await voice.getByRole("button", { name: "Voice beitreten" }).click();
  await voice.getByRole("button", { name: "Bildschirm teilen", exact: true }).click();
  const consent = page.locator("#screenShareConsent");
  await consent.waitFor();
  assert.equal(await consent.evaluate((dialog) => {
    const bounds = dialog.getBoundingClientRect();
    return Math.abs(bounds.left + bounds.width / 2 - innerWidth / 2) <= 1;
  }), true, "Freigabedialog ist horizontal zentriert");
  await snap("screen-sharing-zustimmung");
  await consent.getByRole("button", { name: "Freigabe auswählen" }).click();
  await voice.getByRole("button", { name: "Vorschau öffnen" }).waitFor();
  await snap("screen-sharing");
  await page.locator("#communityCalendar").click();
  await page.locator("#communityGames").click();
  await page.locator("#communityGames[aria-current=page]").waitFor();
  await page.goBack();
  await page.locator("#communityCalendar[aria-current=page]").waitFor();
  await page.goForward();
  await page.locator("#communityGames[aria-current=page]").waitFor();
  await page.locator("#communityChatHome").click();
  await voice.getByRole("button", { name: "Im Voice verbunden" }).waitFor();
  for (const [selector, destination] of [
    ['.chat-header a[href="/Jugendwort/"]', "/Jugendwort/"],
    ['.legal-footer a[href="/impressum.html"]', "/impressum.html"],
    ["#adminToggle", "/admin"],
  ]) {
    const [tab] = await Promise.all([context.waitForEvent("page"), page.locator(selector).click()]);
    await tab.waitForURL(origin + destination);
    await tab.close();
    assert.equal(new URL(page.url()).pathname, "/");
  }
  assert.equal(await page.evaluate(() => window.polishStream.getVideoTracks()[0].readyState), "live");
  await audit("Chat mit Voice");
  await page.locator("#profileBtn").click();
  await page.locator("#profileSettings").click();
  const settings = page.locator("#settingsModal");
  assert.equal(await page.locator("#settingsClose").evaluate((node) => node === document.activeElement), true);
  await page.keyboard.press("Shift+Tab");
  assert.equal(await settings.evaluate((node) => node.contains(document.activeElement)), true);
  await snap("einstellungen-fokus");
  await audit("Einstellungen");
  await page.locator("#showUserLevels").check();
  await page.waitForFunction(() => document.body.classList.contains("show-user-levels"));
  assert.equal((await db.collection("users").findOne({ _id: admin.doc._id })).showUserLevels, true);
  await page.locator("#settingsSoundboardVolume").fill("38");
  await page.locator("#settingsSoundboardMute").check();
  await page.locator("#openInboxSettings").click();
  await page.locator("#notificationsPanel .notification-preferences").waitFor();
  await snap("inbox-einstellungen");
  await page.keyboard.press("Escape");
  await voice.getByRole("button", { name: "Soundboard", exact: true }).click();
  const soundboard = page.locator("#soundboardPanel");
  assert.equal(await soundboard.getByRole("slider", { name: "Lautstärke" }).inputValue(), "38");
  await soundboard.getByRole("button", { name: "Einstellungen" }).click();
  assert.equal(await soundboard.getByRole("checkbox", { name: "Soundboard stumm" }).isChecked(), true);
  await soundboard.getByRole("checkbox", { name: "Soundboard stumm" }).uncheck();
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 320, height: 680 });
  await page.locator("#profileBtn").click();
  await page.locator("#profileSettings").click();
  assert.equal(await page.locator("#settingsSoundboardMute").isChecked(), false);
  for (const section of await settings.locator(".settings-section").all()) {
    await section.scrollIntoViewIfNeeded();
    await snap("settings-" + await section.getAttribute("aria-labelledby"));
  }
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#profileBtn").evaluate((node) => node === document.activeElement), true);
  await page.reload();
  await page.locator("#profileBtn").click();
  await page.locator("#profileSettings").click();
  assert.equal(await page.locator("#settingsSoundboardVolume").inputValue(), "38");
  assert.equal(await page.locator("#showUserLevels").isChecked(), true);
  if (audits.length) t.diagnostic(JSON.stringify({ accessibility: audits }));
});

test("8D Browser: sechs Breiten, Kalenderformular, Suche und Tastatur", {
  skip: (!testMongo || !process.env.CUCURI_TEST_PLAYWRIGHT_PATH) && "MongoDB und Playwright erforderlich", timeout: 60000,
}, async (t) => {
  const { chromium } = require(process.env.CUCURI_TEST_PLAYWRIGHT_PATH);
  const { origin, peers: [admin, member] } = await communityFixture(t, ["Divo", "LayoutKonto"]);
  const sent = await request(admin.socket, "chatMessage", "chatMessage", "@LayoutKonto Kühler Morgen");
  assert.ok(sent._id);
  const browser = await chromium.launch({ executablePath: process.env.CUCURI_TEST_BROWSER_EXECUTABLE });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1920, height: 900 }, hasTouch: true, reducedMotion: "reduce" });
  page.setDefaultTimeout(7500);
  const failures = [];
  page.on("pageerror", (error) => failures.push(error.message));
  page.on("requestfailed", (request) => { if (!request.url().includes("socket.io") && request.failure()?.errorText !== "net::ERR_ABORTED") failures.push(request.url()); });
  await page.goto(origin);
  await page.locator("#loginUsername").fill(member.doc.username);
  await page.locator("#loginPassword").fill(password);
  await page.locator("#loginBtn").click();
  await page.locator("#messages").getByText("@LayoutKonto Kühler Morgen", { exact: true }).waitFor();
  for (const width of [1920, 1440, 1024, 820, 390, 320]) {
    await page.setViewportSize({ width, height: 840 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "Überlauf bei " + width);
    for (const [trigger, panel] of [["#communityBell", "#notificationsPanel"], ["#communityCalendar", "#calendarPanel"],
      ["#communityGames", "#gamesPanel"], ["#chatSearchOpen:visible, #chatSearchQuick:visible", "#chatSearchPanel"]]) {
      await page.locator(trigger).tap();
      const dialog = page.locator(panel);
      await dialog.waitFor();
      assert.ok(await dialog.evaluate((node) => {
        const bounds = node.getBoundingClientRect();
        return bounds.left >= 0 && bounds.right <= innerWidth + 1 &&
          (["calendarPanel", "gamesPanel"].includes(node.id) || bounds.bottom <= innerHeight + 1);
      }), panel + " bei " + width);
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
    }
  }
  await page.locator("#chatSearchOpen").click();
  await page.locator("#chatSearchPanel").getByLabel("Nachrichten suchen", { exact: true }).fill("KÜHLER");
  await page.locator("#chatSearchPanel mark").getByText("Kühler").waitFor();
  await page.locator("#chatSearchPanel .chat-search-result").first().click();
  await page.locator("#chatSearchPanel").waitFor({ state: "hidden" });
  await page.locator("#communityCalendar").click();
  await page.getByRole("button", { name: "Termin vorschlagen" }).click();
  await page.locator("#calendarPanel").getByLabel("Titel").fill("Synthetische Klassenarbeit");
  await page.getByRole("button", { name: "Vorschlag speichern" }).click();
  await page.locator("#calendarPanel").getByText("Vorschlag gespeichert.", { exact: true }).waitFor();
  assert.deepEqual(failures, []);
});

test("8D Browser: fünf Spiele zwischen zwei Chromium-Kontexten", {
  skip: (!testMongo || !process.env.CUCURI_TEST_PLAYWRIGHT_PATH) && "MongoDB und Playwright erforderlich",
  timeout: 100000,
}, async (t) => {
  const { chromium } = require(process.env.CUCURI_TEST_PLAYWRIGHT_PATH);
  const { origin, started } = await communityFixture(t, ["TestHost", "TestSpieler"], { gameClock: true });
  const browser = await chromium.launch({ executablePath: process.env.CUCURI_TEST_BROWSER_EXECUTABLE });
  t.after(() => browser.close());
  const pages = [await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" }),
    await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" })];
  const errors = [];
  for (const [index, page] of pages.entries()) {
    page.setDefaultTimeout(7500);
    page.on("pageerror", (error) => errors.push(error.stack || error.message));
    await page.goto(origin);
    assert.equal(await page.evaluate(() => typeof cucuriSession), "object", "Sitzungsmodul muss vor der Anmeldung geladen sein");
    await page.locator("#loginUsername").fill(index === 0 ? "TestHost" : "TestSpieler");
    await page.locator("#loginPassword").fill(password);
    await page.locator("#loginBtn").click();
    await page.locator("#communityGames").click();
  }
  const [desktop, phone] = pages.map((page) => page.locator("#gamesPanel"));
  const visual = process.env.CUCURI_GAMES_VISUAL_DIR;
  const fits = async (page) => assert.ok(await page.evaluate(() =>
    document.documentElement.scrollWidth <= innerWidth + 1), "Keine horizontale Überbreite");
  const capture = async (label, views = pages) => {
    for (const page of views) {
      await fits(page);
      if (visual) await page.screenshot({ path: path.join(visual, page.viewportSize().width + "-" + label + ".png"),
        animations: "disabled", fullPage: label === "08c-querformat" || page.viewportSize().width <= 390 && label !== "01-hub" });
    }
    if (visual && process.env.CUCURI_POLISH_WIDE_GAMES &&
        /^(03-bereit|04-|05-|06a-|06b-|07-|08-)/.test(label)) {
      const page = pages[0];
      const original = page.viewportSize();
      for (const width of [1920, 1024, 820, 320, 844]) {
        await page.setViewportSize({ width, height: width === 844 ? 390 : 900 });
        await fits(page);
        await page.screenshot({ path: path.join(visual, width + "-" + label + ".png"), animations: "disabled", fullPage: true });
      }
      await page.setViewportSize(original);
    }
  };
  if (visual) {
    for (const width of [1920, 1440, 1024, 820, 390, 320]) {
      await pages[0].setViewportSize({ width, height: 900 });
      await desktop.locator(".game-card").last().waitFor({ state: "attached" });
      await capture("01-hub", [pages[0]]);
    }
    await pages[0].setViewportSize({ width: 1440, height: 900 });
  }
  async function begin(type, title) {
    await desktop.locator(".game-card." + type).getByRole("button", { name: title, exact: true }).click();
    await desktop.getByRole("button", { name: "Lobby erstellen" }).click();
    if (type === "ttt") await capture("02-erstellen", [pages[0]]);
    await desktop.getByRole("button", { name: "Lobby erstellen" }).click();
    if (type === "ttt") {
      await phone.getByRole("button", { name: /Tic-Tac-Toe · 1\// }).scrollIntoViewIfNeeded();
      await capture("02b-offene-lobby", [pages[1]]);
    }
    await phone.getByRole("button", { name: new RegExp(title + " · 1/") }).click();
    await desktop.getByRole("button", { name: "Bereit", exact: true }).click();
    await desktop.getByRole("button", { name: "Bereit zurücknehmen" }).waitFor();
    await phone.getByRole("button", { name: "Bereit", exact: true }).click();
    if (type === "ttt") await capture("03-bereit");
    await desktop.getByRole("button", { name: "Spiel starten" }).click();
  }
  async function ended(label) {
    await desktop.getByText(label, { exact: false }).waitFor();
    await phone.getByText(label, { exact: false }).waitFor();
    await desktop.getByRole("button", { name: "Revanche" }).waitFor();
    if (label === "Schachmatt") await capture("09-ergebnis");
    await desktop.getByRole("button", { name: "Revanche", exact: true }).click();
    await desktop.getByRole("button", { name: "Revanche zugesagt" }).waitFor();
    if (label === "Schachmatt") await capture("09b-revanche");
    await phone.getByRole("button", { name: "Revanche", exact: true }).click();
    await desktop.locator(".game-result").waitFor({ state: "hidden" });
    await phone.locator(".game-result").waitFor({ state: "hidden" });
    pages[0].once("dialog", (dialog) => dialog.accept());
    await desktop.getByRole("button", { name: "Spiel verlassen", exact: true }).click();
    await phone.getByRole("button", { name: "Lobby verlassen" }).click();
    await desktop.getByRole("heading", { name: "Games Hub", exact: true }).waitFor();
    await phone.getByRole("heading", { name: "Games Hub", exact: true }).waitFor();
  }
  await begin("ttt", "Tic-Tac-Toe");
  for (const [index, cell] of [0, 3, 1, 4, 2].entries()) await [desktop, phone][index % 2].locator(".line-cell").nth(cell).click();
  await capture("04-tic-tac-toe");
  await ended("Reihe vollständig");
  await begin("four", "Vier gewinnt");
  for (const [index, cell] of [0, 1, 0, 1, 0, 1, 0].entries()) {
    await [desktop, phone][index % 2].locator(".line-cell").nth(cell).click();
    if (index === 3) await capture("05-vier-gewinnt");
  }
  await ended("Reihe vollständig");
  await begin("ships", "Schiffe versenken");
  await desktop.getByRole("button", { name: "Zufällig platzieren" }).waitFor();
  await capture("06a-schiffe-platzieren");
  for (const panel of [desktop, phone]) {
    await panel.getByRole("button", { name: "Zufällig platzieren" }).click();
    await panel.locator(".fleet-section").first().locator(".vessel").last().waitFor();
    await panel.getByRole("button", { name: "Flotte bestätigen" }).click();
    await panel.getByRole("button", { name: "Flotte bestätigen" }).waitFor({ state: "hidden" });
  }
  const coordinates = await phone.locator(".fleet-section").first().locator(".fleet-cell.vessel").evaluateAll((nodes) =>
    nodes.map((node) => node.getAttribute("aria-label")));
  const misses = await desktop.locator(".fleet-section").first().locator(".fleet-cell.water").evaluateAll((nodes) =>
    nodes.map((node) => node.getAttribute("aria-label")));
  assert.equal(coordinates.length, 17);
  await phone.getByRole("button", { name: "Gegnerisches Feld anzeigen" }).click();
  for (const [index, field] of coordinates.entries()) {
    await desktop.locator(".fleet-section").last().getByRole("button", { name: field, exact: true }).click();
    if (index < coordinates.length - 1) await phone.locator(".fleet-section").last().getByRole("button", { name: misses[index], exact: true }).click();
    if (index === 1) await capture("06b-schiffe-partie");
  }
  await ended("Alle Schiffe versenkt");
  await begin("chess", "Schach");
  for (const [panel, from, to] of [[desktop, "f2", "f3"], [phone, "e7", "e5"], [desktop, "g2", "g4"], [phone, "d8", "h4"]]) {
    await panel.getByRole("button", { name: new RegExp("^" + from + " ") }).click();
    await panel.locator(".chess-cell.legal").and(panel.getByRole("button", { name: to, exact: true })).click();
    if (from === "e7") await capture("07-schach");
  }
  await ended("Schachmatt");
  await begin("drawing", "Zeichnen & Raten");
  for (let round = 0; round < 4; round++) {
    const [drawer, guesser] = round % 2 ? [phone, desktop] : [desktop, phone];
    const choices = drawer.locator(".drawing-game .screen-dialog-actions button");
    await choices.first().waitFor();
    const word = await choices.first().textContent();
    await choices.first().click();
    await guesser.getByRole("textbox", { name: "Dein Tipp" }).waitFor();
    assert.equal(await guesser.getByText("Wort · " + word, { exact: true }).count(), 0);
    if (round === 0) {
      await drawer.getByRole("group", { name: "Farbe" }).waitFor();
      await drawer.locator("canvas").scrollIntoViewIfNeeded();
      const bounds = await drawer.locator("canvas").boundingBox();
      assert.equal(await pages[0].evaluate(({ x, y }) => document.elementFromPoint(x + 30, y + 30)?.tagName, bounds), "CANVAS");
      await pages[0].mouse.move(bounds.x + 30, bounds.y + 30);
      await pages[0].mouse.down();
      await pages[0].mouse.move(bounds.x + 120, bounds.y + 120, { steps: 5 });
      await pages[0].mouse.up();
      await pages[1].waitForFunction(() => {
        const canvas = document.querySelector(".drawing-canvas");
        return canvas && canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data.some((value, index) => index % 4 === 3 && value > 0);
      });
      await capture("08-zeichnen");
    } else if (round === 1) {
      await drawer.getByRole("group", { name: "Farbe" }).waitFor();
      await drawer.locator("canvas").scrollIntoViewIfNeeded();
      const bounds = await drawer.locator("canvas").boundingBox();
      const session = await pages[1].context().newCDPSession(pages[1]);
      try {
        await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: bounds.x + 30, y: bounds.y + 30 }] });
        await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: bounds.x + 90, y: bounds.y + 75 }] });
        await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      } finally { await session.detach(); }
      await pages[0].waitForFunction(() => {
        const canvas = document.querySelector(".drawing-canvas");
        return canvas && canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data.some((value, index) => index % 4 === 3 && value > 0);
      });
      await capture("08b-zeichnen", [pages[1]]);
      if (visual) {
        await pages[1].setViewportSize({ width: 844, height: 390 });
        await pages[1].evaluate(() => window.scrollTo(0, 0));
        await capture("08c-querformat", [pages[1]]);
        await pages[1].setViewportSize({ width: 390, height: 844 });
      }
    }
    await guesser.getByRole("textbox", { name: "Dein Tipp" }).fill(word);
    await guesser.getByRole("button", { name: "Raten", exact: true }).click();
    await guesser.getByText("Wort · " + word, { exact: true }).waitFor();
    await started.gameStep(7000);
  }
  await ended("Alle Runden beendet");
  assert.deepEqual(errors, []);
});

test("8D Soundboard: nur im selben Voice-Raum, Kontocooldown und Moderationsschalter", { skip: !testMongo }, async (t) => {
  const { db, origin, peers: [admin, sender, viewer, outsider], connect } = await communityFixture(t, ["Divo", "SoundSendet", "SoundHoert", "SoundAussen"], { soundboardFixture: true });
  const room = (await request(sender.socket, "getVoiceRooms", "voiceRoomsList"))[0]._id;
  const other = String((await db.collection("voicerooms").insertOne({ name: "Anderer Raum" })).insertedId);
  const join = (socket, roomId) => request(socket, "joinVoiceRoom", "voicePeers", { roomId });
  await Promise.all([join(sender.socket, room), join(viewer.socket, room), join(outsider.socket, other)]);
  const heard = receive(viewer.socket, "soundboardSound");
  let heardOutside = 0;
  outsider.socket.on("soundboardSound", () => heardOutside++);
  await request(connect(), "soundboardPlay", "authRequired", { sound: "test-bell" });
  assert.ok((await acknowledge(sender.socket, "soundboardPlay", { sound: "unknown" })).error);
  assert.ok((await acknowledge(sender.socket, "soundboardPlay", { sound: "test-bell" })).ok);
  const { sound, room: heardIn, name, sequence, version, expiresAt } = await heard;
  assert.deepEqual({ sound, heardIn, name }, { sound: "test-bell", heardIn: room, name: "SoundSendet" });
  assert.ok(sequence > 0 && version > 0 && expiresAt > Date.now());
  const tab = connect();
  await login(tab, sender.doc.username, sender.token);
  await join(tab, room);
  assert.match((await acknowledge(tab, "soundboardPlay", { sound: "test-bell" })).error, /Warte/);
  assert.equal(heardOutside, 0);
  const action = (type, fields, token = admin.token) => fetch(origin + "/api/admin/actions", {
    method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify({ type, ...fields, confirm: true }),
  });
  assert.equal((await action("voice.soundboard", { scope: "room", id: room, enabled: false }, viewer.token)).status, 403);
  assert.equal((await action("voice.soundboard", { scope: "room", id: room, enabled: false })).status, 200);
  assert.match((await acknowledge(viewer.socket, "soundboardPlay", { sound: "test-pop" })).error, /gesperrt/);
  assert.equal((await action("system.feature", { feature: "soundboard", enabled: false })).status, 200);
  assert.match((await acknowledge(outsider.socket, "soundboardPlay", { sound: "test-pop" })).error, /verfügbar/);
  assert.equal((await fetch(origin + "/audio/soundboard/test-pop")).status, 200);
});

test("8E.6 Soundboard: private Favoriten, atomare Raumlimits, Raumwechsel und Moderation", { skip: !testMongo }, async (t) => {
  const { db, origin, connect, peers: [admin, sender, viewer, outsider] } =
    await communityFixture(t, ["Divo", "SoundKonto", "SoundPerson", "SoundAussen"], { soundboardFixture: true });
  const join = (socket, roomId) => request(socket, "joinVoiceRoom", "voicePeers", { roomId });
  const firstRoom = (await request(sender.socket, "getVoiceRooms", "voiceRoomsList"))[0]._id;
  const secondRoom = String((await db.collection("voicerooms").insertOne({ name: "Nebenraum" })).insertedId);
  const play = (socket, sound = "test-bell") => acknowledge(socket, "soundboardPlay", { sound, room: secondRoom, name: "Fremder Name" });
  const tab = connect();
  await login(tab, sender.doc.username, sender.token);
  const updates = receive(tab, "soundboardPreferences", (data) => data.favorites.includes("test-bell"));
  const unrelated = [];
  outsider.socket.on("soundboardPreferences", (data) => unrelated.push(data));
  assert.ok((await acknowledge(sender.socket, "soundboardFavorite", { sound: "test-bell", favorite: true })).ok);
  const saved = await updates;
  assert.deepEqual(saved.favorites, ["test-bell"]);
  assert.deepEqual((await db.collection("users").findOne({ _id: sender.doc._id })).soundboardFavorites, ["test-bell"]);
  assert.ok((await acknowledge(tab, "soundboardFavorite", { sound: "url", favorite: true })).error);
  assert.equal(unrelated.length, 0);
  await Promise.all([join(sender.socket, firstRoom), join(tab, firstRoom), join(viewer.socket, firstRoom), join(outsider.socket, secondRoom)]);
  const heard = [];
  for (const socket of [sender.socket, tab, viewer.socket, outsider.socket]) {
    socket.on("soundboardSound", (data) => heard.push([socket.id, data]));
  }
  const requests = await Promise.all([play(sender.socket), play(viewer.socket, "test-pop")]);
  assert.equal(requests.filter(({ ok }) => ok).length, 1);
  assert.match(requests.find(({ error }) => error).error, /bereits/);
  const winner = requests[0].ok ? sender : viewer;
  for (let attempt = 0; heard.length < 2 && attempt < 20; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.equal(heard.length, 2);
  assert.equal(heard.filter(([, value]) => value.name === winner.doc.username && value.room === firstRoom).length, 2);
  assert.ok(!heard.some(([id]) => id === outsider.socket.id));
  await join(winner.socket, secondRoom);
  assert.match((await play(winner.socket)).error, /Warte/);
  winner.socket.disconnect();
  const reconnected = connect();
  await login(reconnected, winner.doc.username, winner.token);
  await join(reconnected, secondRoom);
  assert.match((await play(reconnected)).error, /Warte/);
  const moderate = (type, options) => fetch(origin + "/api/admin/actions", { method: "POST",
    headers: { Authorization: "Bearer " + admin.token, "Content-Type": "application/json" },
    body: JSON.stringify({ type, ...options, confirm: true }) });
  const changed = receive(reconnected, "soundboardState", (data) => !data.allowed);
  assert.equal((await moderate("voice.soundboard", { scope: "user", id: String(winner.doc._id), enabled: false })).status, 200);
  await changed;
  assert.match((await play(reconnected)).error, /gesperrt/);
  const evicted = receive(reconnected, "voiceKicked");
  assert.equal((await moderate("voice.exclude", { id: String(winner.doc._id), minutes: 5 })).status, 200);
  await evicted;
  assert.match((await play(reconnected)).error, /Voice-Raum/);
  assert.ok((await acknowledge(tab, "soundboardFavorite", { sound: "test-bell", favorite: false })).ok);
  assert.deepEqual((await db.collection("users").findOne({ _id: sender.doc._id })).soundboardFavorites, []);
});

test("8E.6 Chromium: Soundboard, Suche, Favoriten, Audio und sechs Breiten", {
  skip: (!testMongo || !process.env.CUCURI_TEST_PLAYWRIGHT_PATH) && "MongoDB und Playwright erforderlich", timeout: 75000,
}, async (t) => {
  const { chromium } = require(process.env.CUCURI_TEST_PLAYWRIGHT_PATH);
  const { origin, peers: [admin] } = await communityFixture(t, ["Divo", "KlangHost", "KlangMobil"], { soundboardFixture: true });
  const browser = await chromium.launch({ executablePath: process.env.CUCURI_TEST_BROWSER_EXECUTABLE,
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
  t.after(() => browser.close());
  const [desktopContext, phoneContext] = await Promise.all([
    browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" }),
    browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" }),
  ]);
  const [desktop, phone] = await Promise.all([desktopContext.newPage(), phoneContext.newPage()]);
  const errors = [];
  for (const [page, username] of [[desktop, "KlangHost"], [phone, "KlangMobil"]]) {
    page.setDefaultTimeout(7500);
    page.on("pageerror", (error) => errors.push(error.message));
    await page.context().addInitScript(() => {
      const Constructor = window.Audio;
      window.testSoundboard = [];
      window.Audio = function (url) {
        const audio = new Constructor(url);
        if (url?.includes("/soundboard/")) window.testSoundboard.push(audio);
        return audio;
      };
    });
    await page.goto(origin);
    await page.locator("#loginUsername").fill(username);
    await page.locator("#loginPassword").fill(password);
    await page.locator("#loginBtn").click();
    await page.locator("#communityGames").waitFor();
    if (page === phone) await page.locator("#voiceMobileToggle").click();
    const panel = page.locator(page === phone ? "#voicePanelMobile" : "#voiceSidebar");
    await panel.getByRole("button", { name: "Voice beitreten" }).click();
    await panel.getByRole("button", { name: "Im Voice verbunden" }).waitFor();
  }
  const visual = process.env.CUCURI_SOUNDBOARD_VISUAL_DIR;
  const capture = async (page, label) => {
    if (visual) await page.screenshot({ path: path.join(visual, page.viewportSize().width + "-" + label + ".png"), animations: "disabled" });
  };
  const panel = desktop.locator("#soundboardPanel"), sheet = phone.locator("#soundboardPanel");
  const desktopToggle = desktop.locator("#voiceSidebar .soundboard-toggle"), mobileToggle = phone.locator("#voicePanelMobile .soundboard-toggle");
  await capture(desktop, "chat-geschlossen");
  await desktopToggle.click();
  const fits = (ui) => ui.page().waitForFunction(() => {
    const element = document.getElementById("soundboardPanel");
    const box = element.getBoundingClientRect();
    return !element.hidden && box.x >= 0 && box.y >= 0 && box.right <= innerWidth + 1 && box.bottom <= innerHeight + 1 &&
      document.documentElement.scrollWidth <= innerWidth + 1;
  }, null, { timeout: 3500 });
  for (const width of [1920, 1440, 1024, 820]) {
    await desktop.setViewportSize({ width, height: 900 });
    if (width === 820) {
      await panel.waitFor({ state: "hidden" });
      await desktop.locator("#voiceMobileToggle").click();
      await desktop.locator("#voicePanelMobile .soundboard-toggle").click();
    }
    await panel.waitFor();
    await fits(panel);
    await capture(desktop, "chat-bibliothek");
  }
  await desktop.setViewportSize({ width: 1440, height: 900 });
  await desktop.keyboard.press("Escape");
  await panel.waitFor({ state: "hidden" });
  await desktopToggle.click();
  await desktop.keyboard.press("Escape");
  assert.equal(await desktopToggle.evaluate((node) => node === document.activeElement), true);
  await desktopToggle.click();
  const search = panel.getByRole("searchbox", { name: "Sounds suchen" });
  await panel.getByRole("button", { name: "Memes", exact: true }).click();
  assert.equal(await panel.locator(".soundboard-tile:visible").count(), 4);
  await capture(desktop, "filter");
  await search.fill("TESTKATZE");
  assert.equal(await panel.locator(".soundboard-tile:visible").count(), 1);
  await capture(desktop, "suche");
  await search.fill("Testglocke");
  await panel.getByText("Keine passenden Sounds.").waitFor();
  await capture(desktop, "suche-leer");
  await panel.getByRole("button", { name: "Suche leeren" }).click();
  await panel.getByRole("button", { name: "Testkatze zu Favoriten hinzufügen" }).click();
  await panel.getByRole("button", { name: "Testkatze aus Favoriten entfernen" }).waitFor();
  assert.equal(await desktop.evaluate(() => window.testSoundboard.length), 0);
  await panel.getByRole("button", { name: "Favoriten", exact: true }).click();
  assert.equal(await panel.locator(".soundboard-tile:visible").count(), 1);
  await capture(desktop, "favoriten");
  const tab = await desktop.context().newPage();
  tab.setDefaultTimeout(7500);
  await tab.goto(origin);
  await tab.locator("#communityGames").waitFor();
  const tabVoice = tab.locator("#voiceSidebar");
  await tabVoice.getByRole("button", { name: "Voice beitreten" }).click();
  await tabVoice.getByRole("button", { name: "Soundboard", exact: true }).click();
  const tabPanel = tab.locator("#soundboardPanel");
  await tabPanel.getByRole("button", { name: "Testkatze aus Favoriten entfernen" }).waitFor();
  await tabPanel.getByRole("button", { name: "Testkatze aus Favoriten entfernen" }).click();
  await panel.getByText("Noch keine Favoriten.", { exact: false }).waitFor();
  await panel.getByRole("button", { name: "Alle", exact: true }).click();
  await phone.setViewportSize({ width: 320, height: 680 });
  await capture(phone, "chat-geschlossen");
  await phone.setViewportSize({ width: 390, height: 844 });
  await mobileToggle.click();
  await fits(sheet);
  await capture(phone, "chat-bibliothek");
  await phone.setViewportSize({ width: 320, height: 680 });
  await fits(sheet);
  await capture(phone, "chat-bibliothek");
  await phone.setViewportSize({ width: 844, height: 390 });
  await fits(sheet);
  await capture(phone, "querformat");
  await phone.setViewportSize({ width: 390, height: 844 });
  await phone.keyboard.press("Escape");
  await sheet.waitFor({ state: "hidden" });

  const microphone = desktop.locator("#voiceMuteBtn");
  await microphone.click();
  await desktopToggle.click();
  assert.equal(await microphone.textContent(), "Mikro aktivieren");
  await panel.getByRole("button", { name: "Nur ich", exact: true }).click();
  await capture(desktop, "vorschau");
  await panel.getByRole("button", { name: "Testglocke als Vorschau" }).click();
  await desktop.waitForFunction(() => window.testSoundboard[0]?.currentTime > 0);
  assert.equal(await phone.evaluate(() => window.testSoundboard.length), 0);
  await panel.getByRole("button", { name: "Im Raum", exact: true }).click();
  await panel.getByRole("button", { name: "Testapplaus im Raum abspielen" }).click();
  await phone.waitForFunction(() => window.testSoundboard[0]?.currentTime > 0);
  await desktop.waitForFunction(() => window.testSoundboard[1]?.currentTime > 0);
  assert.equal(await desktop.evaluate(() => window.testSoundboard.length), 2);
  assert.equal(await tab.evaluate(() => window.testSoundboard.length), 0);
  await capture(desktop, "raumwiedergabe");
  await panel.getByRole("status").getByText(/Nächster Sound/).waitFor();
  await capture(desktop, "cooldown");
  await panel.getByRole("button", { name: "Einstellungen", exact: true }).click();
  const volume = panel.getByRole("slider", { name: /Lautstärke/ });
  await volume.fill("33");
  await tab.waitForFunction(() => document.querySelector("#soundboardPanel input[type=range]").value === "33");
  await capture(desktop, "lautstaerke");
  await panel.getByRole("checkbox", { name: "Soundboard stumm" }).check();
  assert.equal(await desktop.evaluate(() => window.testSoundboard[1].paused), true);
  await tab.waitForFunction(() => document.querySelector("#soundboardPanel input[type=checkbox]").checked);
  await capture(desktop, "stumm");
  await panel.getByRole("checkbox", { name: "Soundboard stumm" }).uncheck();
  assert.equal(await volume.inputValue(), "33");
  await desktop.locator("#voiceSidebar .voice-soundboard-playback").waitFor({ state: "hidden" });
  await desktop.route("**/audio/soundboard/test-error", (route) => route.fulfill({ status: 404, body: "" }));
  await panel.getByRole("button", { name: "Nur ich", exact: true }).click();
  await panel.getByRole("button", { name: "Testfehler als Vorschau" }).click();
  await panel.getByText("Dieser Sound konnte nicht geladen werden.").waitFor();
  await desktop.locator("#profileBtn").click();
  await desktop.locator("#profileSettings").click();
  await desktop.locator("#soundEnabled").uncheck();
  await desktop.locator("#settingsClose").click();
  await desktopToggle.click();
  await panel.getByRole("button", { name: "Testglocke als Vorschau" }).click();
  await panel.getByText("Das Soundboard ist stummgeschaltet.").waitFor();
  await desktop.locator("#communityBell").click();
  await panel.waitFor({ state: "hidden" });
  await desktop.locator("#notificationsPanel").waitFor();
  await desktop.keyboard.press("Escape");
  await desktopToggle.click();

  for (const [trigger, drawer, label] of [["#communityCalendar", "#calendarVoice", "kalender"],
    ["#communityGames", ".games-voice", "games"]]) {
    await desktop.locator(trigger).click();
    await panel.waitFor({ state: "hidden" });
    const voiceToggle = desktop.locator(drawer);
    await voiceToggle.waitFor();
    if (await desktop.locator("#voicePanelMobile").getAttribute("aria-hidden") === "true") await voiceToggle.click();
    const voice = desktop.locator("#voicePanelMobile");
    await voice.getByRole("button", { name: "Im Voice verbunden" }).waitFor();
    await voice.getByRole("button", { name: "Soundboard", exact: true }).click();
    await fits(panel);
    await capture(desktop, label);
    await desktop.keyboard.press("Escape");
    await voiceToggle.click();
  }
  const response = await fetch(origin + "/api/admin/actions", { method: "POST",
    headers: { Authorization: "Bearer " + admin.token, "Content-Type": "application/json" },
    body: JSON.stringify({ type: "system.feature", feature: "soundboard", enabled: false, confirm: true }) });
  assert.equal(response.status, 200);
  await desktop.locator(".games-voice").click();
  await desktop.locator("#voicePanelMobile .soundboard-toggle").click();
  await panel.getByText("Das Soundboard wurde deaktiviert.").waitFor();
  await capture(desktop, "deaktiviert");
  assert.deepEqual(errors, []);
});

test("8E.6 Leerer Soundboard-Katalog: keine Alt-Sounds, Anfragen oder Zustellungen", { skip: !testMongo }, async (t) => {
  const { db, origin, connect, peers: [member, listener] } = await communityFixture(t, ["LeererKatalog", "LeererRaum"]);
  await db.collection("users").updateOne({ _id: member.doc._id },
    { $set: { soundboardFavorites: ["bell", "test-bell"], soundboardPreferencesVersion: 1 } });
  const tab = connect();
  const catalog = receive(tab, "soundboardCatalog");
  const preferences = receive(tab, "soundboardPreferences");
  await login(tab, member.doc.username, member.token);
  assert.deepEqual(await catalog, []);
  assert.deepEqual(await preferences, { favorites: [], version: 1 });
  const room = (await request(tab, "getVoiceRooms", "voiceRoomsList"))[0]._id;
  const join = (socket) => request(socket, "joinVoiceRoom", "voicePeers", { roomId: room });
  await Promise.all([join(tab), join(listener.socket)]);
  let deliveries = 0;
  for (const socket of [tab, listener.socket]) socket.on("soundboardSound", () => deliveries++);
  for (const sound of ["bell", "applause", "test-bell", "", null]) {
    const result = await acknowledge(tab, "soundboardPlay", { sound });
    assert.match(result.error, /nicht verfügbar/);
    assert.equal(result.retryMs, undefined);
  }
  assert.ok((await acknowledge(tab, "soundboardFavorite", { sound: "bell", favorite: true })).error);
  for (const file of ["bell", "bell.mp3", "applause.mp3", "test-bell", "test-bell.wav"]) {
    assert.equal((await fetch(origin + "/audio/soundboard/" + file)).status, 404);
  }
  assert.equal(deliveries, 0);
});

test("8E.6 Chromium: leeres Soundboard mit aktiver Voice-Steuerung", {
  skip: (!testMongo || !process.env.CUCURI_TEST_PLAYWRIGHT_PATH) && "MongoDB und Playwright erforderlich", timeout: 45000,
}, async (t) => {
  const { chromium } = require(process.env.CUCURI_TEST_PLAYWRIGHT_PATH);
  const { origin } = await communityFixture(t, ["KlangLeer"]);
  const browser = await chromium.launch({ executablePath: process.env.CUCURI_TEST_BROWSER_EXECUTABLE,
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(7500);
  const errors = [], audioRequests = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (req) => { if (new URL(req.url()).pathname.startsWith("/audio/soundboard/")) audioRequests.push(req.url()); });
  await page.goto(origin);
  await page.locator("#loginUsername").fill("KlangLeer");
  await page.locator("#loginPassword").fill(password);
  await page.locator("#loginBtn").click();
  await page.locator("#voiceSidebar").getByRole("button", { name: "Voice beitreten" }).click();
  const panel = page.locator("#soundboardPanel");
  const visual = process.env.CUCURI_EMPTY_SOUNDBOARD_VISUAL_DIR;
  const capture = async (label) => {
    if (visual) await page.screenshot({ path: path.join(visual, page.viewportSize().width + "-" + label + ".png"), animations: "disabled" });
  };
  for (const width of [1920, 1440, 1024, 820, 390, 320, 844]) {
    await page.setViewportSize({ width, height: width === 844 ? 390 : width <= 390 ? 680 : 900 });
    const compact = width <= 900;
    const voice = page.locator(compact ? "#voicePanelMobile" : "#voiceSidebar");
    if (compact && await voice.getAttribute("aria-hidden") === "true") await page.locator("#voiceMobileToggle").click();
    const trigger = voice.getByRole("button", { name: "Soundboard", exact: true });
    await trigger.click();
    await panel.getByText("Noch keine Sounds", { exact: true }).waitFor();
    assert.equal(await panel.locator(".soundboard-no-catalog svg").isVisible(), true);
    assert.equal(await panel.locator(".soundboard-tile, .soundboard-star").count(), 0);
    assert.equal(await panel.getByRole("searchbox").count(), 0);
    assert.equal(await panel.getByRole("group", { name: "Soundkategorien" }).count(), 0);
    assert.equal(await panel.getByRole("group", { name: "Wiedergabemodus" }).count(), 0);
    assert.equal(await panel.getByRole("slider", { name: "Lautstärke" }).isVisible(), true);
    assert.equal(await panel.getByRole("status").count(), 0);
    await page.waitForFunction(() => {
      const box = document.getElementById("soundboardPanel").getBoundingClientRect();
      return box.left >= 0 && box.top >= 0 && box.right <= innerWidth + 1 && box.bottom <= innerHeight + 1;
    });
    await capture(width === 844 ? "querformat" : "leer");
    if (width === 390) {
      await panel.getByRole("button", { name: "Einstellungen" }).click();
      await panel.getByRole("slider", { name: "Lautstärke" }).fill("37");
      await panel.getByRole("checkbox", { name: "Soundboard stumm" }).check();
      await panel.getByRole("checkbox", { name: "Soundboard stumm" }).uncheck();
      assert.equal(await panel.getByRole("slider", { name: "Lautstärke" }).inputValue(), "37");
      await capture("lautstaerke");
    }
    await page.keyboard.press("Escape");
    assert.equal(await trigger.evaluate((node) => node === document.activeElement), true);
    await voice.getByRole("button", { name: "Im Voice verbunden" }).waitFor();
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(audioRequests, []);
});

test("8E.6 Soundboard-Last: 30 Clients in drei Voice-Räumen über 60 Sekunden", { skip: !testMongo, timeout: 90000 }, async (t) => {
  const { db, peers, started } = await communityFixture(t,
    Array.from({ length: 30 }, (_, index) => "KlangLast" + index), { loadProbe: true, soundboardFixture: true });
  const rooms = [(await request(peers[0].socket, "getVoiceRooms", "voiceRoomsList"))[0]._id];
  for (const name of ["Klangraum Zwei", "Klangraum Drei"]) {
    rooms.push(String((await db.collection("voicerooms").insertOne({ name })).insertedId));
  }
  await Promise.all(peers.map(({ socket }, i) => request(socket, "joinVoiceRoom", "voicePeers", { roomId: rooms[Math.floor(i / 10)] })));
  let receivedBytes = 0, sentBytes = 0, delivered = 0, stray = 0, accepted = 0, rejected = 0, errors = 0;
  for (const [{ socket }, index] of peers.map((peer, i) => [peer, i])) {
    socket.io.engine.on("packet", ({ data }) => { if (typeof data === "string") receivedBytes += Buffer.byteLength(data); });
    socket.io.engine.on("packetCreate", ({ data }) => { if (typeof data === "string") sentBytes += Buffer.byteLength(data); });
    socket.on("soundboardSound", ({ room }) => { delivered++; if (room !== rooms[Math.floor(index / 10)]) stray++; });
  }
  const before = await started.sample(), since = performance.now();
  let pulse = 0;
  while (performance.now() - since < 60_000) {
    const wave = rooms.flatMap((_, index) => {
      const base = index * 10;
      return [peers[base + pulse % 10], peers[base + (pulse + 4) % 10]];
    });
    for (const result of await Promise.allSettled(wave.map(({ socket }) => acknowledge(socket, "soundboardPlay", { sound: "test-pop" })))) {
      if (result.status === "rejected") errors++;
      else if (result.value.ok) accepted++;
      else if (/Warte|bereits/.test(result.value.error)) rejected++;
      else errors++;
    }
    pulse++;
    await new Promise((resolve) => setTimeout(resolve, 2100));
  }
  const after = await started.sample();
  const elapsedMs = Math.round(performance.now() - since);
  const cpuMs = Math.round((after.cpu.user - before.cpu.user + after.cpu.system - before.cpu.system) / 1000);
  const measuredNetwork = { receivedBytes, sentBytes };
  assert.equal(errors + stray, 0);
  assert.ok(accepted >= 75 && rejected >= 75);
  assert.equal(delivered, accepted * 10);
  await Promise.all(peers.slice(1).map(({ socket }) => {
    socket.emit("leaveVoiceRoom");
    return acknowledge(socket, "soundboardPlay", { sound: "test-pop" }).then((result) => assert.match(result.error, /Voice-Raum/));
  }));
  const isolated = await acknowledge(peers[0].socket, "soundboardPlay", { sound: "test-pop" });
  assert.ok(isolated.ok);
  assert.equal(delivered, accepted * 10 + 1);
  t.diagnostic(JSON.stringify({ clients: 30, rooms: 3, elapsedMs, accepted, rejected, delivered: delivered - 1, errors, stray,
    cpuMs, cpuPercentOfOneCore: (100 * cpuMs / elapsedMs).toFixed(2), rssBeforeMiB: Math.round(before.memory.rss / 1048576),
    rssAfterMiB: Math.round(after.memory.rss / 1048576), ...measuredNetwork, cleanup: "29 verlassen, eine Zustellung" }));
});

test("8D Spiele: private Einladungen, parallele Lobbys, Zugversion und Wiedereinstieg", { skip: !testMongo }, async (t) => {
  const { peers: [host, guest, outsider], connect } = await communityFixture(t, ["SpielHost", "SpielGast", "SpielAussen"]);
  const ask = (peer, event, data) => acknowledge(peer.socket, event, data);
  const created = await ask(host, "gameCreate", { type: "ttt", title: "Privates Spiel", private: true });
  const id = created.game.id;
  assert.ok((await ask(outsider, "gameJoin", { id })).error);
  assert.ok((await ask(outsider, "gameView", { id })).error);
  assert.equal((await ask(outsider, "gameHub")).rooms.length, 0);
  assert.equal((await ask(host, "gameHub")).rooms[0].hostName, host.doc.username);
  assert.equal(created.game.canStart, false);
  const invite = receive(guest.socket, "notificationsChanged", ({ newEntry }) => newEntry);
  assert.ok((await ask(host, "gameInvite", { id, username: guest.doc.username })).ok);
  await invite;
  assert.equal((await ask(guest, "notificationList")).rows[0].target, id);
  assert.equal((await ask(guest, "gameHub")).rooms[0].invited, true);
  assert.ok((await ask(guest, "gameJoin", { id })).game);
  assert.equal((await ask(guest, "notificationList")).rows.length, 0);
  const parallel = await ask(outsider, "gameCreate", { type: "four", title: "Parallel", private: false });
  assert.notEqual(parallel.game.id, id);
  const act = async (peer, action, input = {}) => {
    const { game } = await ask(peer, "gameView", { id });
    return ask(peer, "gameAct", { id, version: game.version, action, ...input });
  };
  await act(host, "ready");
  await act(guest, "ready");
  assert.equal((await ask(host, "gameView", { id })).game.canStart, true);
  assert.equal((await ask(guest, "gameView", { id })).game.canStart, false);
  assert.ok((await act(guest, "start")).error);
  assert.ok((await act(host, "start")).ok);
  const { game } = await ask(host, "gameView", { id });
  const concurrent = await Promise.all([0, 1].map((cell) => ask(host, "gameAct", { id, action: "move", cell, version: game.version })));
  assert.equal(concurrent.filter(({ ok }) => ok).length, 1);
  assert.ok((await act(host, "move", { cell: 2 })).error);
  guest.socket.disconnect();
  guest.socket = connect();
  await login(guest.socket, guest.doc.username, guest.token);
  assert.equal((await ask(guest, "gameView", { id })).game.state.turn, 1);
  for (const [peer, cell] of [[guest, 3], [host, 1], [guest, 4], [host, 2]]) assert.ok((await act(peer, "move", { cell })).ok);
  // The host's concurrent attempts are sent in order on one socket: the first occupies field 0.
  assert.equal((await ask(guest, "gameView", { id })).game.phase, "finished");
  await act(host, "again");
  await act(guest, "again");
  assert.equal((await ask(guest, "gameView", { id })).game.state.board.filter((piece) => piece !== null).length, 0);
  const left = receive(guest.socket, "gameState", ({ phase }) => phase === "finished");
  await act(host, "leave");
  assert.match((await left).reason, /beendet/);
});

if (process.env.CUCURI_RUN_MIXED_LOAD === "1") {
  test("9B.1 gemischte lokale Last mit 30 Clients über fünf Minuten", { timeout: 380_000 }, async (t) => {
    const { berlinDay, shiftDay } = require("../lib/berlin-calendar");
    const { db, peers, started, connect } = await communityFixture(t,
      Array.from({ length: 30 }, (_, index) => "MischLast" + index), { gameClock: true, loadProbe: true });
    const rooms = [(await request(peers[0].socket, "getVoiceRooms", "voiceRoomsList"))[0]._id];
    for (let index = 1; index < 3; index++) {
      rooms.push(String((await db.collection("voicerooms").insertOne({ name: "Testraum " + index })).insertedId));
    }
    let receivedBytes = 0, sentBytes = 0;
    async function join(peer, index) {
      const engine = peer.socket.io.engine;
      engine.on("packet", ({ data }) => { if (typeof data === "string") receivedBytes += Buffer.byteLength(data); });
      engine.on("packetCreate", ({ data }) => { if (typeof data === "string") sentBytes += Buffer.byteLength(data); });
      await request(peer.socket, "joinVoiceRoom", "voicePeers", { roomId: rooms[Math.floor(index / 10)] });
    }
    await Promise.all(peers.map(join));
    const today = berlinDay.format(new Date());
    const day = shiftDay(today, 1);
    const event = (await db.collection("class_calendar").insertOne(
      { title: "Synthetischer Termin", category: "event", status: "confirmed", day, end: day, time: "15:00" })).insertedId;
    await db.collection("class_calendar_reminders").insertMany(peers.slice(0, 6).map(({ doc }) => ({
      event, owner: String(doc._id), day, offset: 1, due: new Date(Date.now() + 40_000),
      expiresAt: new Date(Date.now() + 3600_000), sent: false,
    })));
    const [host, guest] = peers;
    const game = (await acknowledge(host.socket, "gameCreate", { title: "Lastprobe", type: "ttt", private: false })).game;
    const idle = (await acknowledge(guest.socket, "gameCreate", { title: "Inaktive Lastprobe", type: "ttt", private: false })).game;
    assert.ok((await acknowledge(guest.socket, "gameJoin", { id: game.id })).game);
    for (const peer of [host, guest]) {
      const { game: state } = await acknowledge(peer.socket, "gameView", { id: game.id });
      assert.ok((await acknowledge(peer.socket, "gameAct", { id: game.id, version: state.version, action: "ready" })).ok);
    }
    const ready = (await acknowledge(host.socket, "gameView", { id: game.id })).game;
    assert.ok((await acknowledge(host.socket, "gameAct", { id: game.id, version: ready.version, action: "start" })).ok);
    assert.equal((await acknowledge(host.socket, "gameView", { id: game.id })).game.phase, "playing");
    const before = await started.sample();
    const since = performance.now();
    const timing = {};
    let pulse = 0, reconnects = 0, rssPeak = before.memory.rss;
    const failures = [];
    async function measure(name, task) {
      const begin = performance.now();
      try { await task(); } catch (error) { failures.push({ name, type: error.name }); }
      (timing[name] ||= []).push(performance.now() - begin);
    }
    while (performance.now() - since < 300_000) {
      const index = pulse % peers.length;
      const peer = peers[index];
      const receiver = peers[Math.floor(index / 10) * 10 + (index + 1) % 10];
      const operations = [
        measure("chat", () => request(peer.socket, "chatMessage", "chatMessage", "Lastprobe " + pulse + " @" + receiver.doc.username)),
        measure("inbox", async () => assert.ok(Array.isArray((await acknowledge(receiver.socket, "notificationList")).rows))),
        measure("kalender", async () => assert.ok(Array.isArray((await acknowledge(peer.socket, "calendarList", { from: today, to: day })).entries))),
        measure("voice", () => {
          const relayed = receive(receiver.socket, "offer", ({ fromId }) => fromId === peer.socket.id);
          peer.socket.emit("offer", { targetId: receiver.socket.id, offer: { type: "offer", sdp: "v=0\r\n" } });
          return relayed;
        }),
        measure("spiel", async () => {
          const step = pulse % 10;
          const state = (await acknowledge(host.socket, "gameView", { id: game.id })).game;
          assert.ok(state);
          if (step < 5) {
            const player = state.players[state.state.turn];
            const peer = player?.name === guest.doc.username ? guest : host;
            assert.ok((await acknowledge(peer.socket, "gameAct", {
              id: game.id, version: state.version, action: "move", cell: [0, 3, 1, 4, 2][step],
            })).ok);
          } else if (step === 9) {
            assert.equal(state.phase, "finished");
            for (const peer of [host, guest]) {
              const { game: result } = await acknowledge(peer.socket, "gameView", { id: game.id });
              assert.ok((await acknowledge(peer.socket, "gameAct", { id: game.id, version: result.version, action: "again" })).ok);
            }
          }
        }),
      ];
      await Promise.all(operations);
      if (pulse % 10 === 9) {
        await measure("reconnect", async () => {
          peer.socket.disconnect();
          peer.socket = connect();
          await login(peer.socket, peer.doc.username, peer.token);
          await join(peer, index);
          reconnects++;
        });
        rssPeak = Math.max(rssPeak, (await started.sample()).memory.rss);
      }
      pulse++;
      await new Promise((resolve) => setTimeout(resolve, 2900));
    }
    const active = await started.sample();
    await started.gameStep(12 * 60_000 + 1);
    assert.ok((await acknowledge(guest.socket, "gameView", { id: idle.id })).error);
    const xpAccounts = await db.collection("users").countDocuments({ xp: { $gt: 0 } });
    const reminders = await db.collection("class_calendar_reminders").countDocuments({ event, sent: true });
    peers.forEach(({ socket }) => socket.disconnect());
    await new Promise((resolve) => setTimeout(resolve, 5000));
    const after = await started.sample();
    const latency = Object.fromEntries(Object.entries(timing).map(([name, values]) => {
      values.sort((a, b) => a - b);
      return [name, { samples: values.length, p95Ms: +values[Math.ceil(values.length * 0.95) - 1].toFixed(1), maxMs: +values.at(-1).toFixed(1) }];
    }));
    const rssMiB = (value) => Math.round(value / 1048576);
    t.diagnostic(JSON.stringify({ clients: 30, elapsedMs: Math.round(performance.now() - since - 5000),
      failures, reconnects, xpAccounts, reminders, idleLobbyCleaned: true, receivedBytes, sentBytes, latency,
      database: Object.fromEntries(Object.entries(active.commands).map(([key, count]) => [key, count - (before.commands[key] || 0)])),
      cpuMs: (active.cpu.user + active.cpu.system - before.cpu.user - before.cpu.system) / 1000,
      rss: { before: rssMiB(before.memory.rss), highestSample: rssMiB(Math.max(rssPeak, active.memory.rss)),
        active: rssMiB(active.memory.rss), after: rssMiB(after.memory.rss) } }));
    assert.deepEqual(failures, []);
    assert.ok(reconnects > 0);
    assert.equal(xpAccounts, 30);
    assert.equal(reminders, 6);
  });
}

test("8E.5 Spiele: abgelaufene Einladungen, Gastzugriff und Funktionsschalter", { skip: !testMongo }, async (t) => {
  const { origin, started, connect, peers: [host, member] } =
    await communityFixture(t, ["Divo", "SpielEinladung"], { gameClock: true });
  const route = await fetch(origin + "/games");
  assert.equal(route.status, 200);
  assert.match(await route.text(), /id="gamesPanel"/);
  const guest = connect();
  await request(guest, "gameHub", "authRequired");
  const { game } = await acknowledge(host.socket, "gameCreate", { title: "Läuft ab", type: "ttt", private: true });
  const { id } = game;
  const invited = receive(member.socket, "notificationsChanged", ({ newEntry }) => newEntry);
  assert.ok((await acknowledge(host.socket, "gameInvite", { id, username: member.doc.username })).ok);
  await invited;
  await started.gameStep(12 * 60_000 + 1);
  assert.equal((await acknowledge(member.socket, "gameHub")).rooms.length, 0);
  assert.ok((await acknowledge(member.socket, "gameJoin", { id })).error);
  const notice = (await acknowledge(member.socket, "notificationList")).rows[0];
  assert.equal(notice.details.invite, "expired");
  assert.ok((await acknowledge(member.socket, "notificationInvite", { id: notice.id, action: "accept" })).error);
  const response = await fetch(origin + "/api/admin/actions", { method: "POST",
    headers: { Authorization: "Bearer " + host.token, "Content-Type": "application/json" },
    body: JSON.stringify({ type: "system.feature", feature: "games", enabled: false, confirm: true }) });
  assert.equal(response.status, 200);
  assert.ok((await acknowledge(member.socket, "gameHub")).error);
  assert.ok((await acknowledge(member.socket, "gameCreate", { title: "Deaktiviert", type: "ttt", private: false })).error);
});

test("8E.5 Chromium: interne Navigation, private Lobby, Schachumwandlung und Wiedereinstieg", {
  skip: (!testMongo || !process.env.CUCURI_TEST_PLAYWRIGHT_PATH) && "MongoDB und Playwright erforderlich", timeout: 60000,
}, async (t) => {
  const { chromium } = require(process.env.CUCURI_TEST_PLAYWRIGHT_PATH);
  const { origin } = await communityFixture(t, ["TestHost", "TestSpieler"]);
  const browser = await chromium.launch({ executablePath: process.env.CUCURI_TEST_BROWSER_EXECUTABLE });
  t.after(() => browser.close());
  const open = async (username, mobile = false, target = "/", session = null) => {
    const page = await browser.newPage({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      isMobile: mobile, hasTouch: mobile, reducedMotion: "reduce" });
    page.setDefaultTimeout(7500);
    if (session) await page.addInitScript((data) => sessionStorage.setItem("cucuri_session", JSON.stringify(data)), session);
    await page.goto(origin + target);
    if (!session) {
      await page.locator("#loginUsername").fill(username);
      await page.locator("#loginPassword").fill(password);
      await page.locator("#loginBtn").click();
    }
    await page.locator("#communityGames").waitFor();
    return page;
  };
  const host = await open("TestHost");
  let member = await open("TestSpieler", true);
  const hub = host.locator("#gamesPanel");
  let mobileHub = member.locator("#gamesPanel");
  const visual = process.env.CUCURI_GAMES_VISUAL_DIR;
  const capture = async (page, label) => {
    if (visual) await page.screenshot({ path: path.join(visual, page.viewportSize().width + "-" + label + ".png"), animations: "disabled" });
  };
  await host.evaluate(() => { window.gamesTestMarker = true; });
  await host.locator("#communityCalendar").click();
  assert.match(new URL(host.url()).pathname, /^\/kalender/);
  await host.locator("#communityGames").click();
  await hub.getByRole("heading", { name: "Games Hub", exact: true }).waitFor();
  await hub.getByRole("button", { name: "Taktik", exact: true }).click();
  assert.equal(await hub.locator(".game-card:visible").count(), 2);
  await capture(host, "01b-filter");
  await hub.getByRole("button", { name: "Alle Spiele", exact: true }).click();
  await hub.getByRole("button", { name: "Spielen", exact: true }).click();
  assert.equal(new URL(host.url()).searchParams.get("spiel"), "chess");
  await host.goBack();
  await hub.getByRole("heading", { name: "Games Hub", exact: true }).waitFor();
  assert.ok(await host.evaluate(() => window.gamesTestMarker));
  await hub.getByRole("button", { name: "Spielen", exact: true }).click();
  await hub.getByRole("button", { name: "Lobby erstellen" }).click();
  await hub.getByLabel("Lobbyname").fill("Private Schachrunde");
  await hub.getByLabel("Sichtbarkeit").selectOption("private");
  await hub.getByLabel("Bedenkzeit pro Person").selectOption("5");
  await hub.getByRole("button", { name: "Lobby erstellen" }).click();
  await hub.getByRole("heading", { name: "Private Schachrunde" }).waitFor();
  assert.equal(await hub.getByRole("button", { name: "Spiel starten" }).isEnabled(), false);
  await capture(host, "10-privat");
  await hub.getByLabel("Gezielt einladen").fill("TestSpieler");
  await hub.getByRole("button", { name: "Einladen", exact: true }).click();
  await hub.getByText("Einladung gesendet.").waitFor();
  await member.locator("#communityBell").click();
  const accept = member.locator("#notificationsPanel").getByRole("button", { name: "Beitreten", exact: true });
  await accept.waitFor();
  await capture(member, "11-einladung");
  await accept.click();
  await mobileHub.getByRole("heading", { name: "Private Schachrunde" }).waitFor();
  await capture(member, "10-privat");
  assert.equal(await mobileHub.getByRole("button", { name: "Spiel starten" }).count(), 0);
  for (const panel of [hub, mobileHub]) {
    await panel.getByRole("button", { name: "Bereit", exact: true }).click();
    await panel.getByRole("button", { name: "Bereit zurücknehmen" }).waitFor();
  }
  await hub.getByRole("button", { name: "Spiel starten" }).click();
  assert.match(await hub.locator("[data-clock='0']").textContent(), /^[45]:\d\d$/);
  assert.equal(await mobileHub.locator(".chess-cell").first().getAttribute("aria-label"), "h1 Weiß Turm");
  const move = async (panel, from, to) => {
    await panel.getByRole("button", { name: new RegExp("^" + from + " ") }).click();
    await panel.locator(".chess-cell.legal").and(panel.getByRole("button", { name: new RegExp("^" + to + "( |$)") })).click();
  };
  for (const [index, [from, to]] of [["a2", "a4"], ["h7", "h5"], ["a4", "a5"], ["h5", "h4"], ["a5", "a6"],
    ["h4", "h3"], ["a6", "b7"], ["h3", "g2"], ["b7", "a8"]].entries()) await move(index % 2 ? mobileHub : hub, from, to);
  const picker = hub.getByRole("group", { name: "Bauernumwandlung" });
  await picker.waitFor();
  if (visual) await picker.scrollIntoViewIfNeeded();
  await capture(host, "12-umwandlung");
  await picker.getByRole("button", { name: "Dame" }).click();
  await hub.getByRole("button", { name: "a8 Weiß Dame" }).waitFor();
  const lobbyPath = new URL(member.url()).pathname + new URL(member.url()).search;
  const session = await member.evaluate(() => cucuriSession.load());
  await member.context().close();
  await hub.getByText(/Verbindung getrennt/).waitFor();
  await capture(host, "13-unterbrochen");
  member = await open("TestSpieler", true, lobbyPath, session);
  mobileHub = member.locator("#gamesPanel");
  await mobileHub.getByRole("button", { name: "a8 Weiß Dame" }).waitFor();
  await hub.getByText(/Verbindung getrennt/).waitFor({ state: "hidden" });
  host.once("dialog", (dialog) => dialog.dismiss());
  await hub.getByRole("link", { name: "Zum Chat" }).click();
  assert.equal(new URL(host.url()).pathname, "/games");
  member.once("dialog", (dialog) => dialog.accept());
  await mobileHub.getByRole("button", { name: "Aufgeben" }).click();
  await hub.getByText("Aufgabe", { exact: false }).first().waitFor();
});

test("8D Kalender: Berliner Zeit, mehrtägiger Termin, Freigabe und deduplizierte Erinnerung", { skip: !testMongo }, async (t) => {
  const { berlinTime, berlinDay, shiftDay } = require("../lib/berlin-calendar");
  assert.equal(berlinTime("2026-03-29", "02:30"), null);
  assert.equal(berlinTime("2026-10-25", "02:30").toISOString(), "2026-10-25T00:30:00.000Z");
  assert.equal(shiftDay("2026-12-31", 1), "2027-01-01");
  const { uri, db, origin, peers: [admin, proposer, viewer], connect, started } =
    await communityFixture(t, ["Divo", "Vorschlag", "KalenderLeser"], { loadProbe: true });
  const today = berlinDay.format(new Date());
  const end = shiftDay(today, 1);
  const event = { title: "Klassenprojekt", category: "event", day: today, end, details: "Testdaten" };
  assert.ok((await acknowledge(proposer.socket, "calendarSave", event)).ok);
  const query = { from: today, to: end };
  assert.equal((await acknowledge(viewer.socket, "calendarList", query)).entries.length, 0);
  const ownerPage = await acknowledge(proposer.socket, "calendarList", query);
  const id = ownerPage.entries[0].id;
  assert.equal(ownerPage.entries[0].status, "pending");
  await request(connect(), "calendarList", "authRequired", query);
  const approve = (token) => fetch(origin + "/api/admin/actions", { method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify({ type: "calendar.moderate", action: "approve", id, confirm: true }) });
  assert.equal((await approve(viewer.token)).status, 403);
  const updated = receive(proposer.socket, "notificationsChanged", ({ newEntry }) => newEntry);
  assert.equal((await approve(admin.token)).status, 200);
  await updated;
  assert.equal((await acknowledge(proposer.socket, "notificationList")).rows[0].kind, "calendarConfirmed");
  assert.equal((await acknowledge(viewer.socket, "calendarList", { from: end, to: end })).entries[0].end, end);
  assert.ok((await acknowledge(proposer.socket, "calendarSave", { ...event, id })).error);
  const notified = receive(viewer.socket, "notificationsChanged", ({ newEntry }) => newEntry);
  assert.ok((await acknowledge(viewer.socket, "calendarReminder", { id, offset: 1 })).ok);
  await notified;
  assert.ok((await acknowledge(viewer.socket, "calendarReminder", { id, offset: 1 })).ok);
  assert.equal(await db.collection("community_notifications").countDocuments({ recipient: String(viewer.doc._id), kind: "calendarReminder" }), 1);
  await started.stop();
  const reminders = db.collection("class_calendar_reminders");
  const owner = String(admin.doc._id);
  const reminder = await reminders.insertOne({ owner, event: new ObjectId(id), offset: 1, day: today,
    due: new Date(Date.now() - 600000), expiresAt: new Date(Date.now() + 3600000), sent: false });
  const restarted = await startServer(t, uri, { loadProbe: true });
  for (let attempt = 0; attempt < 30 && !(await reminders.findOne({ _id: reminder.insertedId }))?.sent; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal((await reminders.findOne({ _id: reminder.insertedId })).sent, true);
  assert.equal(await db.collection("community_notifications").countDocuments({ recipient: owner, kind: "calendarReminder" }), 1);
  await restarted.stop();
  const secondRestart = await startServer(t, uri, { loadProbe: true });
  assert.equal(await db.collection("community_notifications").countDocuments({ recipient: owner, kind: "calendarReminder" }), 1);
  await secondRestart.stop();
});

test("8E.4 Kalender und Import: Rechte, privater Termin, Erinnerungen, Wiederholung und Aktualisierung", { skip: !testMongo }, async (t) => {
  const { readFile } = require("node:fs/promises");
  const { berlinDay, shiftDay } = require("../lib/berlin-calendar");
  const { db, origin, peers: [admin, member, outsider], connect } = await communityFixture(t, ["Divo", "KalenderEigentuemer", "KalenderMitglied"]);
  const ask = (peer, action, data) => acknowledge(peer.socket, action, data);
  const text = await readFile(path.join(project, "test/fixtures/school-calendar.synthetic.json"), "utf8");
  const preview = (value) => ask(admin, "calendarImportPreview", { text: value });
  const commit = (draft, choices) => ask(admin, "calendarImportConfirm", { token: draft.token, confirm: true, choices });
  assert.ok((await ask(member, "calendarImportPreview", { text })).error);
  assert.ok((await ask(member, "calendarImportHistory")).error);
  await request(connect(), "calendarImportPreview", "authRequired", { text });
  assert.ok((await preview("a".repeat(25 * 1024))).error);
  const first = await preview(text);
  assert.equal(first.rows.length, 8);
  assert.equal(first.rows.filter(({ status }) => status === "new").length, 8);
  const choices = first.rows.map(({ index }) => ({ index, action: "create" }));
  assert.ok((await ask(admin, "calendarImportConfirm", { token: first.token, confirm: false, choices })).error);
  assert.ok((await ask(member, "calendarImportConfirm", { token: first.token, confirm: true, choices })).error);
  const concurrent = await Promise.all([commit(first, choices), commit(first, choices)]);
  assert.equal(concurrent.filter(({ created, replay }) => created === 8 && !replay).length, 1);
  assert.equal(concurrent.filter(({ created, replay }) => created === 8 && replay).length, 1);
  const again = await preview(text.replace("Testbasar", " Testbasar  "));
  assert.equal(again.rows.filter(({ status }) => status === "duplicate").length, 8);
  const repeat = await commit(again, []);
  assert.equal(repeat.created, 0);
  assert.equal(repeat.duplicates, 8);
  assert.equal(await db.collection("class_calendar").countDocuments({ sourceType: "school_portal_manual" }), 8);
  const imported = (await ask(member, "calendarList", { from: "2026-12-15", to: "2027-01-02" })).entries;
  assert.equal(imported.find(({ title }) => title === "Testferien").end, "2026-12-31");
  assert.equal(imported.find(({ title }) => title === "Testkonzert").endTime, "");
  const day = shiftDay(berlinDay.format(new Date()), 8);
  const original = { title: "Testveranstaltung", day, time: "15:30", endTime: "16:00", category: "event" };
  const versioned = (entry) => JSON.stringify({ version: 1, sourceType: "school_portal_manual", events: [entry] });
  assert.equal((await commit(await preview(versioned(original)), [{ index: 0, action: "create" }])).created, 1);
  const eventId = (await ask(member, "calendarList", { from: day, to: day })).entries.find(({ title }) => title === original.title).id;
  const secondTab = { socket: connect() };
  await login(secondTab.socket, member.doc.username, member.token);
  const update = receive(secondTab.socket, "calendarChanged");
  assert.ok((await ask(member, "calendarReminder", { id: eventId, offset: "15m" })).ok);
  await update;
  assert.equal((await ask(secondTab, "calendarList", { target: eventId })).reminder, "15m");
  const edit = await preview(versioned({ ...original, time: "14:30" }));
  assert.equal(edit.rows[0].status, "changed");
  const updatedImport = await commit(edit, [{ index: 0, action: "update", target: eventId }]);
  assert.equal(updatedImport.updated, 1, updatedImport.error);
  const revised = await ask(member, "calendarList", { target: eventId });
  assert.equal(revised.event.time, "14:30");
  assert.equal(revised.reminder, "15m");
  assert.equal((await ask(admin, "calendarImportHistory")).batches.length, 4);
  assert.equal(await db.collection("admin_audit").countDocuments({ type: "calendar.import" }), 4);

  const privateInput = { title: "Persönlicher Testtermin", day, allDay: true, category: "other", visibility: "private" };
  const privateEvent = await ask(member, "calendarSave", privateInput);
  assert.ok(privateEvent.ok);
  const id = privateEvent.id;
  for (const peer of [admin, outsider]) {
    assert.ok((await ask(peer, "calendarList", { target: id })).error);
    assert.equal((await ask(peer, "calendarList", { from: day, to: day })).entries.some((row) => row.id === id), false);
    assert.ok((await ask(peer, "calendarReminder", { id, offset: "start" })).error);
  }
  const snapshot = await fetch(origin + "/api/admin/state", { headers: { Authorization: "Bearer " + admin.token } });
  assert.equal(snapshot.status, 200);
  assert.ok(!(await snapshot.text()).includes(privateInput.title));
  assert.ok((await ask(admin, "calendarAdminAction", { action: "remove", id, confirm: true })).error);
  assert.ok((await ask(member, "calendarReminder", { id, offset: "1w" })).ok);
  await db.collection("community_notifications").insertOne({ recipient: String(member.doc._id), kind: "calendarReminder",
    target: id, distinct: "", at: new Date(), expiresAt: new Date(Date.now() + 60000), read: false, removed: false });
  assert.equal((await ask(member, "notificationList")).rows.some((item) => item.target === id), false);
  assert.ok((await ask(member, "calendarSave", { ...privateInput, id, title: "Privat bearbeitet" })).ok);
  assert.equal((await ask(member, "calendarList", { target: id })).event.title, "Privat bearbeitet");
  assert.ok((await ask(member, "calendarSave", { id, action: "withdraw" })).ok);
  assert.equal(await db.collection("class_calendar_reminders").countDocuments({ event: new ObjectId(id) }), 0);
});

test("8E.4 Chromium: Kalenderroute, Monat, Woche, Stimme, Bildschirmfreigabe und Importauswahl", {
  skip: (!testMongo || !process.env.CUCURI_TEST_PLAYWRIGHT_PATH) && "MongoDB und Playwright erforderlich", timeout: 60000,
}, async (t) => {
  const { chromium } = require(process.env.CUCURI_TEST_PLAYWRIGHT_PATH);
  const { berlinDay, shiftDay } = require("../lib/berlin-calendar");
  const { origin, peers: [admin, member] } = await communityFixture(t, ["Divo", "KalenderDemo"]);
  const localDay = berlinDay.format(new Date());
  const [a, b] = ["Zeitraster Schach", "Zeitraster Hausaufgabe"];
  for (const [title, time, endTime] of [[a, "09:00", "10:00"], [b, "09:15", "10:30"]]) {
    const saved = await acknowledge(admin.socket, "calendarAdminAction", { action: "publish", confirm: true,
      title, day: localDay, time, endTime, category: "event" });
    assert.ok(saved.ok, saved.error);
  }
  const browser = await chromium.launch({ executablePath: process.env.CUCURI_TEST_BROWSER_EXECUTABLE,
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
  t.after(() => browser.close());
  const desktop = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const phone = await browser.newPage({ viewport: { width: 390, height: 800 }, reducedMotion: "reduce", isMobile: true, hasTouch: true });
  const bugs = [];
  for (const tab of [desktop, phone]) {
    tab.setDefaultTimeout(7500);
    tab.on("pageerror", (error) => bugs.push(error.message));
  }
  await desktop.addInitScript(() => {
    navigator.mediaDevices.getDisplayMedia = async () => {
      const fixture = document.createElement("canvas");
      window.calendarScreenFixture = fixture.captureStream(10);
      return window.calendarScreenFixture;
    };
  });
  const signIn = async (tab, username, pathname) => {
    await tab.goto(origin + pathname);
    await tab.locator("#loginUsername").fill(username);
    await tab.locator("#loginPassword").fill(password);
    await tab.locator("#loginBtn").click();
    await tab.locator("#communityCalendar").waitFor();
  };
  await signIn(desktop, admin.doc.username, "/");
  const voice = desktop.locator("#voiceSidebar");
  await voice.getByRole("button", { name: "Voice beitreten" }).click();
  await voice.getByRole("button", { name: "Im Voice verbunden" }).waitFor();
  await voice.getByRole("button", { name: "Bildschirm teilen", exact: true }).click();
  await desktop.locator("#screenShareConsent").getByRole("button", { name: "Freigabe auswählen" }).click();
  await voice.getByRole("button", { name: "Vorschau öffnen" }).waitFor();
  await desktop.evaluate(() => { window.calendarNavigationMarker = 1; });
  await desktop.locator("#communityCalendar").click();
  const page = desktop.locator("#calendarPanel");
  await page.getByRole("heading", { name: "Klassenkalender", exact: true }).waitFor();
  assert.equal(new URL(desktop.url()).pathname, "/kalender");
  assert.equal(await desktop.evaluate(() => window.calendarNavigationMarker), 1);
  assert.ok(await desktop.evaluate(() => window.calendarScreenFixture.getVideoTracks()[0].readyState === "live"));
  const calendarVoice = page.getByRole("button", { name: "Voice", exact: true });
  await calendarVoice.click();
  await desktop.locator("#voicePanelMobile").getByRole("button", { name: "Im Voice verbunden" }).waitFor();
  await calendarVoice.click();
  await page.getByRole("button", { name: "Woche", exact: true }).click();
  const firstSlot = page.locator(".calendar-hour-event").filter({ hasText: a });
  await firstSlot.waitFor();
  await desktop.waitForFunction(([first, second]) => {
    const slots = [...document.querySelectorAll(".calendar-hour-event")];
    const left = slots.find((slot) => slot.textContent.includes(first));
    const right = slots.find((slot) => slot.textContent.includes(second));
    return left && right && Math.abs(left.getBoundingClientRect().x - right.getBoundingClientRect().x) >= 8;
  }, [a, b]);
  await page.getByRole("button", { name: "Nächster Zeitraum" }).click();
  await firstSlot.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "Vorheriger Zeitraum" }).click();
  await firstSlot.waitFor();
  await desktop.goBack({ waitUntil: "commit" });
  await desktop.locator("#messages").waitFor();
  assert.equal(await desktop.evaluate(() => window.calendarNavigationMarker), 1);
  await voice.getByRole("button", { name: "Im Voice verbunden" }).waitFor();
  await desktop.locator("#communityCalendar").click();
  await firstSlot.waitFor();
  await page.getByLabel("Kategorienfilter").selectOption("holiday");
  await firstSlot.waitFor({ state: "hidden" });
  await page.getByLabel("Kategorienfilter").selectOption("");
  await firstSlot.waitFor();
  await page.getByRole("button", { name: "Schultermine importieren", exact: true }).click();
  const importDay = shiftDay(localDay, 3);
  const source = page.getByLabel("Kopierte Terminliste oder JSON-Datei");
  await source.fill("{");
  await page.getByRole("button", { name: "Vorschau erstellen", exact: true }).click();
  await page.getByText("Die JSON-Datei ist ungültig.", { exact: true }).waitFor();
  await source.fill(importDay + "\n18:00 Kurzer Bühnenabend\n19:30 Langer Bühnenabend");
  await page.getByRole("button", { name: "Vorschau erstellen", exact: true }).click();
  const visual = process.env.CUCURI_POLISH_VISUAL_DIR;
  if (visual) {
    await page.getByRole("checkbox", { name: "Kurzer Bühnenabend auswählen" }).waitFor();
    await desktop.screenshot({ path: path.join(visual, "1440-schulimport-vorschau.png"), animations: "disabled" });
  }
  await page.getByRole("checkbox", { name: "Kurzer Bühnenabend auswählen" }).check();
  await page.getByRole("checkbox", { name: /Ich habe die Auswahl geprüft/ }).check();
  await page.getByRole("button", { name: "Auswahl verbindlich importieren", exact: true }).click();
  await page.getByText(/1 neu gespeichert.*1 nicht ausgewählt/).waitFor();
  const entries = (await acknowledge(member.socket, "calendarList", { from: importDay, to: importDay })).entries;
  assert.deepEqual(entries.map(({ title }) => title), ["Kurzer Bühnenabend"]);
  assert.ok(await desktop.evaluate(() => window.calendarScreenFixture.getVideoTracks()[0].readyState === "live"));

  await signIn(phone, member.doc.username, "/kalender?termin=" + entries[0].id);
  const mobile = phone.locator("#calendarPanel");
  const sheet = mobile.locator(".calendar-detail");
  await sheet.getByRole("heading", { name: "Kurzer Bühnenabend", exact: true }).waitFor();
  assert.equal(await sheet.getAttribute("aria-modal"), "true");
  assert.equal(await mobile.locator("#calendarImport").isVisible(), false);
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await sheet.getByRole("button", { name: "Termindetails schließen" }).tap();
  await mobile.getByRole("button", { name: "Termin vorschlagen", exact: true }).tap();
  await mobile.getByLabel("Titel", { exact: true }).fill("Vorschlag für 8c");
  await mobile.getByRole("button", { name: "Vorschlag speichern", exact: true }).click();
  await mobile.getByText("Vorschlag gespeichert.", { exact: true }).waitFor();
  assert.deepEqual(bugs, []);
});

test("8D Benachrichtigungen: Empfänger, mehrere Tabs, Einstellungen und verlorene Ziele", { skip: !testMongo }, async (t) => {
  const { peers: [person, sender, outsider], connect } = await communityFixture(t, ["Empfang", "Sendet", "Aussen"]);
  const otherTab = connect();
  await login(otherTab, person.doc.username, person.token);
  const note = receive(otherTab, "notificationsChanged", ({ newEntry }) => newEntry);
  const sent = await request(sender.socket, "chatMessage", "chatMessage", "@Empfang @Empfang Guten Morgen");
  await note;
  const inbox = await acknowledge(person.socket, "notificationList");
  assert.equal(inbox.unread, 1);
  assert.equal(inbox.rows[0].target, sent._id);
  assert.equal((await acknowledge(outsider.socket, "notificationList")).unread, 0);
  await acknowledge(outsider.socket, "notificationChange", { id: inbox.rows[0].id, action: "read" });
  assert.equal((await acknowledge(otherTab, "notificationList")).unread, 1);
  const sync = receive(otherTab, "notificationsChanged", ({ newEntry }) => !newEntry);
  await acknowledge(person.socket, "notificationChange", { id: inbox.rows[0].id, action: "read" });
  await sync;
  assert.equal((await acknowledge(otherTab, "notificationList")).unread, 0);
  assert.ok((await acknowledge(person.socket, "notificationSettings", {
    sound: true, quiet: true, categories: { ...inbox.prefs.categories, mention: false },
  })).ok);
  await request(sender.socket, "chatMessage", "chatMessage", "@Empfang Zweite Nachricht");
  assert.equal((await acknowledge(otherTab, "notificationList")).prefs.quiet, true);
  await acknowledge(sender.socket, "chatMutate", { id: sent._id, action: "delete" });
  assert.deepEqual((await acknowledge(otherTab, "notificationList")).rows, []);
});

test("8E.3 Inbox-Server: private Vorschauen, Filter, Einladung und parallele Einstellungen", { skip: !testMongo }, async (t) => {
  const { db, peers: [host, member, outsider], connect } = await communityFixture(t, ["InboxHost", "InboxLeser", "InboxAussen"]);
  const ask = (peer, event, input) => acknowledge(peer.socket, event, input);
  const tab = { socket: connect() };
  await login(tab.socket, member.doc.username, member.token);
  const sendInvite = async (label) => {
    const id = (await ask(host, "gameCreate", { type: "ttt", title: label, private: true })).game.id;
    const ready = receive(tab.socket, "notificationsChanged", ({ newEntry }) => newEntry);
    assert.ok((await ask(host, "gameInvite", { id, username: member.doc.username })).ok);
    await ready;
    const note = (await ask(member, "notificationList")).rows.find((item) => item.target === id);
    return { id, note };
  };
  const accepted = await sendInvite("Private Inbox-Runde");
  assert.equal(accepted.note.details.title, "Private Inbox-Runde");
  assert.equal(accepted.note.details.invite, "active");
  const action = (peer, invite, decision) => ask(peer, "notificationInvite", { id: invite.note.id, action: decision });
  assert.ok((await action(outsider, accepted, "accept")).error);
  await request(connect(), "notificationInvite", "authRequired", { id: accepted.note.id, action: "accept" });
  const race = await Promise.all([action(tab, accepted, "accept"), action(member, accepted, "accept")]);
  assert.equal(race.filter((response) => response.ok).length, 1);
  assert.equal((await ask(member, "gameView", { id: accepted.id })).game.players.length, 2);
  assert.equal((await ask(member, "notificationList", { unreadOnly: true })).unread, 0);
  const declined = await sendInvite("Ablehnen");
  assert.ok((await action(tab, declined, "decline")).ok);
  assert.ok((await ask(member, "gameJoin", { id: declined.id })).error);
  const renewed = receive(tab.socket, "notificationsChanged", ({ newEntry }) => newEntry);
  assert.ok((await ask(host, "gameInvite", { id: declined.id, username: member.doc.username })).ok);
  await renewed;
  const renewedNote = (await ask(member, "notificationList", { unreadOnly: true })).rows.find((item) => item.target === declined.id);
  assert.notEqual(renewedNote.id, declined.note.id);
  assert.ok((await action(member, declined, "accept")).error);
  assert.ok((await action(member, { note: renewedNote }, "decline")).ok);
  const expired = await sendInvite("Privater Titel nach Ablauf");
  await ask(host, "gameAct", { id: expired.id, action: "leave" });
  const expiredNote = (await ask(member, "notificationList", { unreadOnly: true })).rows.find((item) => item.id === expired.note.id);
  assert.deepEqual(expiredNote.details, { invite: "expired" });
  assert.match((await action(member, expired, "accept")).error, /nicht mehr verfügbar/);
  assert.equal((await ask(outsider, "notificationList")).rows.length, 0);
  const sends = await Promise.all([
    ask(member, "notificationSettings", { group: "calendar", enabled: false }),
    ask(tab, "notificationSettings", { group: "sound", enabled: true }),
  ]);
  assert.ok(sends.every((result) => result.ok));
  const settings = (await ask(tab, "notificationList", { summary: true })).prefs;
  assert.equal(settings.sound, true);
  assert.equal(settings.categories.calendarReminder, false);
  assert.equal(settings.categories.calendarConfirmed, false);
  assert.ok((await ask(member, "notificationSettings", { group: "__proto__", enabled: true })).error);
  const notified = receive(tab.socket, "notificationsChanged", ({ newEntry }) => newEntry);
  const message = await request(host.socket, "chatMessage", "chatMessage", "@InboxLeser @InboxLeser <b>Ausgangstext</b>");
  await notified;
  const listed = (await ask(member, "notificationList")).rows.filter((item) => item.target === message._id);
  assert.equal(listed.length, 1);
  assert.equal(listed[0].details.excerpt, "@InboxLeser @InboxLeser <b>Ausgangstext</b>");
  assert.ok(!JSON.stringify(listed[0]).includes(String(host.doc._id)));
  await ask(host, "chatMutate", { id: message._id, action: "delete" });
  assert.equal((await ask(member, "notificationList")).rows.some((item) => item.target === message._id), false);
  assert.equal(await db.collection("community_notifications").countDocuments({ target: message._id }), 1);
  assert.ok((await ask(tab, "notificationChange", { action: "all" })).ok);
  assert.equal((await ask(member, "notificationList", { unreadOnly: true })).unread, 0);
  assert.ok((await ask(member, "notificationChange", { id: expired.note.id, action: "remove" })).ok);
  assert.equal((await ask(tab, "notificationList")).rows.some((item) => item.id === expired.note.id), false);
});

test("8E.3 Chromium: Dropdown, Bottom Sheet, Tab-Synchronisierung und Navigation", {
  skip: (!testMongo || !process.env.CUCURI_TEST_PLAYWRIGHT_PATH) && "MongoDB und Playwright erforderlich", timeout: 60000,
}, async (t) => {
  const { chromium } = require(process.env.CUCURI_TEST_PLAYWRIGHT_PATH);
  const { db, origin, peers: [host, member] } = await communityFixture(t, ["MaximilianLangname20", "InboxLeser"]);
  const recipient = String(member.doc._id);
  const inbox = db.collection("community_notifications");
  const at = new Date(), expiresAt = new Date(+at + 86_400_000);
  const seedNote = (kind, target, read = false) => ({ recipient, kind, target: String(target), distinct: "",
    at, expiresAt, read, removed: false, source: null });
  const notices = Array.from({ length: 24 }, (_, i) => ({ _id: new ObjectId(), kind: "announcement", msg: "Projectwochen-Info " + i }));
  await db.collection("messages").insertMany(notices);
  await inbox.insertMany(notices.map((entry) => seedNote("announcement", entry._id, true)));
  const calendarId = new ObjectId();
  await db.collection("class_calendar").insertOne({ _id: calendarId, status: "confirmed", title: "Testtermin im Kalender",
    category: "event", day: "2026-12-19", end: "2026-12-19", time: "09:30" });
  await inbox.insertOne(seedNote("calendarConfirmed", calendarId));
  const browser = await chromium.launch({ executablePath: process.env.CUCURI_TEST_BROWSER_EXECUTABLE,
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
  t.after(() => browser.close());
  const desktop = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const phone = await browser.newPage({ viewport: { width: 320, height: 660 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" });
  const errors = [];
  for (const page of [desktop, phone]) {
    page.on("pageerror", (error) => errors.push(error.message));
    page.setDefaultTimeout(7500);
  }
  await desktop.addInitScript(() => {
    navigator.mediaDevices.getDisplayMedia = async () => {
      const fixture = document.createElement("canvas");
      window.inboxScreenFixture = fixture.captureStream(10);
      return window.inboxScreenFixture;
    };
  });
  await desktop.goto(origin);
  await desktop.locator("#loginUsername").fill(member.doc.username);
  await desktop.locator("#loginPassword").fill(password);
  await desktop.locator("#loginBtn").click();
  const bell = desktop.locator("#communityBell"), panel = desktop.locator("#notificationsPanel");
  const mobile = phone.locator("#notificationsPanel"), phoneBell = phone.locator("#communityBell");
  await bell.locator("span").getByText("1", { exact: true }).waitFor();
  const session = await desktop.evaluate(() => localStorage.getItem("cucuri_session"));
  await phone.addInitScript((value) => sessionStorage.setItem("cucuri_session", value), session);
  await phone.goto(origin);
  await phoneBell.locator("span").getByText("1", { exact: true }).waitFor();
  await desktop.bringToFront();
  const voice = desktop.locator("#voiceSidebar");
  await voice.getByRole("button", { name: "Voice beitreten" }).click();
  await voice.getByRole("button", { name: "Im Voice verbunden" }).waitFor();
  await voice.getByRole("button", { name: "Bildschirm teilen", exact: true }).click();
  await desktop.locator("#screenShareConsent").getByRole("button", { name: "Freigabe auswählen" }).click();
  await voice.getByRole("button", { name: "Vorschau öffnen" }).waitFor();
  await desktop.locator("#communityGames").click();
  await desktop.locator("#gamesPanel").getByRole("heading", { name: "Games Hub", exact: true }).waitFor();
  const gamesVoice = desktop.locator("#gamesPanel .games-voice");
  await gamesVoice.click();
  await desktop.locator("#voicePanelMobile").getByRole("button", { name: "Im Voice verbunden" }).waitFor();
  assert.ok(await desktop.evaluate(() => window.inboxScreenFixture.getVideoTracks()[0].readyState === "live"));
  await gamesVoice.click();
  await desktop.locator("#gamesPanel .games-home").click();
  await voice.getByRole("button", { name: "Vorschau öffnen" }).waitFor();
  await bell.press("Enter");
  await panel.waitFor();
  assert.equal(await bell.getAttribute("aria-expanded"), "true");
  await panel.locator(".notification-row").nth(19).waitFor();
  assert.equal(await panel.locator(".notification-row").count(), 20);
  assert.equal(await bell.locator("span").textContent(), "1");
  assert.equal(await desktop.locator("#notificationBackdrop").isVisible(), false);
  assert.ok(await desktop.evaluate(() => window.inboxScreenFixture.getVideoTracks()[0].readyState === "live"));
  assert.equal(await voice.getByRole("button", { name: "Im Voice verbunden" }).isVisible(), true);
  const bounds = await panel.boundingBox(), anchor = await bell.boundingBox();
  assert.ok(bounds.y >= anchor.y + anchor.height && bounds.y <= anchor.y + anchor.height + 12);
  assert.ok(bounds.x > 0 && bounds.width >= 360 && bounds.width <= 400 && bounds.x + bounds.width < 1440);
  await desktop.keyboard.press("ArrowRight");
  await panel.getByRole("tab", { name: "Ungelesen", selected: true }).waitFor();
  await panel.getByText("Testtermin im Kalender", { exact: true }).waitFor();
  await desktop.keyboard.press("Escape");
  await panel.waitFor({ state: "hidden" });
  assert.equal(await bell.evaluate((element) => document.activeElement === element), true);
  await bell.click();
  await desktop.locator("#messageInput").click();
  await panel.waitFor({ state: "hidden" });
  assert.equal(await desktop.locator("#messageInput").evaluate((element) => document.activeElement === element), true);
  await bell.click();
  await panel.getByRole("tab", { name: "Alle", exact: true }).click();
  await panel.getByRole("button", { name: "Weitere laden" }).click();
  await panel.locator(".notification-row").nth(24).waitFor();
  const scroller = panel.locator(".notification-scroll");
  const before = await scroller.evaluate((element) => {
    element.scrollTop = 530;
    const top = element.getBoundingClientRect().top;
    const row = [...element.querySelectorAll(".notification-row")].find((item) => item.getBoundingClientRect().bottom > top + 1);
    return row.dataset.note;
  });
  const created = await request(host.socket, "chatMessage", "chatMessage", "@InboxLeser " + "lang".repeat(34) + " <b>Text</b>");
  await bell.locator("span").getByText("2", { exact: true }).waitFor();
  await phoneBell.locator("span").getByText("2", { exact: true }).waitFor();
  const row = panel.locator(".notification-row[data-target='" + created._id + "']");
  await row.waitFor();
  assert.equal(await row.locator("mark").textContent(), "@InboxLeser");
  assert.equal(await row.locator(".notification-excerpt b").count(), 0);
  assert.equal(await scroller.evaluate((element) => {
    const top = element.getBoundingClientRect().top;
    return [...element.querySelectorAll(".notification-row")].find((item) => item.getBoundingClientRect().bottom > top + 1).dataset.note;
  }), before);
  await phoneBell.tap();
  await mobile.waitFor();
  assert.equal(await mobile.getAttribute("aria-modal"), "true");
  assert.ok(await mobile.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    return bounds.width === innerWidth && Math.abs(bounds.bottom - innerHeight) <= 1 && element.scrollWidth <= innerWidth;
  }));
  await mobile.locator(".notification-row[data-target='" + created._id + "'] .notification-target").tap();
  await mobile.waitFor({ state: "hidden" });
  await phone.locator("#messages .chat-highlight[data-mid='" + created._id + "']").waitFor();
  await bell.locator("span").getByText("1", { exact: true }).waitFor();
  await phoneBell.tap();
  await mobile.getByText("Testtermin im Kalender", { exact: true }).tap();
  await mobile.waitFor({ state: "hidden" });
  await phone.locator("#calendarPanel .calendar-detail").getByRole("heading", { name: "Testtermin im Kalender", exact: true }).waitFor();
  await phone.keyboard.press("Escape");
  await bell.locator("span").waitFor({ state: "hidden" });
  await phoneBell.tap();
  await mobile.getByText("Testtermin im Kalender", { exact: true }).waitFor();
  await db.collection("class_calendar").deleteOne({ _id: calendarId });
  await mobile.getByText("Testtermin im Kalender", { exact: true }).tap();
  await phone.locator("#calendarPanel").getByText("Der Termin ist nicht mehr verfügbar.", { exact: true }).waitFor();
  await phone.keyboard.press("Escape");
  const edit = (page) => page.locator("#notificationsPanel").getByRole("button", { name: "Benachrichtigungseinstellungen" });
  await edit(desktop).click();
  const quiet = (page) => page.locator("#notificationsPanel").getByRole("switch", { name: "Ruhemodus" });
  await quiet(desktop).check();
  await phoneBell.tap();
  await edit(phone).tap();
  await phone.waitForFunction(() => document.querySelector('.notification-preferences input[name=quiet]:checked'));
  await desktop.locator("#notificationsPanel").getByRole("button", { name: "Zurück", exact: true }).click();
  for (const name of ["Ablehnen", "Beitreten"]) {
    const id = (await acknowledge(host.socket, "gameCreate", { type: "ttt", title: "Runde zum " + name, private: true })).game.id;
    await acknowledge(host.socket, "gameInvite", { id, username: member.doc.username });
    const invite = panel.locator(".notification-row[data-target='" + id + "']");
    await invite.getByRole("button", { name, exact: true }).click();
    if (name === "Beitreten") await desktop.locator("#gamesPanel").getByText("Runde zum Beitreten", { exact: true }).first().waitFor();
    else await invite.getByText("Einladung abgelehnt.", { exact: true }).waitFor();
  }
  assert.deepEqual(errors, []);
});

test("8D Suche: deutscher Text, Datumsfilter, Cursor und gesperrte Daten", { skip: !testMongo }, async (t) => {
  const { db, peers: [admin, author, reader], connect } = await communityFixture(t, ["Divo", "SuchAutor", "Leser"]);
  const base = ObjectId.createFromTime(Date.parse("2026-03-29T22:00:00Z") / 1000).toHexString().slice(0, 8);
  const rows = Array.from({ length: 14 }, (_, index) => ({
    _id: new ObjectId(base + index.toString(16).padStart(16, "0")), username: author.doc.username,
    authorId: author.doc._id, msg: "Grüne Häuser · " + index,
  }));
  await db.collection("messages").insertMany(rows);
  const search = (value) => acknowledge(reader.socket, "chatSearch", value);
  const filter = { term: "GRUNE", author: "suchautor", from: "2026-03-30", to: "2026-03-30", order: "old" };
  const first = await search(filter);
  assert.equal(first.total, 14);
  assert.equal(first.rows.length, 12);
  assert.equal(first.rows[0].id, String(rows[0]._id));
  assert.equal((await search({ ...filter, cursor: first.cursor })).rows.length, 2);
  assert.equal((await search({ ...filter, to: "2026-03-29", from: "" })).rows.length, 0);
  assert.ok((await search({ term: { $ne: "" } })).error);
  await request(connect(), "chatSearch", "authRequired", filter);
  await request(connect(), "chatSearchAuthors", "authRequired", { prefix: "Such" });
  const authors = () => acknowledge(reader.socket, "chatSearchAuthors", { prefix: "such" });
  assert.deepEqual((await authors()).names, ["SuchAutor"]);
  await request(admin.socket, "adminDeleteMessage", "adminActionResult", { id: String(rows[0]._id), confirm: true });
  assert.equal((await search(filter)).rows[0].id, String(rows[1]._id));
  await request(reader.socket, "setUserBlocked", "moderationFeedback", { username: author.doc.username, blocked: true });
  assert.equal((await search(filter)).total, 0);
  assert.deepEqual((await authors()).names, []);
  assert.match((await acknowledge(reader.socket, "chatTarget", { id: String(rows[1]._id), search: true })).error, /nicht verfügbar/);
});

test("8E.2 Browsersuche: Filter, Leseposition, ältere Treffer und getrennte Sitzungen", {
  skip: (!testMongo || !process.env.CUCURI_TEST_PLAYWRIGHT_PATH) && "MongoDB und Playwright erforderlich", timeout: 60000,
}, async (t) => {
  const { chromium } = require(process.env.CUCURI_TEST_PLAYWRIGHT_PATH);
  const { db, origin, peers: [admin, author, reader] } = await communityFixture(t, ["Divo", "MaximilianLangname20", "SuchLeser"]);
  const base = ObjectId.createFromTime(Date.parse("2026-03-29T22:00:00Z") / 1000).toHexString().slice(0, 8);
  const rows = Array.from({ length: 75 }, (_, index) => ({
    _id: new ObjectId(base + index.toString(16).padStart(16, "0")), username: author.doc.username,
    authorId: author.doc._id, avatar: "🌿",
    msg: "Grüne Suchnotiz " + index + " <strong>Text</strong> " + "lang".repeat(16),
  }));
  await db.collection("messages").insertMany(rows);
  const browser = await chromium.launch({ executablePath: process.env.CUCURI_TEST_BROWSER_EXECUTABLE });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, hasTouch: true, reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const signIn = async (username) => {
    await page.locator("#loginUsername").fill(username);
    await page.locator("#loginPassword").fill(password);
    await page.locator("#loginBtn").click();
    await page.locator("#messageInput:enabled").waitFor();
  };
  await page.goto(origin);
  await signIn(reader.doc.username);
  const panel = page.locator("#chatSearchPanel");
  const term = panel.getByLabel("Nachrichten suchen", { exact: true });
  const quick = page.locator("#chatSearchQuick");
  const searchToggle = page.locator("#chatSearchOpen");
  const visibleFields = page.locator("#chatSearchQuick:visible, #chatSearchTerm:visible");
  const toolbarHeight = () => page.locator(".community-chat-tools").evaluate((node) => node.offsetHeight);
  const screenshotDir = process.env.CUCURI_SCREENSHOT_DIR;
  const captureSearch = async (label) => {
    if (screenshotDir) await page.screenshot({ path: path.join(screenshotDir, "nachher", label + ".png") });
  };
  const filter = panel.getByRole("button", { name: "Filter", exact: true });
  const hits = panel.locator(".chat-search-result");
  const chatRow = (index) => page.locator(`#messages .message[data-mid="${rows[index]._id}"]`);
  assert.equal(await chatRow(7).count(), 0);
  const anchor = async (move) => page.locator("#messages").evaluate((node, move) => {
    if (move) node.scrollTop = 470;
    const top = node.getBoundingClientRect().top;
    const first = [...node.querySelectorAll(".message")].find((item) => item.getBoundingClientRect().bottom > top);
    return [first?.dataset.mid, Math.round(first?.getBoundingClientRect().top - top)];
  }, move);
  const reading = await anchor(true);
  const assertReadingAnchor = async () => {
    const [messageId, offset] = await anchor(false);
    assert.equal(messageId, reading[0]);
    assert.ok(Math.abs(offset - reading[1]) <= 1, "Browser-Rundung darf den Chat-Anker höchstens um einen Pixel versetzen.");
  };
  const closedToolbarHeight = await toolbarHeight();
  assert.equal(await visibleFields.count(), 1);
  assert.equal(await quick.isVisible(), true);
  assert.equal(await searchToggle.isVisible(), false);
  await quick.focus();
  await page.keyboard.press("Control+k");
  await term.waitFor();
  assert.equal(await term.evaluate((node) => document.activeElement === node), true);
  assert.equal(await visibleFields.count(), 1);
  assert.equal(await quick.isVisible(), false);
  assert.equal(await searchToggle.isVisible(), true);
  assert.equal(await searchToggle.getAttribute("aria-expanded"), "true");
  assert.equal(await toolbarHeight(), closedToolbarHeight);
  await assertReadingAnchor();
  assert.equal(await panel.evaluate((node) => node.getAttribute("aria-modal")), null);
  assert.equal(await page.locator("#messageInput").isEnabled(), true);
  await page.locator("#voiceSidebar").waitFor();
  await page.evaluate(() => {
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", { value: async () => { throw new DOMException("Test", "NotAllowedError"); } });
  });
  await page.locator("#voiceJoinBtn").click();
  await page.getByRole("button", { name: "Verbunden (nur Zuhören)", exact: true }).waitFor();
  await panel.waitFor();
  await term.fill("Grüne");
  await term.fill("Suchnotiz");
  await filter.click();
  await panel.getByLabel("Autor", { exact: true }).fill("Max");
  await page.waitForFunction(() => document.getElementById("chatSearchAuthors").options.length === 1);
  await panel.getByLabel("Autor", { exact: true }).fill(author.doc.username);
  await panel.getByLabel("Von", { exact: true }).fill("2026-03-30");
  await panel.getByLabel("Bis", { exact: true }).fill("2026-03-30");
  await panel.getByRole("button", { name: "Filter anwenden" }).click();
  await panel.getByLabel("Reihenfolge").selectOption("old");
  await panel.getByText("75 Treffer", { exact: true }).waitFor();
  await hits.nth(11).waitFor();
  assert.equal(await hits.count(), 12);
  assert.equal(await hits.first().locator("mark").textContent(), "Suchnotiz");
  assert.equal(await hits.first().locator(".chat-search-excerpt strong").count(), 0);
  assert.match(await hits.first().textContent(), /<strong>Text<\/strong>/);
  await panel.getByRole("button", { name: "Weitere Ergebnisse laden" }).click();
  await hits.nth(23).waitFor();
  await page.keyboard.press("Meta+k");
  assert.equal(await term.evaluate((node) => document.activeElement === node), true);
  await captureSearch("1440-suche-offen");
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "hidden" });
  assert.equal(await quick.evaluate((node) => document.activeElement === node), true);
  await assertReadingAnchor();
  await quick.click();
  assert.equal(await term.evaluate((node) => document.activeElement === node), true);
  await searchToggle.click();
  assert.equal(await panel.isVisible(), false);
  assert.equal(await quick.evaluate((node) => document.activeElement === node), true);
  assert.equal(await quick.inputValue(), "Suchnotiz");
  assert.equal(await visibleFields.count(), 1);
  assert.equal(await toolbarHeight(), closedToolbarHeight);
  await captureSearch("1440-suche-geschlossen");
  await quick.click();
  assert.equal(await hits.count(), 24);
  assert.equal(await panel.locator(".chat-search-chip").count(), 3);
  await hits.nth(7).click();
  await chatRow(7).locator("xpath=self::*[contains(@class, 'chat-search-highlight')]").waitFor();
  await panel.waitFor();
  assert.ok(await chatRow(7).evaluate((row) => {
    const item = row.getBoundingClientRect(), zone = row.closest("#messages").getBoundingClientRect();
    return Math.abs((item.top + item.bottom - zone.top - zone.bottom) / 2) <= 6;
  }));
  await captureSearch("1440-08-historischer-sprung");
  await page.locator("#voiceLeaveBtn").click();
  await page.locator("#chatSearchLatest").click();
  await page.waitForFunction(() => {
    const list = document.getElementById("messages");
    return list.scrollHeight - list.clientHeight - list.scrollTop <= 24;
  });
  await page.setViewportSize({ width: 390, height: 440 });
  await page.waitForFunction(() => document.getElementById("chatSearchPanel").getAttribute("aria-modal") === "true");
  assert.ok(await panel.evaluate((node) => node.scrollWidth <= innerWidth && node.getBoundingClientRect().bottom <= innerHeight));
  const resultScroll = panel.locator(".chat-search-scroll");
  const scrolled = await resultScroll.evaluate((node) => { node.scrollTop = 220; return node.scrollTop; });
  await panel.getByRole("button", { name: "Suche schließen" }).click();
  assert.equal(await visibleFields.count(), 0);
  assert.equal(await searchToggle.evaluate((node) => document.activeElement === node), true);
  assert.equal(await searchToggle.getAttribute("aria-expanded"), "false");
  await searchToggle.tap();
  assert.equal(await term.inputValue(), "Suchnotiz");
  assert.equal(await visibleFields.count(), 1);
  assert.equal(await resultScroll.evaluate((node) => node.scrollTop), scrolled);
  await page.setViewportSize({ width: 390, height: 800 });
  await captureSearch("390-suche-offen");
  await hits.nth(8).tap();
  await panel.waitFor({ state: "hidden" });
  await chatRow(8).locator("xpath=self::*[contains(@class, 'chat-search-highlight')]").waitFor();
  assert.equal(await page.locator("#messages .chat-search-highlight").count(), 1);
  await captureSearch("390-08-historischer-sprung");
  await captureSearch("390-suche-geschlossen");
  await page.locator("#chatSearchOpen").tap();
  await request(admin.socket, "adminDeleteMessage", "adminActionResult", { id: String(rows[8]._id), confirm: true });
  await panel.getByText("74 Treffer", { exact: true }).waitFor();
  await panel.getByRole("button", { name: "Suche schließen" }).click();
  await page.locator("#logoutBtn").click();
  await page.locator("#loginUsername").waitFor();
  await signIn(author.doc.username);
  await page.locator("#chatSearchOpen").tap();
  assert.equal(await term.inputValue(), "");
  assert.equal(await hits.count(), 0);
  assert.deepEqual(errors, []);
});

test("8E.2 Browsersuche: verzögerte Antworten, Fehler, Wiederholen und Verbindungsabbruch", {
  skip: (!testMongo || !process.env.CUCURI_TEST_PLAYWRIGHT_PATH) && "MongoDB und Playwright erforderlich", timeout: 60000,
}, async (t) => {
  const { chromium } = require(process.env.CUCURI_TEST_PLAYWRIGHT_PATH);
  const { origin } = await communityFixture(t, ["TestNetz"]);
  const browser = await chromium.launch({ executablePath: process.env.CUCURI_TEST_BROWSER_EXECUTABLE });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.route("**/socket.io/socket.io.js", (route) => route.fulfill({
    contentType: "application/javascript",
    body: `
      window.io = () => {
        const events = {};
        const notify = (name, ...args) => events[name]?.forEach((fn) => fn(...args));
        const socket = {
          connected: true,
          on(name, fn) { (events[name] ??= []).push(fn); },
          emit(name) { if (name === "login") notify("loginSuccess", { username: "SyntheticTest", token: "fixture" }); },
          timeout() { return { emit(name, input, ack) {
            if (name === "chatSearch") window.testSearchRequests.push({ input, ack });
            else ack(null, {});
          } }; },
        };
        window.testSearchRequests = [];
        window.disconnectTestSearch = () => { socket.connected = false; notify("disconnect"); };
        return socket;
      };
    `,
  }));
  await page.goto(origin);
  await page.locator("#loginUsername").fill("SyntheticTest");
  await page.locator("#loginPassword").fill(password);
  await page.locator("#loginBtn").click();
  const quick = page.locator("#chatSearchQuick");
  await quick.waitFor();
  await quick.focus();
  await page.keyboard.insertText("vorher");
  const term = page.getByLabel("Nachrichten suchen", { exact: true });
  assert.equal(await term.evaluate((node) => document.activeElement === node && node.selectionStart === 6), true);
  const resolveSearch = (index, label) => page.evaluate(({ index, label }) => {
    const { ack } = window.testSearchRequests[index];
    if (!label) ack(new Error("synthetische Unterbrechung"));
    else ack(null, { rows: [{ id: label, username: "SyntheticTest", text: label, at: "2026-03-30T00:00:00.000Z" }], total: 1 });
  }, { index, label });
  const visual = process.env.CUCURI_POLISH_VISUAL_DIR;
  const snap = (label) => visual && page.screenshot({ path: path.join(visual, "1440-" + label + ".png") });
  await page.waitForFunction(() => window.testSearchRequests.length === 1);
  await snap("suche-laden");
  await term.fill("aktuell");
  await page.waitForFunction(() => window.testSearchRequests.length === 2);
  await resolveSearch(1, "aktuell gültig");
  await page.locator(".chat-search-result").getByText("aktuell gültig").waitFor();
  await resolveSearch(0, "vorher veraltet");
  assert.equal(await page.getByText("vorher veraltet").count(), 0);
  await term.fill("Fehlertest");
  await page.waitForFunction(() => window.testSearchRequests.length === 3);
  await resolveSearch(2, null);
  await page.getByRole("button", { name: "Erneut versuchen" }).waitFor();
  await snap("suche-fehler");
  await page.getByRole("button", { name: "Erneut versuchen" }).click();
  await page.waitForFunction(() => window.testSearchRequests.length === 4);
  await resolveSearch(3, "Fehlertest erfolgreich");
  await page.locator(".chat-search-result").getByText("Fehlertest erfolgreich").waitFor();
  await page.evaluate(() => window.disconnectTestSearch());
  await page.locator("#loginError").getByText("Verbindung zum Chat verloren. Bitte erneut einloggen.").waitFor();
  await snap("verbindung-getrennt");
  assert.equal(await page.locator("#chatSearchTerm").inputValue(), "");
});

test("8D Chat: Antworten, Reaktionen, Bearbeitung, Löschung und Pins über echte Sockets", {
  skip: !testMongo && "Isoliertes MongoDB erforderlich",
}, async (t) => {
  const { db, peers: [admin, author, reply], connect } = await communityFixture(t, ["Divo", "ÄrgerTest", "Antwort"]);
  const msg = await request(author.socket, "chatMessage", "chatMessage", "Gemeinsame Schulaufgabe");
  assert.ok(msg.own);
  assert.equal((await acknowledge(reply.socket, "chatNames", { prefix: "Är" })).names[0], "ÄrgerTest");
  const response = await request(reply.socket, "chatMessage", "chatMessage", { text: "@ÄrgerTest Ich antworte", replyTo: msg._id });
  assert.equal(response.reply.text, "Gemeinsame Schulaufgabe");
  const stored = await db.collection("messages").findOne({ _id: new ObjectId(response._id) });
  assert.equal(String(stored.mentions[0]), String(author.doc._id));
  const sendReaction = (socket) => acknowledge(socket, "chatMutate", { id: msg._id, action: "react", emoji: "👍", active: true });
  const reactions = receive(author.socket, "chatEntryChanged", (item) => item.reactions?.[0]?.count === 2);
  await Promise.all([sendReaction(author.socket), sendReaction(reply.socket), sendReaction(reply.socket)]);
  assert.equal((await reactions).reactions[0].own, true);
  await acknowledge(reply.socket, "chatMutate", { id: msg._id, action: "react", emoji: "👍", active: false });
  assert.ok((await acknowledge(reply.socket, "chatMutate", { id: msg._id, action: "edit", text: "Fremder Inhalt" })).error);
  assert.ok((await acknowledge(author.socket, "chatMutate", { id: msg._id, action: "edit", text: "Aktualisierte Schulaufgabe" })).ok);
  assert.equal((await acknowledge(reply.socket, "chatTarget", { id: msg._id })).messages.find((item) => item._id === response._id).reply.text, "Aktualisierte Schulaufgabe");
  assert.ok((await acknowledge(admin.socket, "chatMutate", { id: msg._id, action: "pin", pinned: true })).ok);
  assert.equal((await acknowledge(reply.socket, "chatPins")).rows[0].id, msg._id);
  await request(connect(), "chatPins", "authRequired");
  assert.ok((await acknowledge(author.socket, "chatMutate", { id: msg._id, action: "delete" })).ok);
  const remaining = await acknowledge(reply.socket, "chatTarget", { id: response._id });
  assert.deepEqual(remaining.messages.find((item) => item._id === response._id).reply, { unavailable: true });
  assert.deepEqual((await acknowledge(reply.socket, "chatPins")).rows, []);
});

test("Chat-Datumstrennung und Bildschirmfreigabe in Chromium", {
  skip: (!testMongo || !process.env.CUCURI_TEST_PLAYWRIGHT_PATH) && "MongoDB und Playwright erforderlich",
  timeout: 60000,
}, async (t) => {
  const { chromium } = require(process.env.CUCURI_TEST_PLAYWRIGHT_PATH);
  const uri = isolatedTestUri();
  const mongo = await new MongoClient(uri).connect();
  const db = mongo.db();
  t.after(async () => { await db.dropDatabase(); await mongo.close(); });
  const hash = await bcrypt.hash(password, 4);
  const users = ["ScreenDemo", "ViewDesktop", "ViewMobil"];
  await db.collection("users").insertMany(users.map((username) => ({ username, password: hash })));
  const idAt = (time, sequence) => new ObjectId(Math.floor(Date.parse(time) / 1000).toString(16) +
    sequence.toString(16).padStart(16, "0"));
  await db.collection("messages").insertMany([
    { _id: idAt("2026-12-12T22:59:59Z", 1), username: "ScreenDemo", msg: "Samstag vor Mitternacht" },
    ...Array.from({ length: 60 }, (_, index) => ({
      _id: idAt("2026-12-12T23:00:00Z", index), username: "ScreenDemo", msg: "Sonntagsnachricht " + index,
    })),
    { _id: idAt("2026-07-14T22:00:00Z", 1), username: "ScreenDemo", msg: "Sommerzeit um Mitternacht" },
  ]);
  const origin = await startServer(t, uri, { soundboardFixture: true });
  const browser = await chromium.launch({
    executablePath: process.env.CUCURI_TEST_BROWSER_EXECUTABLE,
    args: [...loopbackMediaFlags, "--disable-background-timer-throttling"],
  });
  t.after(() => browser.close());
  const pages = await Promise.all([
    browser.newPage({ viewport: { width: 1440, height: 900 }, timezoneId: "America/Los_Angeles", reducedMotion: "reduce" }),
    browser.newPage({ viewport: { width: 820, height: 850 }, reducedMotion: "reduce" }),
    browser.newPage({ viewport: { width: 320, height: 660 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" }),
  ]);
  const [sharer, desktop, mobile] = pages;
  for (const page of pages) {
    page.setDefaultTimeout(7500);
    await page.addInitScript((relay) => {
      const Peer = window.RTCPeerConnection;
      window.screenTestPeers = [];
      window.soundboardAudio = [];
      const NativeAudio = window.Audio;
      window.Audio = function (url) {
        const audio = new NativeAudio(url);
        if (url?.includes("/soundboard/")) window.soundboardAudio.push(audio);
        return audio;
      };
      window.RTCPeerConnection = class extends Peer {
        constructor(config) {
          super(relay ? { ...config, iceTransportPolicy: "relay" } : config);
          window.screenTestPeers.push(this);
        }
      };
    }, Boolean(testRelaySecret));
  }
  await sharer.addInitScript(() => {
    window.captureCalls = 0;
    navigator.mediaDevices.getDisplayMedia = async () => {
      window.captureCalls++;
      if (window.cancelDisplay) throw new DOMException("Testabbruch", "NotAllowedError");
      const canvas = document.createElement("canvas");
      canvas.width = 640;
      canvas.height = 360;
      const context = canvas.getContext("2d");
      context.fillStyle = "#facc15";
      context.fillRect(0, 0, canvas.width, canvas.height);
      const media = canvas.captureStream(10);
      const audio = new AudioContext();
      const destination = audio.createMediaStreamDestination();
      const oscillator = audio.createOscillator();
      oscillator.connect(destination);
      oscillator.start();
      media.addTrack(destination.stream.getAudioTracks()[0]);
      window.captureFixture = media;
      window.captureCanvas = canvas;
      window.finishFixture = () => {
        clearInterval(frames);
        oscillator.stop();
        void audio.close();
      };
      const frames = setInterval(() => {
        context.fillRect(0, 0, canvas.width, canvas.height);
      }, 100);
      return media;
    };
  });
  await mobile.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, "getDisplayMedia", { value: undefined });
  });
  const signIn = async (page, username) => {
    await page.goto(origin);
    await page.locator("#loginUsername").fill(username);
    await page.locator("#loginPassword").fill(password);
    await page.locator("#loginBtn").click();
    await page.locator("#logoutBtn").waitFor();
  };
  await Promise.all(pages.map((page, index) => signIn(page, users[index])));
  const days = sharer.locator(".chat-date");
  await days.first().waitFor();
  await sharer.evaluate(() => document.fonts.ready.then(() => undefined));
  assert.deepEqual(await days.allTextContents(), ["Sonntag, 13. Dezember 2026"]);
  const scroll = sharer.locator("#messages");
  await scroll.evaluate((element) => { element.scrollTop = 320; });
  const anchor = sharer.getByText("Sonntagsnachricht 15", { exact: true });
  const before = (await anchor.boundingBox()).y;
  await sharer.locator("#loadOlderChat").click();
  await sharer.getByText("Samstag vor Mitternacht", { exact: true }).waitFor({ state: "attached" });
  assert.deepEqual(await days.allTextContents(), ["Mittwoch, 15. Juli 2026", "Samstag, 12. Dezember 2026", "Sonntag, 13. Dezember 2026"]);
  const after = (await anchor.boundingBox()).y;
  assert.ok(Math.abs(after - before) <= 2, `Leseposition beim Nachladen: ${before} → ${after}`);
  const liveMessage = desktop.locator("#messageInput");
  await liveMessage.fill("Live nach dem Nachladen");
  await liveMessage.press("Enter");
  await sharer.getByText("Live nach dem Nachladen", { exact: true }).waitFor({ state: "attached" });
  assert.ok(Math.abs((await anchor.boundingBox()).y - before) <= 2);
  assert.equal(await sharer.locator('.chat-date time[datetime="2026-12-13"]').count(), 1);
  await scroll.evaluate((element) => { element.scrollTop = element.scrollHeight; });
  await liveMessage.fill("Live am unteren Rand");
  await liveMessage.press("Enter");
  await sharer.getByText("Live am unteren Rand", { exact: true }).waitFor({ state: "attached" });
  assert.ok(await scroll.evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop <= 2));
  assert.equal(await sharer.locator('.chat-date time[datetime="2026-12-13"]').count(), 1);

  const voice = async (page) => {
    const responsive = page.viewportSize().width < 1100;
    if (responsive) await page.locator("#voiceMobileToggle").click();
    const panel = page.locator(responsive ? "#voicePanelMobile" : "#voiceSidebar");
    await panel.getByRole("button", { name: "Voice beitreten" }).click();
    await panel.getByRole("button", { name: "Im Voice verbunden" }).waitFor();
    return panel;
  };
  const sharerPanel = await voice(sharer);
  const desktopPanel = await voice(desktop);
  const share = sharerPanel.getByRole("button", { name: "Bildschirm teilen", exact: true });
  const consent = sharer.locator("#screenShareConsent");
  await share.click();
  if (process.env.CUCURI_BROWSER_BASELINE && process.env.CUCURI_POLISH_VISUAL_DIR) {
    await consent.waitFor();
    await sharer.screenshot({ path: path.join(process.env.CUCURI_POLISH_VISUAL_DIR, "1440-screen-sharing-zustimmung.png"), animations: "disabled" });
  }
  assert.equal(await sharer.evaluate(() => window.captureCalls), 0);
  await consent.getByRole("button", { name: "Abbrechen" }).click();
  assert.equal(await sharer.evaluate(() => window.captureCalls), 0);
  await sharer.evaluate(() => { window.cancelDisplay = true; });
  await share.click();
  await consent.getByRole("button", { name: "Freigabe auswählen" }).click();
  await sharerPanel.getByText("Die Bildschirmfreigabe wurde abgebrochen oder blockiert.").waitFor();
  await sharer.evaluate(() => { window.cancelDisplay = false; });
  await share.click();
  await consent.locator("input").check();
  await consent.getByRole("button", { name: "Freigabe auswählen" }).click();
  await sharerPanel.getByRole("button", { name: "Vorschau öffnen" }).click();
  await sharer.locator("#screenSharePlayer").getByRole("button", { name: "Schließen" }).click();
  await desktopPanel.getByRole("button", { name: "Übertragung öffnen" }).click();
  const mobilePanel = await voice(mobile);
  await mobilePanel.getByRole("button", { name: "Übertragung öffnen" }).click();
  for (const page of [desktop, mobile]) {
    try {
      await page.waitForFunction(() => document.querySelector("#screenSharePlayer video").videoWidth > 0, null, { timeout: 12000 });
    } catch (error) {
      t.diagnostic(JSON.stringify({ sharer: await mediaDiagnostics(sharer), viewer: await mediaDiagnostics(page) }));
      throw error;
    }
    const panel = page.locator("#screenSharePlayer");
    await panel.getByRole("button", { name: "Systemaudio einschalten" }).waitFor();
    assert.ok(await panel.locator("video").evaluate((element) => element.muted));
    assert.ok(await page.evaluate(() => !!document.querySelector("audio[data-voice-peer]")?.srcObject));
    assert.ok(await panel.evaluate((element) => {
      const box = element.getBoundingClientRect();
      return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight;
    }));
  }
  const desktopPlayer = desktop.locator("#screenSharePlayer");
  await desktopPlayer.getByRole("button", { name: "Systemaudio einschalten" }).click();
  assert.equal(await desktopPlayer.locator("video").evaluate((element) => element.muted), false);
  await desktopPlayer.getByRole("button", { name: "Systemaudio stummschalten" }).click();
  await desktopPlayer.getByRole("button", { name: "Vollbild" }).click();
  await desktop.waitForFunction(() => document.fullscreenElement?.tagName === "VIDEO");
  await desktop.evaluate(() => document.exitFullscreen());
  await sharerPanel.getByText("2 schauen zu", { exact: false }).waitFor();
  const soundVisual = process.env.CUCURI_SOUNDBOARD_VISUAL_DIR;
  const soundCapture = (page, label) => soundVisual && page.screenshot({ path: path.join(soundVisual,
    page.viewportSize().width + "-" + label + ".png"), animations: "disabled" });
  await soundCapture(sharer, "voice");
  await sharerPanel.getByRole("button", { name: "Soundboard", exact: true }).click();
  const soundboard = sharer.locator("#soundboardPanel");
  await soundCapture(sharer, "bibliothek");
  await soundboard.getByRole("button", { name: "Nur ich", exact: true }).click();
  await soundboard.getByRole("button", { name: "Testglocke als Vorschau" }).click();
  await sharer.waitForFunction(() => window.soundboardAudio.some((audio) => audio.currentTime > 0));
  assert.equal(await desktop.evaluate(() => window.soundboardAudio.length), 0);
  await soundboard.getByRole("button", { name: "Im Raum", exact: true }).click();
  await soundboard.getByRole("button", { name: "Testglocke im Raum abspielen" }).click();
  await desktop.waitForFunction(() => window.soundboardAudio.some((audio) => audio.currentTime > 0));
  await soundboard.getByRole("button", { name: "Einstellungen", exact: true }).click();
  await soundboard.getByRole("checkbox", { name: "Soundboard stumm" }).check();
  await soundboard.getByRole("button", { name: "Schließen" }).click();
  await mobile.locator("#screenSharePlayer").getByRole("button", { name: "Schließen" }).click();
  if (soundVisual) {
    await soundCapture(mobile, "voice");
    await mobilePanel.getByRole("button", { name: "Soundboard", exact: true }).click();
    await soundCapture(mobile, "bibliothek");
    await mobile.locator("#soundboardPanel").getByRole("button", { name: "Schließen" }).click();
  }
  await sharerPanel.getByText("1 schaut zu", { exact: false }).waitFor();
  await sharer.evaluate(() => {
    const track = window.captureFixture.getVideoTracks()[0];
    track.stop();
    track.dispatchEvent(new Event("ended"));
    window.finishFixture();
  });
  await desktop.locator("#screenSharePlayer").waitFor({ state: "hidden" });
  assert.deepEqual(await sharer.evaluate(() => window.captureFixture.getTracks().map(({ readyState }) => readyState)), ["ended", "ended"]);
  await mobilePanel.getByRole("button", { name: "Bildschirm teilen", exact: true }).click();
  await mobilePanel.getByText("Dieser Browser kann keinen Bildschirm teilen.", { exact: false }).waitFor();
});

test("Bildschirmfreigabe · echte Sockets, Raumgrenzen, Konkurrenz, Moderation und Wiederbeitritt", {
  skip: !testMongo && "Isoliertes MongoDB erforderlich",
  timeout: 30000,
}, async (t) => {
  const uri = isolatedTestUri();
  const mongo = await new MongoClient(uri).connect();
  const db = mongo.db();
  t.after(async () => { await db.dropDatabase(); await mongo.close(); });
  const hash = await bcrypt.hash(password, 4);
  const accounts = ["Divo", "Sender", "Konkurrent", "ZuschauerA", "ZuschauerB", "Aussen", "Reserve"];
  const inserted = await db.collection("users").insertMany(accounts.map((username) => ({
    username, password: hash, ...(username === "Divo" && { _id: testAdminId }),
  })));
  const origin = await startServer(t, uri);
  const connect = () => {
    const socket = io(origin, { transports: ["websocket"], reconnection: false });
    t.after(() => socket.disconnect());
    return socket;
  };
  const [admin, sender, rival, viewerA, viewerB, outsider, reserve] = accounts.map(connect);
  const sessions = await Promise.all([admin, sender, rival, viewerA, viewerB, outsider, reserve]
    .map((socket, index) => login(socket, accounts[index])));
  const guest = connect();
  const roomId = (await request(sender, "getVoiceRooms", "voiceRoomsList"))[0]._id;
  const otherRoom = String((await db.collection("voicerooms").insertOne({ name: "Nebenraum" })).insertedId);
  const join = (socket, room = roomId) => request(socket, "joinVoiceRoom", "voicePeers", { roomId: room });
  await Promise.all([join(sender), join(rival), join(viewerA), join(outsider, otherRoom), join(reserve)]);
  const activeOffer = receive(viewerA, "screenState", ({ live }) => Boolean(live));
  const contenders = await Promise.all([
    acknowledge(sender, "screenStart", { captureId: randomUUID() }),
    acknowledge(rival, "screenStart", { captureId: randomUUID() }),
  ]);
  assert.equal(contenders.filter(({ ok }) => ok).length, 1);
  const owner = contenders[0].ok ? sender : rival;
  const activeId = contenders.find(({ ok }) => ok).streamId;
  assert.equal((await activeOffer).live.id, activeId);
  const availableToLateJoin = receive(viewerB, "screenState", ({ live }) => live?.id === activeId);
  await join(viewerB);
  assert.ok((await availableToLateJoin).live.username);
  for (const socket of [outsider, admin]) {
    assert.ok((await acknowledge(socket, "screenWatch", { streamId: activeId, viewerId: randomUUID() })).error);
  }
  for (const event of ["screenStart", "screenWatch", "screenSignal", "screenReport", "loadOlderHistory"]) {
    await request(guest, event, "authRequired", { streamId: activeId });
  }
  const watchId = randomUUID();
  const viewerReady = receive(owner, "screenViewerJoined", (event) => event.viewerId === watchId);
  assert.deepEqual(await acknowledge(viewerA, "screenWatch", { streamId: activeId, viewerId: watchId }), { ok: true });
  await viewerReady;
  const viewerBId = randomUUID();
  assert.deepEqual(await acknowledge(viewerB, "screenWatch", { streamId: activeId, viewerId: viewerBId }), { ok: true });
  assert.ok((await acknowledge(viewerB, "screenWatch", { streamId: activeId, viewerId: randomUUID() })).error);
  const otherContender = owner === sender ? rival : sender;
  assert.ok((await acknowledge(otherContender, "screenWatch", { streamId: activeId, viewerId: randomUUID() })).ok);
  assert.ok((await acknowledge(reserve, "screenWatch", { streamId: activeId, viewerId: randomUUID() })).ok);
  await join(outsider);
  assert.match((await acknowledge(outsider, "screenWatch", { streamId: activeId, viewerId: randomUUID() })).error, /Zuschauerplätze/);
  const observed = [];
  viewerA.on("screenSignal", (data) => observed.push(data));
  const sdp = "v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n";
  outsider.emit("screenSignal", { streamId: activeId, viewerId: watchId, type: "offer", value: { type: "offer", sdp } });
  owner.emit("screenSignal", { streamId: activeId, viewerId: watchId, type: "offer", value: { type: "offer", sdp: sdp + "m=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n" } });
  const offer = receive(viewerA, "screenSignal");
  owner.emit("screenSignal", { streamId: activeId, viewerId: watchId, type: "offer", value: { type: "offer", sdp } });
  assert.equal((await offer).value.sdp, sdp);
  assert.equal(observed.length, 1);
  const answer = receive(owner, "screenSignal");
  viewerA.emit("screenSignal", { streamId: activeId, viewerId: watchId, type: "answer", value: { type: "answer", sdp } });
  assert.equal((await answer).type, "answer");
  const report = { streamId: activeId, reason: "Synthetische Meldung" };
  assert.ok((await acknowledge(outsider, "screenReport", report)).error);
  assert.ok((await acknowledge(viewerA, "screenReport", report)).ok);
  assert.ok((await acknowledge(viewerA, "screenReport", report)).ok);
  assert.equal(await db.collection("community_reports").countDocuments({ kind: "screen" }), 1);
  const viewerChanged = receive(owner, "screenViewerLeft", (entry) => entry.viewerId === viewerBId);
  await join(viewerB, otherRoom);
  await viewerChanged;
  const blocked = receive(viewerA, "screenViewingEnded", ({ viewerId }) => viewerId === watchId);
  await request(viewerA, "setUserBlocked", "moderationFeedback", { username: owner === sender ? "Sender" : "Konkurrent", blocked: true });
  await blocked;
  assert.ok((await acknowledge(viewerA, "screenWatch", { streamId: activeId, viewerId: randomUUID() })).error);
  const tokenForAdmin = sessions[0].session.token;
  const adminAction = (token, type, fields) => fetch(origin + "/api/admin/actions", {
    method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify({ type, ...fields }),
  });
  const stop = { id: roomId, streamId: activeId, confirm: true };
  assert.equal((await adminAction(sessions[3].session.token, "voice.stopScreen", stop)).status, 403);
  const ended = receive(owner, "screenEnded");
  const response = await adminAction(tokenForAdmin, "voice.stopScreen", stop);
  assert.equal(response.status, 200);
  assert.match((await ended).reason, /Moderation/);
  const restarted = await acknowledge(owner, "screenStart", { captureId: randomUUID() });
  assert.ok(restarted.ok);
  const nextId = restarted.streamId;
  const cleared = receive(viewerB, "screenState", ({ live }) => live?.id === nextId);
  await join(viewerB);
  await cleared;
  const disconnected = receive(viewerB, "screenState", (data) => !data.occupied);
  owner.disconnect();
  await disconnected;
  const reconnected = connect();
  await login(reconnected, owner === sender ? "Sender" : "Konkurrent");
  await join(reconnected);
  assert.ok((await acknowledge(reconnected, "screenWatch", { streamId: nextId, viewerId: randomUUID() })).error);
  assert.ok((await acknowledge(reconnected, "screenStart", { captureId: randomUUID() })).ok);
  const banned = receive(viewerB, "screenState", (data) => !data.occupied);
  assert.equal((await adminAction(tokenForAdmin, "user.ban", {
    id: String(inserted.insertedIds[owner === sender ? 1 : 2]), mode: "permanent", confirm: true,
  })).status, 200);
  await banned;
  assert.ok((await acknowledge(viewerB, "screenStart", { captureId: randomUUID() })).ok);
  const onLogout = receive(reserve, "screenState", (data) => !data.occupied);
  await request(viewerB, "logout", "guestSession");
  await onLogout;
});

async function login(socket, username, token) {
  const historyReady = receive(socket, "loadHistory");
  const progressReady = receive(socket, "xpUpdate");
  const [session, history, progress] = await Promise.all([
    token
      ? request(socket, "loginWithToken", "loginSuccess", { username, token })
      : request(socket, "login", "loginSuccess", { username, password }),
    historyReady,
    progressReady,
  ]);
  assert.equal(session.username, username);
  assert.ok(session.token);
  return { session, history, progress };
}

async function registerOpen(socket, username) {
  const historyReady = receive(socket, "loadHistory");
  const progressReady = receive(socket, "xpUpdate");
  const [session, history, progress] = await Promise.all([
    request(socket, "register", "loginSuccess", { username, password }), historyReady, progressReady,
  ]);
  assert.equal(session.username, username);
  assert.ok(session.token);
  return { session, history, progress };
}

async function startServer(t, uri, { controlledClock = false, pollTime = null, guestTicks = false, noticeFailure = false,
  registrationFailure = false, gameClock = false, loadProbe = false, soundboardFixture = false, openRegistration = true,
  sessionResetOnRestart = false, logoutFailure = false, unpublishedPoll = false, adminOverride = testAdminId, hostProfile = "" } = {}) {
  if (pollTime !== null && !unpublishedPoll) {
    const client = await new MongoClient(uri).connect();
    try {
      await client.db().collection("jugendwort_events").updateOne({ _id: EVENT_ID }, {
        $setOnInsert: { opensAt: new Date(pollTime - 1000), closesAt: new Date(pollDeadline), votes: {} },
      }, { upsert: true });
    } finally { await client.close(); }
  }
  const withIpc = controlledClock || pollTime !== null || guestTicks || noticeFailure || gameClock || loadProbe;
  const catalog = soundboardFixture ? makeSoundboardFixture(t) : null;
  const hostedUri = new URL("mongodb+srv://register.fixture.mongodb.net/cucuri");
  hostedUri.username = "cucuri_prod";
  hostedUri.password = "synthetic-account";
  const bootstrap = `
    require('dotenv').config = () => ({ parsed: {} });
    const appPath = require.resolve('./server.js');
    if (${Boolean(hostProfile)}) {
      const mongoose = require('mongoose');
      const connect = mongoose.connect.bind(mongoose);
      const loopback = new URL(${JSON.stringify(uri)});
      if (loopback.protocol !== 'mongodb:' || !['localhost', '127.0.0.1', '[::1]'].includes(loopback.hostname) ||
          !/^\\/cucuri_test_[a-z0-9]+$/.test(loopback.pathname)) throw new Error('Isolierte Loopback-Datenbank erforderlich');
      mongoose.connect = (_uri, options) => connect(loopback.href, { ...options, dbName: loopback.pathname.slice(1), tls: false });
    }
    const soundboardFixture = ${JSON.stringify(catalog)};
    if (soundboardFixture) {
      const catalogPath = require.resolve('./lib/soundboard-catalog');
      require(catalogPath);
      require.cache[catalogPath].exports = soundboardFixture;
    }
    const config = require('node:http').Server.prototype;
    const listen = config.listen;
    config.listen = function (_port, _host, callback) {
      return listen.call(this, 0, '127.0.0.1', () => {
        callback();
        console.log('TEST_PORT=' + this.address().port);
      });
    };
    if (${controlledClock}) {
      const base = 1_800_000_000_000;
      let elapsed = 0;
      Date.now = () => base + elapsed;
      const module = require('./lib/activity-xp');
      const create = module.createActivityXp;
      let activity;
      module.createActivityXp = (options) => (activity = create({ ...options, now: () => elapsed }));
      process.on('message', async ({ until }) => {
        elapsed = until;
        await activity.tick();
        process.send('ticked');
      });
    }
    if (${pollTime !== null}) {
      let pollTime = ${Number(pollTime)};
      const youth = require('./lib/jugendwort');
      const mount = youth.mountJugendwort;
      youth.mountJugendwort = (app, options) => mount(app, { ...options, databaseNow: () => new Date(pollTime) });
      let scheduled;
      const interval = global.setInterval;
      global.setInterval = (fn, ms, ...args) => {
        if (fn.name !== 'finishYouthPoll') return interval(fn, ms, ...args);
        scheduled = fn;
        return { unref() {} };
      };
      process.on('message', async ({ until, runScheduled }) => {
        pollTime = until;
        if (runScheduled) await scheduled();
        process.send('ticked');
      });
    }
    if (${guestTicks}) {
      const callbacks = {};
      const interval = global.setInterval;
      global.setInterval = (fn, ms, ...args) => {
        if (!['flush', 'validateMemberSessions', 'publishLevelNotices'].includes(fn.name)) return interval(fn, ms, ...args);
        callbacks[fn.name] = fn;
        return { unref() {} };
      };
      process.on('message', async ({ guestStep }) => {
        await callbacks[guestStep]();
        process.send('ticked');
      });
    }
    if (${noticeFailure}) {
      const mongoose = require('mongoose');
      const exec = mongoose.Query.prototype.exec;
      mongoose.Query.prototype.exec = async function (...args) {
        if (this.model.modelName === 'Message' && this.op === 'updateOne' &&
            this.getUpdate()?.$setOnInsert?.kind === 'levelUp') {
          process.send('noticeWriteFailed');
          throw new Error('simulated level notice storage failure');
        }
        return exec.apply(this, args);
      };
    }
    if (${logoutFailure}) {
      const mongoose = require('mongoose');
      const exec = mongoose.Query.prototype.exec;
      mongoose.Query.prototype.exec = async function (...args) {
        if (this.model.modelName === 'User' && this.op === 'updateOne' && this.getUpdate()?.$unset?.authTokenHash === '') {
          throw new Error('simulated revocation write failure');
        }
        return exec.apply(this, args);
      };
    }
    if (${registrationFailure}) {
      const mongoose = require('mongoose');
      const save = mongoose.Model.prototype.$save;
      mongoose.Model.prototype.$save = function (...args) {
        if (this.constructor.modelName === 'User' && this.username === 'FehlerEinladung' && this.isNew) {
          return Promise.reject(new Error('simulated user storage failure'));
        }
        return save.apply(this, args);
      };
    }
    if (${gameClock}) {
      const gamesModule = require('./lib/game-lobbies');
      const create = gamesModule.createGameLobbies;
      let games, gameTime = Date.now();
      gamesModule.createGameLobbies = (config) => (games = create({ ...config, now: () => gameTime }));
      process.on('message', ({ advanceGame }) => {
        if (!advanceGame) return;
        gameTime += advanceGame;
        games.tick();
        process.send('gameTicked');
      });
    }
    if (${loadProbe}) {
      const mongoose = require('mongoose');
      const connect = mongoose.connect.bind(mongoose);
      const commands = Object.create(null);
      mongoose.connect = async (uri, options) => {
        const result = await connect(uri, { ...options, monitorCommands: true });
        mongoose.connection.getClient().on('commandStarted', ({ commandName }) => {
          commands[commandName] = (commands[commandName] || 0) + 1;
        });
        return result;
      };
      process.on('message', ({ probe }) => {
        if (probe) process.send({ cpu: process.cpuUsage(), memory: process.memoryUsage(), commands });
      });
    }
    if (process.env.CUCURI_BROWSER_BASELINE) process.chdir(process.env.CUCURI_BROWSER_BASELINE);
    require(appPath);
  `;
  const server = spawn(process.execPath, ["-e", bootstrap], {
    cwd: project,
    env: {
      ...process.env, MONGO_URI: hostProfile ? hostedUri.href : uri, RENDER: hostProfile ? "true" : "",
      ...(hostProfile && { CUCURI_HOST_PROFILE: hostProfile, CUCURI_ATLAS_HOST: hostedUri.hostname, CORS_ORIGIN: "https://registration.invalid" }),
      CUCURI_ADMIN_USER_ID: String(adminOverride), DEBUG: "",
      CUCURI_LOCAL_OPEN_REGISTRATION: String(openRegistration),
      CUCURI_EXPIRE_SESSIONS_ON_RESTART: String(sessionResetOnRestart),
      CUCURI_STUN_URL: "stun:127.0.0.1:9",
      CUCURI_TURN_URLS: testRelaySecret ? "turn:127.0.0.1:3478?transport=tcp" : "",
      CUCURI_TURN_SECRET: testRelaySecret,
    },
    stdio: ["ignore", "pipe", "pipe", ...(withIpc ? ["ipc"] : [])],
    windowsHide: true,
  });
  const finished = once(server, "exit");
  let logs = "";
  let errors = "";
  server.stdout.on("data", (chunk) => { logs += chunk; });
  server.stderr.on("data", (chunk) => { errors += chunk; });
  async function stop() {
    if (server.exitCode === null && server.signalCode === null) server.kill();
    await finished;
    let unexpected = errors.replaceAll("\r\n", "\n");
    if (noticeFailure) unexpected = unexpected.replaceAll("Levelaufstieg wird erneut zugestellt: Error\n", "");
    if (registrationFailure) unexpected = unexpected.replaceAll("Register Fehler: Error\n", "");
    if (logoutFailure) unexpected = unexpected.replaceAll("Sitzungswiderruf wird wiederholt: Error\n", "");
    assert.equal(unexpected, "", "Unerwartete Server-Fehler im Integrationstest");
  }
  t.after(stop);

  const deadline = Date.now() + 8000;
  while (Date.now() < deadline && server.exitCode === null) {
    const port = logs.match(/TEST_PORT=(\d+)/)?.[1];
    if (port && logs.includes("Erfolgreich mit MongoDB verbunden")) {
      const origin = `http://127.0.0.1:${port}`;
      return withIpc ? {
        origin,
        stop,
        async noticeWriteFailed() { assert.equal((await once(server, "message"))[0], "noticeWriteFailed"); },
        async tick(until, runScheduled = true) {
          const response = once(server, "message");
          server.send({ until, runScheduled });
          assert.equal((await response)[0], "ticked");
        },
        async guestStep(guestStep) {
          const response = once(server, "message");
          server.send({ guestStep });
          assert.equal((await response)[0], "ticked");
        },
        async gameStep(advanceGame) {
          const response = once(server, "message");
          server.send({ advanceGame });
          assert.equal((await response)[0], "gameTicked");
        },
        async sample() {
          const response = once(server, "message");
          server.send({ probe: true });
          return (await response)[0];
        },
      } : origin;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("Cucuri konnte für den Integrationstest nicht gestartet werden.");
}

function isolatedTestUri() {
  const address = new URL(testMongo);
  assert.equal(address.protocol, "mongodb:");
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(address.hostname), "Tests verwenden nur Loopback");
  assert.ok(!address.search && !address.hash && !address.username && !address.password, "Tests verwenden eine lokale URI ohne Zugangsdaten oder Optionen");
  address.pathname = `/cucuri_test_${randomUUID().replaceAll("-", "")}`;
  return address.toString();
}

test("Chat, Login, Voice und Admin-XP mit lokaler MongoDB", {
  skip: !testMongo && "CUCURI_TEST_MONGO_URI auf eine lokale MongoDB setzen",
  timeout: 45000,
}, async (t) => {
  const uri = isolatedTestUri();
  const mongo = new MongoClient(uri, { serverSelectionTimeoutMS: 2000 });
  await mongo.connect();
  t.after(() => mongo.close());
  const db = mongo.db();
  const users = db.collection("users");
  await users.insertMany([
    { _id: testAdminId, username: "Divo", password: await bcrypt.hash(password, 4), xp: 900 },
    { username: "Altprofil", password: await bcrypt.hash(password, 4), xp: 640, coins: 25, inventory: [{ id: "snack", qty: 1 }] },
  ]);
  await db.collection("citystates").insertOne({ projectId: "fixture", total: 25 });

  const origin = await startServer(t, uri);
  async function connect() {
    const socket = io(origin, { transports: ["websocket"], reconnection: false, forceNew: true });
    t.after(() => socket.disconnect());
    await receive(socket, "connect");
    return socket;
  }

  const alice = await connect();
  const bob = await connect();
  const admin = await connect();
  const returning = await connect();
  let aliceToken;
  await t.test("Registrierung, Passwort-/Token-Login, Präsenz und persistierter Chat", async () => {
    const aliceLogin = await registerOpen(alice, "AliceTest");
    aliceToken = aliceLogin.session.token;
    assert.equal(aliceLogin.progress.level, 1);
    const presence = receive(alice, "updateUserList", ({ online }) => online.some((entry) => entry.username === "BobTest"));
    const bobLogin = await registerOpen(bob, "BobTest");
    await presence;

    assert.deepEqual(await request(alice, "saveProfile", "profileSaved", { bio: "Testprofil", color: "#79dce8", avatar: "🎮" }), { ok: true });
    const profile = await request(bob, "getProfile", "profileData", { username: "AliceTest" });
    assert.equal(profile.bio, "Testprofil");
    assert.equal(profile.color, "#79dce8");
    assert.equal(profile.avatar, "🎮");
    assert.equal(profile.isOwn, false);

    const incoming = receive(bob, "chatMessage", ({ msg }) => msg === "Hallo, Bob!");
    alice.emit("chatMessage", "Hallo, Bob!");
    const message = await incoming;
    assert.equal(message.username, "AliceTest");
    const otherDirection = receive(alice, "chatMessage", ({ msg }) => msg === "Hallo, Alice!");
    bob.emit("chatMessage", "Hallo, Alice!");
    assert.equal((await otherDirection).username, "BobTest");
    const offline = receive(alice, "updateUserList", ({ offline }) => offline.some((entry) => entry.username === "BobTest"));
    bob.disconnect();
    await offline;
    const restored = await login(returning, "BobTest", bobLogin.session.token);
    assert.ok(restored.history.find(({ _id, msg }) => _id === message._id && msg === "Hallo, Bob!"));
    assert.equal(restored.progress.xp, 3);

    const logout = receive(returning, "guestSession");
    const loggedOut = receive(alice, "updateUserList", ({ offline }) => offline.some((entry) => entry.username === "BobTest"));
    returning.emit("logout");
    await Promise.all([logout, loggedOut]);
    await request(returning, "loginWithToken", "loginError", { username: "BobTest", token: bobLogin.session.token });
    await login(returning, "BobTest");
  });

  await t.test("Voice-Lobby, Signaling, Mute-Status und Verlassen", async () => {
    const rooms = await request(alice, "getVoiceRooms", "voiceRoomsList");
    const room = rooms.find((item) => item.isDefault);
    assert.equal(room.name, "Lobby");
    assert.deepEqual(await request(alice, "joinVoiceRoom", "voicePeers", { roomId: room._id }), []);
    assert.deepEqual(await request(returning, "joinVoiceRoom", "voicePeers", { roomId: room._id }), [alice.id]);
    const offer = { type: "offer", sdp: "fixture-offer" };
    const offered = receive(alice, "offer");
    returning.emit("offer", { targetId: alice.id, offer });
    assert.deepEqual(await offered, { fromId: returning.id, offer });
    const answer = { type: "answer", sdp: "fixture-answer" };
    const answered = receive(returning, "answer");
    alice.emit("answer", { targetId: returning.id, answer });
    assert.deepEqual(await answered, { fromId: alice.id, answer });
    const candidate = { candidate: "fixture-candidate" };
    const candidateReceived = receive(alice, "iceCandidate");
    returning.emit("iceCandidate", { targetId: alice.id, candidate });
    assert.deepEqual(await candidateReceived, { fromId: returning.id, candidate });
    const muted = receive(alice, "voiceMuteState");
    returning.emit("voiceMuteState", { muted: true });
    assert.deepEqual(await muted, { socketId: returning.id, muted: true });
    const roomB = (await db.collection("voicerooms").insertOne({ name: "Test-Raum", isDefault: false })).insertedId;
    const left = receive(alice, "userLeftVoice");
    assert.deepEqual(await request(returning, "joinVoiceRoom", "voicePeers", { roomId: String(roomB) }), []);
    assert.deepEqual(await left, { socketId: returning.id });
    const straySignal = [];
    const capture = (data) => straySignal.push(data);
    alice.on("offer", capture);
    returning.emit("offer", { targetId: alice.id, offer });
    await request(returning, "getVoiceRooms", "voiceRoomsList");
    await request(alice, "getVoiceRooms", "voiceRoomsList");
    alice.off("offer", capture);
    assert.deepEqual(straySignal, []);
    assert.deepEqual(await request(returning, "joinVoiceRoom", "voicePeers", { roomId: room._id }), [alice.id]);
    const disconnectLeft = receive(alice, "userLeftVoice");
    const returningId = returning.id;
    returning.disconnect();
    assert.deepEqual(await disconnectLeft, { socketId: returningId });
    const reconnect = await connect();
    await login(reconnect, "BobTest");
    assert.deepEqual(await request(reconnect, "joinVoiceRoom", "voicePeers", { roomId: room._id }), [alice.id]);
    reconnect.emit("leaveVoiceRoom");
    alice.emit("leaveVoiceRoom");
  });

  await t.test("XP-Verwaltung, Moderation und erhaltene Altdaten", async () => {
    const adminLogin = await login(admin, "Divo");
    assert.equal(adminLogin.progress.xp, 900);
    const legacy = await request(admin, "getProfile", "profileData", { username: "Altprofil" });
    assert.equal(legacy.level, 5);
    assert.equal(legacy.xp, 640);

    const xpAction = (socket, action, amount) => request(socket, "adminXp", "adminXpResult", { confirm: true, target: "AliceTest", action, amount });
    assert.equal((await xpAction(alice, "add", 500)).ok, false);
    for (const [action, amount, total, level, leveledUp] of [
      ["set", 350, 350, 3, true], ["add", 250, 600, 5, true], ["remove", 150, 450, 4, false],
    ]) {
      const progress = receive(alice, "xpUpdate");
      assert.equal((await xpAction(admin, action, amount)).xp, total);
      const current = await progress;
      assert.deepEqual([current.xp, current.level, current.leveledUp], [total, level, leveledUp]);
    }

    const message = await db.collection("messages").findOne({ username: "AliceTest" });
    const deleted = receive(alice, "adminMessageDeleted");
    const removal = request(admin, "adminDeleteMessage", "adminActionResult", { confirm: true, id: String(message._id) });
    assert.equal((await removal).ok, true);
    assert.equal((await deleted).id, String(message._id));
    assert.equal((await request(admin, "adminToggleBan", "adminActionResult", { confirm: true, username: "BobTest" })).ok, true);
    const banned = await request(admin, "getProfile", "profileData", { username: "BobTest" });
    assert.equal(banned.banned, true);
    assert.equal((await request(admin, "adminToggleBan", "adminActionResult", { confirm: true, username: "BobTest" })).ok, true);
    assert.equal((await request(admin, "adminRenameUser", "adminActionResult", { confirm: true, oldName: "BobTest", newName: "BobNeu" })).ok, true);
    assert.equal((await request(admin, "adminClearChat", "adminActionResult", { confirm: true, phrase: "CHAT LÖSCHEN" })).ok, true);
    assert.equal(await db.collection("messages").countDocuments(), 0);
    assert.equal((await request(admin, "adminDeleteUser", "adminActionResult", { confirm: true, name: "BobNeu", username: "BobNeu" })).ok, true);
    assert.equal(await users.findOne({ username: "BobNeu" }), null);
    const updated = await users.findOne({ username: "AliceTest" });
    assert.equal(updated.xp, 450);
    assert.equal(updated.coins, undefined);
    assert.equal(updated.inventory, undefined);
    const old = await users.findOne({ username: "Altprofil" });
    assert.equal(old.coins, 25);
    assert.equal(old.inventory.length, 1);
    assert.equal(old.xp, 640);
    assert.equal(await db.collection("citystates").countDocuments(), 1);
  });

  await t.test("Jugendwort, Minispiel und Rechtsseiten", async () => {
    for (const route of ["/", "/Jugendwort/", "/spiel.html", "/impressum.html", "/datenschutz.html", "/colors.css"]) {
      assert.equal((await fetch(origin + route)).status, 200, route);
    }
    const meta = await (await fetch(origin + "/api/jugendwort", { headers: { Authorization: `Bearer ${aliceToken}` } })).json();
    assert.equal(meta.candidates.length, 10);
    assert.equal((await fetch(origin + "/api/jugendwort/ballot")).status, 401);
  });
});

test("Passive XP mit kontrollierter Zeit und stabiler Benutzer-ID", {
  skip: !testMongo && "CUCURI_TEST_MONGO_URI auf eine lokale MongoDB setzen",
  timeout: 45000,
}, async (t) => {
  const uri = isolatedTestUri();
  const mongo = new MongoClient(uri, { serverSelectionTimeoutMS: 2000 });
  await mongo.connect();
  t.after(() => mongo.close());
  const users = mongo.db().collection("users");
  const messages = mongo.db().collection("messages");
  const hash = await bcrypt.hash(password, 4);
  await users.insertMany(Object.entries({ Aktiv: 146, Partner: 0, Offline: 75, SpamProbe: 0, Divo: 900 })
    .map(([username, xp]) => ({ ...(username === "Divo" && { _id: testAdminId }), username, xp, password: hash })));
  const xp = async (username) => (await users.findOne({ username })).xp;
  let server = await startServer(t, uri, { controlledClock: true });
  async function connect() {
    const socket = io(server.origin, { transports: ["websocket"], reconnection: false, forceNew: true });
    t.after(() => socket.disconnect());
    await receive(socket, "connect");
    return socket;
  }
  const admin = await connect();
  await login(admin, "Divo");
  const active = await connect();
  const { session } = await login(active, "Aktiv");
  assert.equal(session.showUserLevels, false);
  const otherTab = await connect();
  await login(otherTab, "Aktiv", session.token);
  const partner = await connect();
  const spam = await connect();
  await login(spam, "SpamProbe");

  const crossTabPreference = receive(otherTab, "levelVisibility");
  assert.equal(await request(active, "setLevelVisibility", "levelVisibility", true), true);
  assert.equal(await crossTabPreference, true);
  const send = async (socket, text) => {
    const message = receive(socket, "chatMessage", ({ msg }) => msg === text);
    socket.emit("chatMessage", text);
    await message;
  };

  active.emit("xpUpdate", { xp: 999_999 });
  active.emit("chatMessage", { username: "Divo", msg: "Nicht akzeptieren" });
  const firstChat = receive(active, "xpUpdate", ({ xp }) => xp === 149);
  await send(active, "Erste Nachricht");
  await firstChat;
  await send(otherTab, "Nachricht aus dem zweiten Tab");
  assert.equal(await xp("Aktiv"), 149);
  assert.equal(await messages.countDocuments({ msg: "Nicht akzeptieren" }), 0);

  const spamXp = receive(spam, "xpUpdate", ({ xp }) => xp === 3);
  await send(spam, "Wiederholte Nachricht");
  await spamXp;
  for (let i = 0; i < 6; i++) await send(spam, "Wiederholte Nachricht");
  const blocked = receive(spam, "chatNotice", (notice) => notice.kind === "moderation");
  for (let i = 0; i < 10; i++) spam.emit("chatMessage", "Wiederholte Nachricht");
  assert.equal((await blocked).subject, "SpamProbe");
  assert.equal(await xp("SpamProbe"), 3);
  assert.equal(await messages.countDocuments({ username: "SpamProbe" }), 7);
  spam.disconnect();

  const rooms = await request(active, "getVoiceRooms", "voiceRoomsList");
  const roomId = rooms.find((room) => room.isDefault)._id;
  const join = (socket) => request(socket, "joinVoiceRoom", "voicePeers", { roomId });
  await join(active);
  await join(otherTab);
  await server.tick(59_999);
  assert.equal(await xp("Aktiv"), 149);

  const updates = [active, otherTab].map((socket) => receive(socket, "xpUpdate"));
  const announcement = receive(otherTab, "chatNotice", (notice) => notice.kind === "levelUp");
  await server.tick(60_000);
  const afterLevel = await Promise.all(updates);
  assert.deepEqual(afterLevel.map(({ xp, leveledUp }) => [xp, leveledUp]), [[150, true], [150, true]]);
  assert.equal(afterLevel.filter(({ playLevelUp }) => playLevelUp).length, 1);
  const notice = await announcement;
  assert.equal(notice.subject, "Aktiv");
  assert.equal(notice.level, 2);
  const record = await messages.findOne({ kind: "levelUp", subject: "Aktiv" });
  assert.equal(record.level, 2);
  assert.equal(record.username, undefined);
  assert.equal(await messages.countDocuments({ kind: "levelUp", subject: "Aktiv" }), 1);

  const cooldownOver = receive(otherTab, "xpUpdate", ({ xp }) => xp === 153);
  await send(otherTab, "Nach Ablauf des Cooldowns");
  await cooldownOver;
  await login(partner, "Partner");
  await join(partner);
  active.disconnect();
  await server.tick(120_000);
  assert.equal(await xp("Aktiv"), 156);
  assert.equal(await xp("Partner"), 3);

  await server.tick(150_000);
  const wentOffline = receive(partner, "updateUserList", ({ offline }) => offline.some(({ username }) => username === "Aktiv"));
  otherTab.disconnect();
  await wentOffline;
  await server.tick(180_000);
  assert.equal(await xp("Aktiv"), 156);
  assert.equal(await xp("Partner"), 4);
  assert.equal(await xp("Offline"), 75);

  const reconnect = await connect();
  await login(reconnect, "Aktiv", session.token);
  await server.tick(239_999);
  assert.equal(await xp("Aktiv"), 156);
  await Promise.all([
    server.tick(240_000),
    request(admin, "adminXp", "adminXpResult", { confirm: true, target: "Aktiv", action: "add", amount: 10 }),
  ]);
  assert.equal(await xp("Aktiv"), 167);
  const beforeRestart = receive(reconnect, "xpUpdate", ({ xp }) => xp === 170);
  await send(reconnect, "Nachricht vor dem Neustart");
  await beforeRestart;
  await server.stop();

  server = await startServer(t, uri, { controlledClock: true });
  await server.tick(240_000);
  const afterRestart = await connect();
  const restored = await login(afterRestart, "Aktiv", session.token);
  assert.equal(restored.progress.xp, 170);
  assert.equal(restored.session.showUserLevels, true);
  assert.ok(restored.history.find(({ kind, subject, level }) => kind === "levelUp" && subject === "Aktiv" && level === 2));
  await server.tick(299_999);
  await send(afterRestart, "Cooldown läuft noch");
  assert.equal(await xp("Aktiv"), 170);
  await server.tick(300_000);
  assert.equal(await xp("Aktiv"), 171);
  const afterCooldown = receive(afterRestart, "xpUpdate", ({ xp }) => xp === 174);
  await send(afterRestart, "Cooldown abgelaufen");
  await afterCooldown;
  assert.equal(await messages.countDocuments({ kind: "levelUp", subject: "Aktiv" }), 1);
});

test("XP-Reset mit Dry-Run, verifizierter Divo-ID und Wiederholschutz", {
  skip: !testMongo && "CUCURI_TEST_MONGO_URI auf eine lokale MongoDB setzen",
}, async (t) => {
  const uri = isolatedTestUri();
  const mongo = new MongoClient(uri);
  await mongo.connect();
  t.after(() => mongo.close());
  const db = mongo.db();
  const users = db.collection("users");
  const { insertedIds } = await users.insertMany([
    { username: "Divo", xp: 12347 },
    { username: "Andere", xp: 540, xpLastChatAt: new Date(), showUserLevels: true },
  ]);
  await assert.rejects(resetPhase3Xp(uri, String(insertedIds[1]), true), /nicht zugeordnet/);
  const id = String(insertedIds[0]);
  assert.deepEqual(await resetPhase3Xp(uri, id), { state: "dryRun", affected: 1 });
  assert.equal((await users.findOne({ username: "Andere" })).xp, 540);
  assert.equal(await db.collection("appmigrations").countDocuments(), 0);
  assert.deepEqual(await resetPhase3Xp(uri, id, true), { state: "applied", affected: 1 });
  assert.equal((await users.findOne({ _id: insertedIds[0] })).xp, 12347);
  const reset = await users.findOne({ _id: insertedIds[1] });
  assert.equal(reset.xp, 0);
  assert.equal(reset.xpLastChatAt, undefined);
  assert.equal(reset.showUserLevels, true);
  await users.updateOne({ _id: insertedIds[1] }, { $inc: { xp: 3 } });
  await users.insertOne({ username: "Neu", xp: 7 });
  assert.deepEqual(await resetPhase3Xp(uri, id, true), { state: "alreadyApplied", affected: 0 });
  assert.equal((await users.findOne({ _id: insertedIds[1] })).xp, 3);
  assert.equal((await users.findOne({ username: "Neu" })).xp, 7);
});

const classVoteId = EVENT_ID;
const pollDeadline = Date.parse("2026-12-23T17:00:00.000Z");
const classWords = ["Skyrr", "Trei", "Schrobl", "Coauntry", "Hierherüber", "Lan", "Use", "In deckung", "Särie", "Dreirig"];

test("Jugendwort 8c: geheime und atomare Stimme, Neustart, Frist und Gleichstand", {
  skip: !testMongo && "CUCURI_TEST_MONGO_URI auf eine lokale MongoDB setzen",
  timeout: 35000,
}, async (t) => {
  const uri = isolatedTestUri();
  const mongo = new MongoClient(uri, { serverSelectionTimeoutMS: 2000 });
  await mongo.connect();
  t.after(() => mongo.close());
  const db = mongo.db();
  const users = db.collection("users");
  const hash = await bcrypt.hash(password, 4);
  const { insertedIds } = await users.insertMany([
    { username: "AbstimmungA", password: hash, jugendwortChoice: "alt" },
    { username: "AbstimmungB", password: hash },
    { _id: testAdminId, username: "Divo", password: hash },
  ]);
  const events = db.collection("jugendwort_events");
  let server = await startServer(t, uri, { pollTime: pollDeadline - 1000 });
  const seen = [];
  async function signIn(username) {
    const socket = io(server.origin, { transports: ["websocket"], reconnection: false, forceNew: true });
    t.after(() => socket.disconnect());
    socket.onAny((name) => seen.push(name));
    await receive(socket, "connect");
    return { socket, token: (await login(socket, username)).session.token };
  }
  const alice = await signIn("AbstimmungA");
  const bob = await signIn("AbstimmungB");
  const admin = await signIn("Divo");
  function get(path, token) {
    return fetch(server.origin + path, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  }
  function vote(token, candidateId, extra = {}) {
    return fetch(server.origin + "/api/jugendwort/ballot", {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ candidateId, ...extra }),
    });
  }

  assert.equal((await get("/api/jugendwort")).status, 401);
  const publicResponse = await get("/api/jugendwort", alice.token);
  const metadata = await publicResponse.json();
  assert.equal(publicResponse.headers.get("cache-control"), "no-store");
  assert.equal(metadata.id, classVoteId);
  assert.deepEqual(metadata.candidates.map(({ name }) => name), classWords);
  assert.ok(metadata.candidates.every((candidate) => Object.keys(candidate).sort().join() === "id,name"));
  assert.equal(metadata.closesAt, "2026-12-23T17:00:00.000Z");
  const berlin = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "numeric", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  assert.match(berlin.format(new Date(metadata.closesAt)), /23\.12\.2026,? 18:00/);
  assert.equal(metadata.closed, false);
  assert.equal(metadata.result, undefined);
  assert.equal(metadata.selection, undefined);
  assert.deepEqual(metadata.archive, { id: "jugendwort-7c", name: "Trei", votes: 6 });
  assert.equal((await get("/api/jugendwort/ballot")).status, 401);
  assert.equal((await get("/api/jugendwort/ballot", "0".repeat(64))).status, 401);
  assert.equal((await vote(null, "trei")).status, 401);
  assert.equal((await vote(alice.token, { id: "trei" })).status, 400);
  assert.equal((await vote(alice.token, "trei", { userId: String(insertedIds[1]) })).status, 400);
  assert.equal((await vote(alice.token, "unbekannt")).status, 400);
  assert.equal((await (await get("/api/jugendwort/ballot", alice.token)).json()).selection, null);

  const races = await Promise.all([
    ...Array.from({ length: 10 }, (_, index) => vote(alice.token, index % 2 ? "lan" : "use")),
    vote(bob.token, "skyrr"),
  ]);
  assert.ok(races.every((response) => response.ok));
  const parallel = await events.findOne({ _id: classVoteId });
  assert.equal(Object.keys(parallel.votes).length, 2);
  assert.ok(["lan", "use"].includes(parallel.votes[insertedIds[0]]));
  assert.equal(parallel.votes[insertedIds[1]], "skyrr");
  assert.deepEqual(await (await vote(alice.token, "trei")).json(), { selection: "trei" });

  for (const [token, ownSelection] of [[alice.token, "trei"], [bob.token, "skyrr"], [admin.token, null]]) {
    const ballot = await (await get("/api/jugendwort/ballot", token)).json();
    assert.deepEqual(Object.keys(ballot).sort(), ["closed", "closesAt", "opensAt", "published", "selection", "serverNow"]);
    assert.equal(ballot.selection, ownSelection);
  }
  for (const legacy of ["votes", "vote", "admin"]) assert.equal((await get(`/api/jugendwort/${legacy}`, admin.token)).status, 404);
  await request(admin.socket, "getProfile", "profileData", { username: "AbstimmungA" }).then((profile) => {
    assert.equal(profile.jugendwortChoice, undefined);
    assert.equal(profile.selection, undefined);
  });
  assert.equal(seen.some((name) => /jugendwort|ballot|poll/i.test(name)), false);

  for (const { socket } of [alice, bob, admin]) socket.disconnect();
  await server.stop();
  server = await startServer(t, uri, { pollTime: pollDeadline - 1 });
  assert.equal((await (await get("/api/jugendwort/ballot", alice.token)).json()).selection, "trei");
  assert.equal((await vote(alice.token, "trei")).status, 200);
  await server.tick(pollDeadline, false);
  assert.equal((await vote(alice.token, "lan")).status, 409);
  const privateFinal = await (await get("/api/jugendwort/ballot", alice.token)).json();
  assert.equal(privateFinal.closed, true);
  assert.equal(privateFinal.selection, "trei");
  assert.equal(privateFinal.result.total, 2);
  assert.deepEqual(privateFinal.result.winners, ["skyrr", "trei"]);
  assert.deepEqual(privateFinal.result.standings.slice(0, 2).map(({ votes, percent }) => [votes, percent]), [[1, 50], [1, 50]]);
  assert.equal(privateFinal.result.standings.length, 10);
  assert.equal((await get("/api/jugendwort/ballot")).status, 401);
  const guest = await get("/api/jugendwort");
  assert.equal(guest.status, 401);
  assert.deepEqual(Object.keys(await guest.json()), ["error"]);
  assert.deepEqual((await (await get("/api/jugendwort", alice.token)).json()).archive, metadata.archive);
  assert.equal((await users.findOne({ _id: insertedIds[0] })).jugendwortChoice, "alt");
});

test("Jugendwort 8c: unbeaufsichtigter Abschluss ohne Stimmen", {
  skip: !testMongo && "CUCURI_TEST_MONGO_URI auf eine lokale MongoDB setzen",
}, async (t) => {
  const uri = isolatedTestUri();
  const mongo = new MongoClient(uri);
  await mongo.connect();
  t.after(() => mongo.close());
  const db = mongo.db();
  const token = "ab".repeat(32);
  await db.collection("users").insertOne({ username: "ArchivLeser", authTokenHash: hashToken(token),
    authExpiresAt: new Date(Date.now() + 60 * 60 * 1000) });
  let server = await startServer(t, uri, { pollTime: pollDeadline - 1000 });
  const events = db.collection("jugendwort_events");
  await server.tick(pollDeadline, true); // Registrierter Server-Timer, ohne HTTP- oder Socket-Clients.
  assert.equal((await events.findOne({ _id: classVoteId })).finalizedAt.getTime(), pollDeadline);
  await server.stop();
  server = await startServer(t, uri, { pollTime: pollDeadline + 60_000 });
  const response = await fetch(server.origin + "/api/jugendwort/ballot", { headers: { Authorization: `Bearer ${token}` } });
  const { closed, result } = await response.json();
  assert.equal(closed, true);
  assert.deepEqual(result.winners, []);
  assert.equal(result.total, 0);
  assert.ok(result.standings.every(({ votes, percent }) => votes === 0 && percent === 0));
  assert.equal((await events.findOne({ _id: classVoteId })).finalizedAt.getTime(), pollDeadline);
});

test("Gastmodus: getrennte HTTP- und WebSocket-Datenströme und widerrufene Sitzungen", {
  skip: !testMongo && "CUCURI_TEST_MONGO_URI auf eine lokale MongoDB setzen",
  timeout: 35000,
}, async (t) => {
  const uri = isolatedTestUri();
  const mongo = new MongoClient(uri, { serverSelectionTimeoutMS: 2000 });
  await mongo.connect();
  t.after(() => mongo.close());
  const db = mongo.db();
  const users = db.collection("users");
  const hash = await bcrypt.hash(password, 4);
  await users.insertOne({ username: "InternesMitglied", password: hash, xp: 610, bio: "Internes Testprofil", avatar: "🎸" });
  const server = await startServer(t, uri, { guestTicks: true });
  const guestPackets = [];

  async function connect(packets = []) {
    const socket = io(server.origin, { autoConnect: false, transports: ["websocket"], reconnection: false, forceNew: true });
    t.after(() => socket.disconnect());
    socket.onAny((event, ...args) => packets.push([event, ...args]));
    const opened = receive(socket, "connect");
    const initial = receive(socket, "guestActivity");
    socket.connect();
    await opened;
    assert.deepEqual(await initial, { slots: 0 });
    return socket;
  }

  const stranger = await connect(guestPackets);
  const member = await connect();
  const { session: memberSession } = await login(member, "InternesMitglied");
  const rooms = await request(member, "getVoiceRooms", "voiceRoomsList");
  const roomId = rooms.find((room) => room.isDefault)._id;
  await request(member, "joinVoiceRoom", "voicePeers", { roomId });
  for (const [event, data] of [
    ["getProfile", { username: "InternesMitglied" }], ["chatMessage", "Gast darf das nicht veröffentlichen"],
    ["getVoiceRooms"], ["joinVoiceRoom", { roomId }], ["offer", { targetId: member.id }],
    ["voiceMuteState", { muted: true }], ["saveProfile", { bio: "Gastversuch" }],
    ["adminXp", { target: "InternesMitglied", action: "add", amount: 999 }], ["setLevelVisibility", true],
  ]) {
    assert.equal(await request(stranger, event, "authRequired", data), undefined);
  }
  const beginning = await users.findOne({ username: "InternesMitglied" });
  assert.equal(beginning.xp, 610);
  assert.equal(beginning.bio, "Internes Testprofil");
  assert.equal(await db.collection("messages").countDocuments(), 0);

  for (const msg of ["Privater Nachrichtentext A", "Privater Nachrichtentext B"]) {
    const delivered = receive(member, "chatMessage", (message) => message.msg === msg);
    member.emit("chatMessage", msg);
    await delivered;
  }
  assert.deepEqual(guestPackets.filter(([event]) => event === "guestActivity"), [["guestActivity", { slots: 0 }]]);
  const activity = receive(stranger, "guestActivity");
  await server.guestStep("flush");
  assert.deepEqual(await activity, { slots: 1 });
  assert.ok(guestPackets.every(([event]) => ["guestActivity", "authRequired"].includes(event)));
  assert.doesNotMatch(JSON.stringify(guestPackets), /InternesMitglied|Privater Nachrichtentext|Internes Testprofil|voiceConfig|voicePresence|xpUpdate|timestamp/);

  for (const route of ["/api/jugendwort", "/api/jugendwort/ballot"]) {
    const response = await fetch(server.origin + route);
    assert.equal(response.status, 401, route);
    assert.deepEqual(Object.keys(await response.json()), ["error"]);
  }
  assert.equal((await fetch(server.origin + "/downlo%61ds/Trash%20Recorder.exe")).status, 404);
  assert.equal((await fetch(server.origin + "/downloads/Trash%20Recorder.exe")).status, 404);
  const html = await (await fetch(server.origin + "/Jugendwort/")).text();
  assert.doesNotMatch(html, /Trei|Skyrr|6 Stimmen|18:00 Uhr/);
  const home = await (await fetch(server.origin + "/")).text();
  assert.match(home, /<body class="auth-required">/);
  const auth = home.match(/<div id="authModal"[\s\S]+?(?=<!-- Profil-Modal -->)/)?.[0];
  assert.ok(auth);
  assert.match(auth, /id="authModal" class="modal active"/);
  assert.match(auth, /Kein Account\? Registrieren<\/a>\s*<button id="continueAsGuest" type="button">Als Gast fortfahren<\/button>/);
  assert.doesNotMatch(auth, /class="close"|id="closeBtn"/);
  const homeJs = await (await fetch(server.origin + "/script.js")).text();
  assert.doesNotMatch(homeJs, /turn:|credential\s*:/);
  const download = await fetch(server.origin + "/downloads/Trash%20Recorder.exe", {
    method: "HEAD", headers: { Authorization: `Bearer ${memberSession.token}` },
  });
  assert.equal(download.status, 404);
  assert.doesNotMatch(home, /Trash Recorder|downloadRecorder/);

  await request(stranger, "loginWithToken", "loginError", { username: "InternesMitglied", token: "a".repeat(64) });
  const credentials = { username: "GastWirdMitglied", password };
  const promoted = await registerOpen(stranger, credentials.username);
  assert.equal(promoted.progress.xp, 0);
  assert.ok(promoted.history.some(({ msg }) => msg === "Privater Nachrichtentext A"));
  assert.equal((await request(stranger, "getProfile", "profileData", { username: "InternesMitglied" })).bio, "Internes Testprofil");

  const left = receive(stranger, "guestSession");
  stranger.emit("logout");
  await left;
  guestPackets.length = 0;
  await request(stranger, "getProfile", "authRequired", { username: "InternesMitglied" });
  const again = receive(member, "chatMessage", ({ msg }) => msg === "Vertraulich nach Logout");
  member.emit("chatMessage", "Vertraulich nach Logout");
  await again;
  const againActivity = receive(stranger, "guestActivity");
  await server.guestStep("flush");
  assert.deepEqual(await againActivity, { slots: 2 });
  assert.ok(guestPackets.every(([event]) => ["guestActivity", "authRequired"].includes(event)));
  await request(stranger, "loginWithToken", "loginError", { username: credentials.username, token: promoted.session.token });

  const fresh = await login(stranger, credentials.username);
  assert.equal(fresh.progress.xp, 0);
  await users.updateOne({ username: credentials.username }, { $unset: { authTokenHash: "", authExpiresAt: "" } });
  const expired = receive(stranger, "guestSession");
  await server.guestStep("validateMemberSessions");
  await expired;
  assert.equal((await fetch(server.origin + "/api/jugendwort", { headers: { Authorization: `Bearer ${fresh.session.token}` } })).status, 401);
  await request(stranger, "getVoiceRooms", "authRequired");

  const emptied = receive(stranger, "guestActivity", ({ slots }) => slots === 0);
  for (let i = 0; i < 8; i++) await server.guestStep("flush");
  assert.deepEqual(await emptied, { slots: 0 });
  let limited;
  for (let attempt = 0; attempt < 181 && !limited; attempt++) {
    const response = await fetch(server.origin + "/api/jugendwort");
    if (response.status === 429) limited = response;
    else assert.equal(response.status, 401);
  }
  assert.equal(limited?.headers.get("retry-after"), "60");
});

test("Login, Gastansicht und Voice auf Desktop, Tablet und Mobil", {
  skip: (!testMongo || !process.env.CUCURI_TEST_PLAYWRIGHT_PATH) &&
    "CUCURI_TEST_MONGO_URI und CUCURI_TEST_PLAYWRIGHT_PATH für den Browsertest setzen",
  timeout: 60000,
}, async (t) => {
  const { chromium } = require(process.env.CUCURI_TEST_PLAYWRIGHT_PATH);
  const uri = isolatedTestUri();
  const mongo = new MongoClient(uri, { serverSelectionTimeoutMS: 2000 });
  await mongo.connect();
  t.after(() => mongo.close());
  const server = await startServer(t, uri, { guestTicks: true });
  const browser = await chromium.launch({
    executablePath: process.env.CUCURI_TEST_BROWSER_EXECUTABLE,
    args: loopbackMediaFlags,
  });
  t.after(() => browser.close());
  const users = mongo.db().collection("users");
  await users.insertOne({ username: "VorschauMitglied", password: await bcrypt.hash(password, 4) });
  const member = io(server.origin, { transports: ["websocket"], reconnection: false });
  t.after(() => member.disconnect());
  await login(member, "VorschauMitglied");
  const privateMessage = "<strong>Privater Verlauf für den Browser-Regressionscheck</strong>";
  await request(member, "chatMessage", "chatMessage", privateMessage);
  await server.guestStep("flush");

  for (const [label, viewport] of [
    ["Desktop", { width: 1440, height: 900 }],
    ["Tablet", { width: 820, height: 850 }],
    ["Mobil", { width: 390, height: 844 }],
  ]) {
    await t.test(label, async () => {
      const mobile = label === "Mobil";
      const page = await browser.newPage({ viewport, isMobile: mobile, hasTouch: mobile });
      try {
        page.setDefaultTimeout(5000);
        const listenOnly = label === "Tablet";
        await page.addInitScript(({ listenOnly }) => {
          window.testMicCalls = 0;
          window.testTracks = [];
          const acquire = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
          navigator.mediaDevices.getUserMedia = async (options) => {
            window.testMicCalls++;
            if (listenOnly) throw new DOMException("Test", "NotAllowedError");
            const stream = await acquire(options);
            window.testTracks.push(...stream.getTracks());
            return stream;
          };
        }, { listenOnly });
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        const username = "Browser" + label;
        const shown = (selector) => page.locator(selector).waitFor({ state: "visible" });
        const hidden = (selector) => page.locator(selector).waitFor({ state: "hidden" });
        const tiles = page.locator(".guest-chat-tile");
        const history = page.getByText(privateMessage, { exact: true });
        const assertLogin = async () => {
          await shown("#loginUsername");
          await shown("#continueAsGuest");
          await hidden("#chatContainer");
          assert.equal(await page.locator("#authModal .close").count(), 0);
          const button = await page.locator("#continueAsGuest").boundingBox();
          assert.ok(button && button.x >= 0 && button.x + button.width <= viewport.width &&
            button.y + button.height <= viewport.height);
        };
        const enterGuest = async () => {
          await page.locator("#continueAsGuest").click();
          await hidden("#authModal");
          await shown("#guestLogin");
          await hidden("#logoutBtn");
          await tiles.first().waitFor();
          assert.equal(await history.count(), 0);
          assert.equal(await page.locator("#messageInput").isDisabled(), true);
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        };
        const signIn = async () => {
          await page.locator("#loginUsername").fill(username);
          await page.locator("#loginPassword").fill(password);
          await page.locator("#loginBtn").click();
          await shown("#logoutBtn");
          await hidden("#authModal");
          await history.waitFor();
        };

        await page.goto(server.origin);
        await assertLogin();
        await page.keyboard.press("Escape");
        await assertLogin();
        await enterGuest();
        assert.equal(await page.evaluate(() => window.testMicCalls), 0);
        await page.locator("#guestLogin").click();
        await assertLogin();
        await enterGuest();
        await page.locator("#sendBtn").click();
        await assertLogin();
        await page.locator("#switchToRegister").click();
        await hidden("#invitationField");
        await page.locator("#regUsername").fill(username);
        await page.locator("#regPassword").fill(password);
        await page.locator("#registerBtn").click();
        await shown("#logoutBtn");
        await hidden("#authModal");
        assert.deepEqual(await page.evaluate(() => ({
          session: Boolean(sessionStorage.getItem("cucuri_session")),
          persistent: Boolean(localStorage.getItem("cucuri_session")),
        })), { session: true, persistent: false });
        await page.reload();
        await shown("#logoutBtn");
        await hidden("#authModal");
        await history.waitFor();
        assert.equal(await page.locator(".msg-text strong").count(), 0);
        if (label !== "Desktop") await page.locator("#voiceMobileToggle").click();
        const voice = page.locator(label === "Desktop" ? "#voiceSidebar" : "#voicePanelMobile");
        await voice.getByRole("button", { name: "Voice beitreten" }).click();
        await voice.getByRole("button", { name: listenOnly ? "Verbunden (nur Zuhören)" : "Im Voice verbunden" }).waitFor();
        assert.equal(await page.evaluate(() => window.testMicCalls), 1);
        if (listenOnly) assert.equal(await voice.getByRole("button", { name: "Nur Zuhören", exact: true }).isDisabled(), true);
        await page.locator("#logoutBtn").click();
        await assertLogin();
        assert.equal(await page.evaluate(() => window.testTracks.every((track) => track.readyState === "ended")), true);
        assert.equal(await history.count(), 0);
        assert.equal(await page.evaluate(() => localStorage.getItem("cucuri_session")), null);
        await enterGuest();
        await page.evaluate(({ username }) => {
          localStorage.setItem("cucuri_session", JSON.stringify({ username, token: "1".repeat(64) }));
        }, { username });
        await page.reload();
        await page.getByText("Sitzung abgelaufen. Bitte erneut einloggen.").waitFor();
        await assertLogin();
        await signIn();
        await users.updateOne({ username }, { $unset: { authTokenHash: "", authExpiresAt: "" } });
        await server.guestStep("validateMemberSessions");
        await assertLogin();
        assert.equal(await history.count(), 0);
        await enterGuest();
        assert.deepEqual(errors, []);
      } finally {
        await page.close();
      }
    });
  }

  await t.test("WebRTC-Audio zwischen zwei Browsern und Aufräumen nach Trennung", async (mediaTest) => {
    const speaker = await browser.newPage();
    const listener = await browser.newPage();
    try {
      for (const [page, username] of [[speaker, "BrowserDesktop"], [listener, "BrowserTablet"]]) {
        await page.addInitScript((relay) => {
          window.testPeers = [];
          const OriginalPeer = window.RTCPeerConnection;
          window.RTCPeerConnection = class extends OriginalPeer {
            constructor(config) {
              super(relay ? { ...config, iceTransportPolicy: "relay" } : config);
              window.testPeers.push(this);
            }
          };
        }, Boolean(testRelaySecret));
        await page.goto(server.origin);
        await page.locator("#loginUsername").fill(username);
        await page.locator("#loginPassword").fill(password);
        await page.locator("#loginBtn").click();
        await page.locator("#logoutBtn").waitFor();
      }
      await listener.evaluate(() => {
        navigator.mediaDevices.getUserMedia = async () => { throw new DOMException("Test", "NotAllowedError"); };
      });
      await speaker.locator("#voiceJoinBtn").click();
      await speaker.getByRole("button", { name: "Im Voice verbunden", exact: true }).waitFor();
      await listener.locator("#voiceJoinBtn").click();
      await listener.locator("audio[data-voice-peer]").waitFor({ state: "attached" });
      const receivedAudio = await listener.evaluate(async () => {
        const peer = window.testPeers[0];
        for (let attempt = 0; attempt < 100; attempt++) {
          const stats = await peer.getStats();
          if ([...stats.values()].some((stat) => stat.type === "inbound-rtp" &&
            stat.kind === "audio" && stat.packetsReceived > 0)) return true;
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        return false;
      });
      if (!receivedAudio) mediaTest.diagnostic(JSON.stringify({
        speaker: await mediaDiagnostics(speaker), listener: await mediaDiagnostics(listener),
      }));
      assert.equal(receivedAudio, true);
      assert.equal(await listener.evaluate(() => window.testPeers[0].getSenders().every((sender) => !sender.track)), true);
      await speaker.close();
      await listener.waitForFunction(() =>
        window.testPeers[0]?.connectionState === "closed" && !document.querySelector("audio[data-voice-peer]"));
    } finally {
      await Promise.all([speaker.close(), listener.close()]);
    }
  });
});

test("Sitzungsablauf, Rollenbindung, Bann und Origin über HTTP und WebSocket", {
  skip: !testMongo && "CUCURI_TEST_MONGO_URI auf eine lokale MongoDB setzen",
  timeout: 35000,
}, async (t) => {
  const uri = isolatedTestUri();
  const mongo = new MongoClient(uri, { serverSelectionTimeoutMS: 2000 });
  await mongo.connect();
  t.after(() => mongo.close());
  const users = mongo.db().collection("users");
  const hash = await bcrypt.hash(password, 4);
  const legacyToken = "ab".repeat(32);
  await users.insertMany([
    { _id: testAdminId, username: "SchulAdmin", password: hash },
    { username: "Divo", password: hash, authToken: legacyToken },
    { username: "SitzungsTest", password },
  ]);
  const server = await startServer(t, uri, { guestTicks: true });
  async function connect() {
    const socket = io(server.origin, { autoConnect: false, transports: ["websocket"], reconnection: false, forceNew: true });
    t.after(() => socket.disconnect());
    const connected = receive(socket, "connect");
    socket.connect();
    await connected;
    return socket;
  }
  const get = (route, token) => fetch(server.origin + route, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  const health = await get("/healthz");
  assert.deepEqual(await health.json(), { ready: true });
  assert.equal(health.headers.get("x-content-type-options"), "nosniff");
  assert.match(health.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  const wrongOrigin = await fetch(server.origin + "/socket.io/?EIO=4&transport=polling", {
    headers: { Origin: "https://example.invalid" },
  });
  assert.equal(wrongOrigin.status, 403);
  assert.equal((await get("/api/jugendwort", legacyToken)).status, 401);

  const admin = await connect();
  const unprivileged = await connect();
  const member = await connect();
  assert.equal((await login(admin, "SchulAdmin")).session.isAdmin, true);
  assert.equal((await login(unprivileged, "Divo")).session.isAdmin, false);
  assert.equal((await request(unprivileged, "adminXp", "adminXpResult", {
    target: "SitzungsTest", action: "set", amount: 500,
  })).ok, false);
  for (let attempt = 0; attempt < 10; attempt++) {
    assert.match(await request(member, "login", "loginError", { username: "Divo", password: "wrong-synthetic" }), /Falsche Daten/);
  }
  assert.match(await request(member, "login", "loginError", { username: "Divo", password }), /Zu viele Versuche/);
  assert.match(await request(member, "register", "registerError", { username: "NeuerTest", password: "ä".repeat(37) }), /UTF-8-Bytes/);
  const before = Date.now();
  const { session } = await login(member, "SitzungsTest");
  const stored = await users.findOne({ username: "SitzungsTest" });
  assert.equal(stored.authToken, undefined);
  assert.equal(stored.authTokenHash, hashToken(session.token));
  assert.match(stored.password, /^\$2[aby]\$/);
  assert.ok(stored.authExpiresAt.getTime() >= before + 12 * 60 * 60 * 1000);
  assert.ok(stored.authExpiresAt.getTime() <= Date.now() + 12 * 60 * 60 * 1000);
  assert.equal((await get("/api/jugendwort", session.token)).status, 200);
  assert.equal((await get("/api/jugendwort", stored.authTokenHash)).status, 401);

  const connectedTab = await connect();
  await login(connectedTab, "SitzungsTest", session.token);
  const room = (await request(member, "getVoiceRooms", "voiceRoomsList")).find((item) => item.isDefault);
  await request(member, "joinVoiceRoom", "voicePeers", { roomId: room._id });
  const expelled = [receive(member, "guestSession"), receive(connectedTab, "guestSession")];
  assert.equal((await request(admin, "adminToggleBan", "adminActionResult", { confirm: true, username: "SitzungsTest" })).ok, true);
  await Promise.all(expelled);
  assert.equal((await get("/api/jugendwort/ballot", session.token)).status, 401);
  await request(member, "getProfile", "authRequired", { username: "SchulAdmin" });
  await request(member, "joinVoiceRoom", "authRequired", { roomId: room._id });
  assert.equal((await request(admin, "adminToggleBan", "adminActionResult", { confirm: true, username: "SitzungsTest" })).ok, true);
  await request(member, "loginWithToken", "loginError", { username: "SitzungsTest", token: session.token });
  const renewed = await request(member, "login", "loginSuccess", { username: "SitzungsTest", password, remember: true });
  const remembered = await users.findOne({ username: "SitzungsTest" });
  assert.ok(remembered.authExpiresAt.getTime() >= before + 7 * 24 * 60 * 60 * 1000);
  const expired = receive(member, "guestSession");
  await users.updateOne({ _id: remembered._id }, { $set: { authExpiresAt: new Date(0) } });
  await server.guestStep("validateMemberSessions");
  await expired;
  assert.equal((await get("/api/jugendwort", renewed.token)).status, 401);
  await request(member, "loginWithToken", "loginError", { username: "SitzungsTest", token: renewed.token });
});

test("Gleichzeitige Gäste und Mitglieder mit zwei Voice-Räumen", {
  skip: !testMongo && "CUCURI_TEST_MONGO_URI auf eine lokale MongoDB setzen",
  timeout: 25000,
}, async (t) => {
  const uri = isolatedTestUri();
  const mongo = new MongoClient(uri, { serverSelectionTimeoutMS: 2000 });
  await mongo.connect();
  t.after(() => mongo.close());
  const db = mongo.db();
  const accounts = Array.from({ length: 8 }, (_, index) => ({
    username: "Parallel" + index,
    token: randomUUID().replaceAll("-", "").repeat(2),
  }));
  await db.collection("users").insertMany(accounts.map(({ username, token }) => ({
    username, authTokenHash: hashToken(token), authExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
  })));
  const extraRoom = (await db.collection("voicerooms").insertOne({ name: "Test-Raum", isDefault: false })).insertedId;
  const server = await startServer(t, uri, { guestTicks: true });
  async function connect(account) {
    const socket = io(server.origin, { autoConnect: false, transports: ["websocket"], reconnection: false });
    t.after(() => socket.disconnect());
    const frames = [];
    socket.onAny((event, ...args) => frames.push([event, ...args]));
    const snapshot = receive(socket, "guestActivity");
    socket.connect();
    assert.deepEqual(await snapshot, { slots: 0 });
    if (account) await login(socket, account.username, account.token);
    return { socket, frames };
  }
  const connections = await Promise.all([...accounts, ...Array(12).fill(null)].map(connect));
  const members = connections.slice(0, accounts.length);
  const guests = connections.slice(accounts.length);
  const rooms = await request(members[0].socket, "getVoiceRooms", "voiceRoomsList");
  const firstRoom = rooms.find((room) => room.isDefault)._id;
  await Promise.all(members.map(({ socket }, index) => request(socket, "joinVoiceRoom", "voicePeers", {
    roomId: index < 4 ? firstRoom : String(extraRoom),
  })));
  const incoming = members.map(({ socket }) => receive(socket, "chatMessage"));
  members[0].socket.emit("chatMessage", "Gleichzeitiger privater Chat und öffentliche Vorschau");
  await Promise.all(incoming);
  const previews = guests.map(({ socket }) => receive(socket, "guestActivity", ({ slots }) => slots === 1));
  await server.guestStep("flush");
  await Promise.all(previews);
  assert.ok(guests.every(({ frames }) => frames.length === 2 &&
    frames.every(([event, data]) => event === "guestActivity" && Object.keys(data).join() === "slots")));
});

test("Persistierte Levelmeldung wird nach Schreibfehler und Neustart einmal zugestellt", {
  skip: !testMongo && "CUCURI_TEST_MONGO_URI auf eine lokale MongoDB setzen",
  timeout: 25000,
}, async (t) => {
  const uri = isolatedTestUri();
  const mongo = new MongoClient(uri, { serverSelectionTimeoutMS: 2000 });
  await mongo.connect();
  t.after(() => mongo.close());
  const db = mongo.db();
  const hash = await bcrypt.hash(password, 4);
  await db.collection("users").insertMany([
    { _id: testAdminId, username: "Divo", password: hash },
    { username: "LevelProbe", password: hash, xp: 149 },
  ]);
  let server = await startServer(t, uri, { noticeFailure: true });
  const admin = io(server.origin, { transports: ["websocket"], reconnection: false });
  t.after(() => admin.disconnect());
  await login(admin, "Divo");
  const failed = server.noticeWriteFailed();
  const result = await request(admin, "adminXp", "adminXpResult", { confirm: true, target: "LevelProbe", action: "add", amount: 1 });
  assert.equal(result.xp, 150);
  await failed;
  const account = await db.collection("users").findOne({ username: "LevelProbe" });
  assert.equal(account.xpNotices.length, 1);
  const { _id } = account.xpNotices[0];
  assert.equal(await db.collection("messages").countDocuments({ _id }), 0);
  admin.disconnect();
  await server.stop();

  server = await startServer(t, uri, { guestTicks: true });
  const member = io(server.origin, { transports: ["websocket"], reconnection: false });
  t.after(() => member.disconnect());
  const notice = receive(member, "chatNotice", (message) => message.subject === "LevelProbe");
  await login(member, "LevelProbe");
  await server.guestStep("publishLevelNotices");
  assert.equal((await notice).level, 2);
  await server.guestStep("publishLevelNotices");
  assert.equal(await db.collection("messages").countDocuments({ _id }), 1);
  assert.deepEqual((await db.collection("users").findOne({ username: "LevelProbe" })).xpNotices, []);
});

test("Admin Center: Rollen, Moderation, Stimme, Einladungen und Persistenz über HTTP und WebSocket", {
  skip: !testMongo && "CUCURI_TEST_MONGO_URI auf eine lokale MongoDB setzen", timeout: 50000,
}, async (t) => {
  const uri = isolatedTestUri();
  const mongo = new MongoClient(uri, { serverSelectionTimeoutMS: 2000 });
  await mongo.connect();
  t.after(() => mongo.close());
  const db = mongo.db();
  const users = db.collection("users");
  const hash = await bcrypt.hash(password, 4);
  const { insertedIds } = await users.insertMany([
    { _id: testAdminId, username: "SchulAdmin", password: hash },
    { username: "Divo", password: hash },
    { username: "ModerationA", password: hash, xp: 155 },
    { username: "ModerationB", password: hash },
  ]);
  const aId = String(insertedIds[2]);
  const bId = String(insertedIds[3]);
  let server = await startServer(t, uri, { pollTime: pollDeadline - 60_000, registrationFailure: true });
  async function connect() {
    const socket = io(server.origin, { autoConnect: false, transports: ["websocket"], reconnection: false });
    t.after(() => socket.disconnect());
    const ready = receive(socket, "connect");
    socket.connect();
    await ready;
    return socket;
  }
  const admin = await connect();
  const normal = await connect();
  const a = await connect();
  const b = await connect();
  const { session: root } = await login(admin, "SchulAdmin");
  const { session: other } = await login(normal, "Divo");
  const { session: aSession } = await login(a, "ModerationA");
  let { session: bSession } = await login(b, "ModerationB");
  assert.equal(root.isAdmin, true);
  assert.equal(other.isAdmin, false);
  const get = (route, token, options = {}) => fetch(server.origin + route, {
    ...options, headers: { ...options.headers, ...(token ? { Authorization: "Bearer " + token } : {}) },
  });
  const action = (type, options = {}, token = root.token) => get("/api/admin/actions", token, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type, ...options }),
  });
  const ok = async (type, options) => {
    const response = await action(type, options);
    const json = await response.json();
    assert.equal(response.status, 200, type + " " + JSON.stringify(json));
    return json;
  };
  const state = async () => (await get("/api/admin/state", root.token)).json();
  for (const token of [null, other.token]) {
    assert.equal((await get("/api/admin/state", token)).status, 403);
    assert.equal((await get("/api/admin/open", token, { method: "POST" })).status, 403);
    assert.equal((await get("/api/admin/audit", token)).status, 403);
    assert.equal((await action("system.maintenance", { enabled: true }, token)).status, 403);
  }
  assert.equal((await get("/admin", null)).status, 403);
  const grant = await get("/api/admin/open", root.token, { method: "POST" });
  assert.equal(grant.status, 200);
  const cookie = grant.headers.get("set-cookie");
  assert.match(cookie, /HttpOnly/i);
  assert.equal((await get("/admin", null, { headers: { Cookie: cookie.split(";")[0] } })).status, 200);
  assert.equal((await state()).version, "2.0.0");
  assert.equal((await action("user.delete", { id: String(testAdminId), name: "SchulAdmin", confirm: true })).status, 400);
  assert.equal((await action("user.ban", { id: String(testAdminId), mode: "permanent", confirm: true })).status, 400);
  assert.equal((await action("user.delete", { id: aId, name: "Falsch", confirm: true })).status, 400);
  assert.equal((await action("chat.clear", { confirm: true })).status, 400);

  const received = request(a, "chatMessage", "chatMessage", "Nachricht zur Moderation");
  const first = await received;
  await request(b, "reportMessage", "moderationFeedback", { messageId: first._id, reason: "Testmeldung" });
  const blocked = await request(b, "setUserBlocked", "blockedUsers", { username: "ModerationA", blocked: true });
  assert.deepEqual(blocked, ["ModerationA"]);
  const leaked = [];
  b.on("chatMessage", (entry) => leaked.push(entry.msg));
  await request(a, "chatMessage", "chatMessage", "Blockierte Nachricht");
  await request(b, "getVoiceRooms", "voiceRoomsList");
  assert.deepEqual(leaked, []);
  await ok("chat.settings", { locked: false, seconds: 60 });
  await request(a, "chatMessage", "chatMessage", "Erste Slowmode-Nachricht");
  assert.match(await request(a, "chatMessage", "moderationFeedback", "Zu schnell"), /Warte/);
  await ok("chat.settings", { locked: true, seconds: 0 });
  assert.match(await request(a, "chatMessage", "moderationFeedback", "Gesperrter Chat"), /gesperrt/);
  await ok("chat.settings", { locked: false, seconds: 0 });
  await ok("chat.mute", { id: aId, minutes: 5, confirm: true });
  assert.match(await request(a, "chatMessage", "moderationFeedback", "Schreibsperre"), /Schreiben/);
  await ok("chat.mute", { id: aId, minutes: 0, confirm: true });
  const announcement = receive(b, "chatNotice", (value) => value.kind === "announcement");
  await ok("chat.announce", { text: "Testbetrieb der Community" });
  assert.equal((await announcement).msg, "Testbetrieb der Community");
  const { reports } = await state();
  assert.ok(reports.some((report) => report.messageId === first._id && !Object.hasOwn(report, "reporter")));
  await ok("report.resolve", { id: String(reports[0]._id), status: "reviewed", confirm: true });
  await ok("chat.delete", { id: first._id, confirm: true });

  await ok("voice.create", { name: "Test-Raum" });
  const created = (await state()).rooms.find((room) => room.name === "Test-Raum");
  const roomId = String(created._id);
  await ok("voice.rename", { id: roomId, name: "Moderationsraum" });
  await request(b, "joinVoiceRoom", "voicePeers", { roomId });
  const kicked = receive(b, "voiceKicked");
  await ok("voice.kick", { id: bId, roomId, confirm: true });
  await kicked;
  await ok("voice.lock", { id: roomId, locked: true, confirm: true });
  assert.match(await request(b, "joinVoiceRoom", "voiceError", { roomId }), /gesperrt/);
  await ok("voice.lock", { id: roomId, locked: false, confirm: true });
  await ok("voice.exclude", { id: bId, minutes: 15, confirm: true });
  assert.match(await request(b, "joinVoiceRoom", "voiceError", { roomId }), /vorübergehend/);
  await ok("voice.exclude", { id: bId, minutes: 0, confirm: true });
  await ok("voice.delete", { id: roomId, confirm: true });
  const xp = await ok("user.xp", { id: aId, action: "level", amount: 5, confirm: true });
  assert.deepEqual(xp.data, { xp: 600, level: 5 });

  const expelled = receive(a, "guestSession");
  await ok("user.ban", { id: aId, mode: "temporary", minutes: 20, confirm: true, reason: "Prüfung" });
  await expelled;
  assert.equal((await get("/api/jugendwort", aSession.token)).status, 401);
  await request(a, "login", "loginError", { username: "ModerationA", password });
  await users.updateOne({ _id: insertedIds[2] }, { $set: { bannedUntil: new Date(0) } });
  await login(a, "ModerationA");
  await ok("user.ban", { id: aId, mode: "permanent", confirm: true });
  assert.equal((await users.findOne({ _id: insertedIds[2] })).isBanned, true);
  await ok("user.ban", { id: aId, mode: "off", confirm: true });
  await login(a, "ModerationA");
  const revoked = receive(a, "guestSession");
  await ok("user.revoke", { id: aId, confirm: true });
  await revoked;
  await ok("user.rename", { id: aId, name: "ModerationNeu", confirm: true });
  assert.equal((await users.findOne({ _id: insertedIds[2] })).username, "ModerationNeu");

  await ok("system.registration", { mode: "invite", confirm: true });
  const invalid = await connect();
  await request(invalid, "register", "registerError", { username: "OhneEinladung", password });
  const { data: invite } = await ok("invite.create");
  assert.match(await request(invalid, "register", "registerError", {
    username: "FehlerEinladung", password, invitation: invite.code,
  }), /fehlgeschlagen/);
  assert.equal(await users.countDocuments({ username: "FehlerEinladung" }), 0);
  assert.equal((await db.collection("community_invites").findOne({ _id: new ObjectId(invite.id) })).status, "open");
  const { data: unusable } = await ok("invite.create");
  await ok("invite.revoke", { id: unusable.id, confirm: true });
  await request(invalid, "register", "registerError", { username: "MitWiderruf", password, invitation: unusable.code });
  const invitationSockets = [await connect(), await connect()];
  const attempts = invitationSockets.map(async (socket, index) => {
    const result = new Promise((resolve) => {
      socket.once("registerSuccess", () => resolve(true));
      socket.once("registerError", () => resolve(false));
    });
    socket.emit("register", { username: "Einladung" + index, password, invitation: invite.code });
    return result;
  });
  assert.deepEqual((await Promise.all(attempts)).sort(), [false, true]);
  await ok("system.registration", { mode: "closed", confirm: true });
  await request(invalid, "register", "registerError", { username: "Geschlossen", password });
  assert.equal((await (await get("/api/access")).json()).registration, "closed");

  const opensAt = new Date(Date.now() + 120000).toISOString();
  const closesAt = new Date(Date.now() + 240000).toISOString();
  await ok("poll.draft", { title: "Testevent", opensAt, closesAt, candidates: ["Eins", "Zwei"] });
  const { drafts, poll } = await state();
  assert.equal(poll.closed, false);
  assert.equal(poll.result, undefined);
  assert.equal(poll.selection, undefined);
  const eventId = String(drafts[0]._id);
  await ok("poll.publish", { id: eventId, confirm: true });
  assert.equal((await action("poll.draft", { id: eventId, title: "Nachträglich geändert", opensAt, closesAt, candidates: ["Eins", "Zwei"], confirm: true })).status, 400);
  const futurePath = "/api/jugendwort/events/" + eventId + "/ballot";
  assert.equal((await get(futurePath)).status, 401);
  const future = await (await get(futurePath, bSession.token)).json();
  assert.equal(future.beforeStart, true);
  assert.equal(future.result, undefined);
  await db.collection("jugendwort_future").updateOne({ _id: new ObjectId(eventId) }, { $set: { opensAt: new Date(0) } });
  assert.equal((await get(futurePath, bSession.token, { method: "PUT", headers: { "Content-Type": "application/json" }, body: '{"candidateId":"c0"}' })).status, 200);
  assert.equal((await (await get(futurePath, root.token)).json()).selection, null);
  const audit = await (await get("/api/admin/audit?status=success&kind=invite", root.token)).json();
  assert.equal(audit.items.length, 3);
  assert.doesNotMatch(JSON.stringify(audit), new RegExp(invite.code));

  const maintenanceKick = receive(b, "guestSession");
  await ok("chat.settings", { locked: true, seconds: 45 });
  await ok("system.maintenance", { enabled: true, message: "Kurze Wartung", confirm: true });
  await maintenanceKick;
  assert.equal((await get("/", null, { redirect: "manual" })).headers.get("location"), "/maintenance.html");
  assert.equal((await get("/api/jugendwort", bSession.token)).status, 503);
  assert.equal((await get("/API/JUGENDWORT", bSession.token)).status, 503);
  assert.equal((await get("/api/admin/state", root.token)).status, 200);
  await server.stop();
  server = await startServer(t, uri, { pollTime: pollDeadline - 30_000 });
  assert.equal((await (await get("/api/access")).json()).maintenance, true);
  assert.equal((await (await get("/api/access")).json()).registration, "closed");
  const persisted = await state();
  assert.equal(persisted.settings.chatLocked, true);
  assert.equal(persisted.settings.slowSeconds, 45);
  await ok("system.maintenance", { enabled: false, confirm: true });
  assert.equal((await get("/")).status, 200);
  const returning = await connect();
  ({ session: bSession } = await login(returning, "ModerationB", bSession.token));
  assert.equal((await (await get(futurePath, bSession.token)).json()).selection, "c0");
  await db.collection("jugendwort_future").updateOne({ _id: new ObjectId(eventId) }, { $set: { closesAt: new Date(1) } });
  assert.equal((await (await get(futurePath, root.token)).json()).result.total, 1);
  assert.equal((await action("user.delete", { id: aId, name: "ModerationNeu", confirm: true })).status, 200);
  assert.equal(await users.findOne({ _id: insertedIds[2] }), null);
});

test("Admin Center im Browser: acht Kategorien, 320 px und geschützte Oberfläche", {
  skip: (!testMongo || !process.env.CUCURI_TEST_PLAYWRIGHT_PATH) && "MongoDB und Playwright konfigurieren",
  timeout: 50000,
}, async (t) => {
  const { chromium } = require(process.env.CUCURI_TEST_PLAYWRIGHT_PATH);
  const uri = isolatedTestUri();
  const mongo = new MongoClient(uri, { serverSelectionTimeoutMS: 2000 });
  await mongo.connect();
  t.after(() => mongo.close());
  const db = mongo.db();
  const rootId = await initializeFreshDatabase(mongo, db, "production", password);
  const hash = await bcrypt.hash(password, 4);
  await db.collection("users").insertMany([
    { username: "DemoMinze", password: hash, xp: 720, avatar: "🐼" },
    { username: "DemoMohn", password: hash, xp: 240, avatar: "🎧" },
    { username: "DemoKiesel", password: hash, xp: 55, avatar: "⭐" },
  ]);
  await db.collection("messages").insertMany([
    { username: "DemoMinze", msg: "Wer ist nachher in der Voice-Lobby?", timestamp: "16:12" },
    { username: "DemoKiesel", msg: "Ich bin ab 17 Uhr dabei.", timestamp: "16:14" },
    { username: "DemoMohn", msg: "Alles klar, bis später!", timestamp: "16:16" },
  ]);
  const server = await startServer(t, uri, { adminOverride: rootId, pollTime: Date.now(), unpublishedPoll: true });
  const browser = await chromium.launch({ executablePath: process.env.CUCURI_TEST_BROWSER_EXECUTABLE });
  t.after(() => browser.close());
  const destination = process.env.CUCURI_TEST_ADMIN_SCREENSHOTS;
  const categories = [["Übersicht", "01-uebersicht"], ["Benutzer", "02-benutzer"], ["Chat", "03-chat"], ["Voice", "04-voice"],
    ["Level", "05-level"], ["Jugendwort", "06-jugendwort"], ["System", "07-system"], ["Admin-Protokoll", "08-protokoll"]];
  async function loadAdmin(page, setup = false) {
    await page.goto(server.origin);
    await page.locator("#loginUsername").fill("Divo");
    await page.locator("#loginPassword").fill(password);
    await page.locator("#loginBtn").click();
    await page.locator("#adminToggle").waitFor();
    if (setup) {
      await page.evaluate(async () => {
        const headers = { Authorization: "Bearer " + cucuriSession.load().token, "Content-Type": "application/json" };
        const future = new Date(Date.now() + 86400000 * 45).toISOString();
        const closes = new Date(Date.now() + 86400000 * 50).toISOString();
        for (const data of [
          { type: "voice.create", name: "Gruppenraum" },
          { type: "chat.announce", text: "Das Klassentreffen startet am Freitag in der Lobby." },
          { type: "invite.create" },
          { type: "poll.draft", title: "Jugendwort im Frühjahr", opensAt: future, closesAt: closes, candidates: ["Eins", "Zwei"] },
        ]) {
          const response = await fetch("/api/admin/actions", { method: "POST", headers, body: JSON.stringify(data) });
          if (!response.ok) throw new Error("Vorschau konnte nicht vorbereitet werden.");
        }
      });
    }
    await page.locator("#adminToggle").click();
    await page.waitForURL(/\/admin/);
    await page.locator("#view[aria-busy=false]").waitFor();
    await page.evaluate(() => document.fonts.ready);
  }
  const guest = await browser.newPage();
  await guest.goto(server.origin);
  await guest.locator("#continueAsGuest").click();
  assert.equal(await guest.locator("#adminToggle").isVisible(), false);
  assert.equal((await guest.goto(server.origin + "/admin")).status(), 403);
  await guest.goto(server.origin);
  await guest.locator("#loginUsername").fill("DemoMinze");
  await guest.locator("#loginPassword").fill(password);
  await guest.locator("#loginBtn").click();
  await guest.locator("#logoutBtn").waitFor();
  assert.equal(await guest.locator("#adminToggle").isVisible(), false);
  await guest.close();

  const widths = destination ? [1440, 1920, 1024, 820, 390, 320, 844] : [1440, 820, 320];
  for (const width of widths) {
    const viewport = { width, height: width === 844 ? 390 : width <= 390 ? 740 : 900 };
    const page = await browser.newPage({ viewport, isMobile: width <= 390, hasTouch: width <= 390, reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    try {
      await loadAdmin(page, viewport.width === 1440);
      for (const [label, filename] of categories) {
        if (width <= 390) await page.locator("#mobileCategory").selectOption({ label });
        else await page.locator("#categories").getByRole("button", { name: label, exact: true }).click();
        await page.getByRole("heading", { name: label, exact: true, level: 1 }).waitFor();
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, label);
        if (label === "Jugendwort") {
          assert.equal(await page.getByText("Wartet auf Freigabe", { exact: true }).isVisible(), true);
          const draft = page.getByText("Jugendwort im Frühjahr", { exact: true });
          assert.ok(await draft.evaluate((element) => element.getBoundingClientRect().height <= 50),
            "Der Entwurfstitel bleibt bei " + width + " px lesbar.");
          await page.getByRole("button", { name: "Abstimmung starten", exact: true }).click();
          await page.getByRole("dialog").waitFor();
          await page.getByRole("button", { name: "Abbrechen" }).click();
        }
        if (label === "Benutzer") {
          const filter = page.getByLabel("Benutzernamen suchen");
          await filter.fill("DemoMinze");
          const selectUser = page.getByRole("button", { name: "Auswählen", exact: true });
          assert.equal(await selectUser.count(), 1);
          await selectUser.click();
          await filter.fill("");
          await page.getByRole("button", { name: "Namen ändern" }).click();
          await page.getByRole("dialog").waitFor();
          if (destination) await page.screenshot({ path: path.join(destination, "cucuri-admin-" + width + "-dialog.png") });
          await page.getByRole("button", { name: "Abbrechen" }).click();
        }
        if (destination) {
          await page.screenshot({ path: path.join(destination, "cucuri-admin-" + viewport.width + "-" + filename + ".png"), fullPage: true });
        }
      }
      assert.deepEqual(errors, []);
    } finally { await page.close(); }
  }
});
