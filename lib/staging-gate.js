const { createHash, createHmac, randomBytes, timingSafeEqual } = require("node:crypto");
const express = require("express");

const cookie = "cucuri_staging_access";
const lifetime = 8 * 60 * 60 * 1000;
const page = '<!doctype html><html lang="de"><meta charset="utf-8"><title>Cucuri Staging</title>' +
  '<main><h1>Cucuri Staging</h1><form action="/__staging_access" method="post">' +
  '<label>Staging-Zugang <input name="access" type="password" maxlength="160" required></label> ' +
  '<button>Weiter</button></form></main></html>';

function sendLoginPage(res, status) {
  // A native POST from a no-referrer document can send Origin: null.
  return res.set("Referrer-Policy", "same-origin").status(status).type("html").send(page);
}

function createStagingGate(password, { originAllowed, admit }) {
  if (typeof password !== "string" || password.length < 24 || password.length > 160) {
    throw new Error("CUCURI_STAGING_GATE_PASSWORD fehlt oder ist ungültig.");
  }
  const key = randomBytes(32);
  const digest = (value) => createHash("sha256").update(value).digest();
  const check = digest(password);
  const sign = (time) => createHmac("sha256", key).update(time).digest();
  const expiry = (request) => {
    const match = /(?:^|;\s*)cucuri_staging_access=(\d{13})\.([a-f0-9]{64})(?:;|$)/.exec(request.headers.cookie || "");
    if (!match || Number(match[1]) <= Date.now() ||
        !timingSafeEqual(sign(match[1]), Buffer.from(match[2], "hex"))) return 0;
    return Number(match[1]);
  };
  const form = express.urlencoded({ extended: false, limit: "1kb", parameterLimit: 2 });
  return {
    expiry,
    middleware(req, res, next) {
      if (req.method === "GET" && req.path === "/healthz") return next();
      res.set("Cache-Control", "no-store");
      if (req.path === "/__staging_access" && req.method === "POST") {
        if (!req.headers.origin || !originAllowed(req) || !admit(req)) return res.sendStatus(403);
        return form(req, res, (error) => {
          if (error || typeof req.body?.access !== "string" || !timingSafeEqual(check, digest(req.body.access))) {
            return sendLoginPage(res, 403);
          }
          const time = String(Date.now() + lifetime);
          res.cookie(cookie, time + "." + sign(time).toString("hex"),
            { httpOnly: true, secure: true, sameSite: "strict", maxAge: lifetime, path: "/" });
          return res.redirect(303, "/");
        });
      }
      if (expiry(req)) return next();
      if (req.method === "GET" && req.accepts(["html", "json"]) === "html") return sendLoginPage(res, 401);
      return res.status(401).json({ error: "Staging-Zugang erforderlich." });
    },
  };
}

module.exports = { createStagingGate };
