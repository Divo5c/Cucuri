const fs = require("node:fs");
const path = require("node:path");
const out = path.resolve(__dirname, "../public/game-assets");
const rate = 16000;
const voices = {
  chess: [[0, 262, .105], [.012, 393, .08]],
  tile: [[0, 184, .11], [.038, 230, .11]],
  ship: [[0, 165, .16], [.032, 247, .08]],
  round: [[0, 392, .15], [.085, 523, .18]],
  correct: [[0, 440, .15], [.06, 554, .14], [.12, 659, .19]],
  finish: [[0, 330, .20], [.075, 440, .20], [.17, 523, .24]],
};
for (const [name, notes] of Object.entries(voices)) {
  const size = Math.ceil(rate * Math.max(...notes.map(([start,, duration]) => start + duration)));
  const wav = Buffer.alloc(44 + size * 2);
  wav.write("RIFF", 0); wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write("data", 36); wav.writeUInt32LE(size * 2, 40);
  for (let frame = 0; frame < size; frame++) {
    let value = 0;
    for (const [start, frequency, duration] of notes) {
      const elapsed = frame / rate - start;
      if (elapsed < 0 || elapsed > duration) continue;
      const envelope = Math.min(1, elapsed / .009) * Math.pow(1 - elapsed / duration, 2);
      value += envelope * (Math.sin(2 * Math.PI * frequency * elapsed) + .17 * Math.sin(4 * Math.PI * frequency * elapsed));
    }
    wav.writeInt16LE(Math.round(value * 5900), 44 + frame * 2);
  }
  fs.writeFileSync(path.join(out, name + ".wav"), wav);
}
