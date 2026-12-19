const path = require("node:path");

module.exports = {
  directory: path.join(__dirname, "..", "public", "audio", "soundboard"),
  // Each future entry provides id, name, category and a local audio filename.
  clips: [],
};
