const { readdirSync } = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

function sourceFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const name = path.join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(name);
    return /\.(?:js|cjs)$/.test(name) ? [name] : [];
  });
}

const files = ["server.js", ...["lib", "public", "scripts", "test"].flatMap(sourceFiles)];
for (const filename of files) {
  const { status } = spawnSync(process.execPath, ["--check", filename], { stdio: "inherit" });
  if (status !== 0) process.exit(1);
}
console.log("JavaScript-Syntax geprüft: " + files.length + " Dateien.");
