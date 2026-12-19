const { execFileSync } = require("node:child_process");
const { lstatSync, readFileSync } = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root })
  .toString("utf8").split("\0").filter(Boolean);
const rules = [
  ["privater Schlüssel", /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/],
  ["GitHub-Zugang", /\b(?:gh[pousr]_[A-Za-z0-9]{24,}|github_pat_[A-Za-z0-9_]{24,})\b/],
  ["Render-Zugang", /\brnd_[A-Za-z0-9]{20,}\b/],
  ["AWS-Zugang", /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/],
  ["Secret-Zuweisung", /\b(?:RENDER_API_KEY|GITHUB_TOKEN|CUCURI_TURN_SECRET|AWS_SECRET_ACCESS_KEY)\s*[:=]\s*["']?[A-Za-z0-9+/=_-]{20,}/],
];
let inspected = 0;
const findings = [];
for (const file of new Set(files)) {
  const absolute = path.join(root, file);
  const info = lstatSync(absolute, { throwIfNoEntry: false });
  if (!info) continue;
  if (!info.isFile() || /(?:^|\/)\.env(?:$|\.(?!example$))|\.(?:pem|key|pfx|p12|bson|tap)$/i.test(file)) {
    findings.push([file, "sensibler oder nicht regulärer Pfad"]);
    continue;
  }
  const bytes = readFileSync(absolute);
  if (bytes.includes(0)) continue;
  inspected++;
  const source = bytes.toString("utf8");
  for (const [label, pattern] of rules) if (pattern.test(source)) findings.push([file, label]);
  for (const [match] of source.matchAll(/mongodb(?:\+srv)?:\/\/[^\s"'<>]+/g)) {
    let restrictedFixture = false;
    try {
      const { hostname } = new URL(match);
      restrictedFixture = file.startsWith("test/") &&
        (hostname.endsWith(".invalid") || ["localhost", "127.0.0.1", "[::1]"].includes(hostname));
      restrictedFixture ||= file === "test/release-xp-migration.test.js" && hostname === "fixture.mongodb.net";
    } catch { /* malformed literals still need review when credentials are present */ }
    if (/^mongodb(?:\+srv)?:\/\/[^/@]+:[^/@]+@/.test(match) && !restrictedFixture) {
      findings.push([file, "MongoDB-Zugangsformat"]);
    }
  }
}

for (const [file, label] of findings) console.error(JSON.stringify({ file, rule: label }));
console.log("Release-Secret-Prüfung: " + inspected + " Textdateien, " + findings.length + " Prüftreffer.");
process.exitCode = findings.length ? 1 : 0;
