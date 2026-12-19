const { createHash, createHmac, randomBytes } = require("node:crypto");
const { blockFilter } = require("./community-controls");

const TOKEN_FORMAT = /^[a-f0-9]{64}$/;
const HOUR_MS = 60 * 60 * 1000;

function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

function processSessionHash() {
  const key = randomBytes(32);
  return (token) => createHmac("sha256", key).update(token).digest("hex");
}

function createSession(remembered, now = Date.now(), digest = hashToken) {
  const token = randomBytes(32).toString("hex");
  return {
    token,
    hash: digest(token),
    expiresAt: new Date(now + (remembered === true ? 24 * 7 : 12) * HOUR_MS),
  };
}

function validSessionFilter(hash, now = Date.now()) {
  return { authTokenHash: hash, authExpiresAt: { $gt: new Date(now) }, ...blockFilter() };
}

const revokeSession = { $unset: { authTokenHash: "", authExpiresAt: "", authToken: "" } };

module.exports = { TOKEN_FORMAT, hashToken, processSessionHash, createSession, validSessionFilter, revokeSession };
