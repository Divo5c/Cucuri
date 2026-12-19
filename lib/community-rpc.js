const { createRateLimit } = require("./public-access");

function memberAction(socket, { controls, sameMember, feature, limit }, event, run) {
  socket.on(event, async (payload, ack) => {
    if (typeof ack !== "function") return;
    const member = socket.data.member;
    if (!member || controls.get().features[feature] === false || !limit(member.userId)) {
      return ack({ error: "Diese Aktion ist gerade nicht verfügbar." });
    }
    try {
      const result = await run(payload && typeof payload === "object" && !Array.isArray(payload) ? payload : {}, member);
      if (sameMember(socket, member) && member.expiresAt.getTime() > Date.now() && controls.get().features[feature] !== false) {
        ack(result || { error: "Aktion nicht verfügbar." });
      }
    } catch {
      if (sameMember(socket, member)) ack({ error: "Die Aktion konnte nicht abgeschlossen werden." });
    }
  });
}
module.exports = { memberAction, perMinute: (limit) => createRateLimit(limit, 60_000) };
