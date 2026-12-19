const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const { lstatSync, readFileSync, writeFileSync } = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const manifestName = "release-manifest.json";
const manifestPath = path.join(root, manifestName);
const paths = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root })
  .toString("utf8").split("\0").filter((name) => name && name !== manifestName);
const files = [];
for (const name of [...new Set(paths)].sort()) {
  const file = path.join(root, name);
  const info = lstatSync(file, { throwIfNoEntry: false });
  if (!info) continue;
  if (!info.isFile() || /^(?:node_modules|tmp|playwright-report|test-results)\/|(?:^|\/)\.env(?:$|\.(?!example$))|\.(?:pem|key|pfx|p12|bson|tap|log)$/i.test(name)) {
    throw new Error("Unzulässiger Pfad im Release-Manifest: " + name);
  }
  const bytes = readFileSync(file);
  let content = bytes;
  if (!bytes.includes(0)) {
    const string = bytes.toString("utf8");
    if (Buffer.from(string, "utf8").equals(bytes)) content = string.replaceAll("\r\n", "\n");
  }
  files.push({ path: name, sha256: createHash("sha256").update(content).digest("hex") });
}
const result = { version: require("../package.json").version, excludes: [manifestName], files };
if (process.argv[2] === "--write") writeFileSync(manifestPath, JSON.stringify(result, null, 2) + "\n");
else if (JSON.stringify(JSON.parse(readFileSync(manifestPath, "utf8"))) !== JSON.stringify(result)) {
  throw new Error("Kandidatenpfade oder Datei-Hashes weichen vom Release-Manifest ab.");
}
console.log("Release-Manifest: " + files.length + " Kandidatendateien.");
