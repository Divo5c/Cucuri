const { randomBytes } = require("node:crypto");

async function eraseAccount({ db, user, users, messages, calendar, notifications }) {
  const accountId = String(user._id);
  const authored = { $or: [
    { authorId: user._id },
    { authorId: null, username: user.username },
    { kind: "levelUp", subject: user.username },
  ] };
  const ballot = "votes." + accountId;
  return db.getClient().withSession((session) => session.withTransaction(async () => {
    const options = { session };
    const result = await users.deleteOne({ _id: user._id, username: user.username }, options);
    if (!result.deletedCount) return null;

    const removed = await messages.find(authored, { projection: { _id: 1 }, session }).toArray();
    const removedIds = removed.map(({ _id }) => _id);
    await messages.deleteMany(authored, options);
    await messages.updateMany({ $or: [{ mentions: user._id }, { "reactions.user": user._id }] },
      { $pull: { mentions: user._id, reactions: { user: user._id } } }, options);
    if (removedIds.length) {
      await messages.updateMany({ replyTo: { $in: removedIds } }, { $unset: { replyTo: "" } }, options);
    }
    await users.updateMany({ blockedUsers: user._id }, { $pull: { blockedUsers: user._id } }, options);
    await calendar.removeAccount(accountId, options);
    await notifications.removeAccount(accountId, options);

    for (const name of ["jugendwort_events", "jugendwort_future"]) {
      const polls = db.collection(name);
      const matches = polls.find({ [ballot]: { $exists: true } }, { ...options, projection: { _id: 1 } });
      for await (const { _id } of matches) {
        const unlinkedBallot = "votes.erased_" + randomBytes(16).toString("hex");
        await polls.updateOne({ _id }, [
          { $set: { [unlinkedBallot]: { $cond: [
            { $or: [{ $ne: [{ $type: "$finalizedAt" }, "missing"] }, { $lte: ["$closesAt", "$$NOW"] }] },
            "$" + ballot, "$$REMOVE",
          ] } } },
          { $unset: ballot },
        ], options);
      }
    }

    const reports = db.collection("community_reports");
    const reported = { $or: [
      { username: user.username },
      { messageId: { $in: removedIds.flatMap((id) => [id, String(id)]) } },
      { messageId: { $regex: "^game:.*:" + accountId + "$" } },
    ] };
    await reports.updateMany(reported, [
      { $set: { messageId: { $concat: ["erased:", { $toString: "$_id" }] } } },
      { $unset: ["username", "reason", "excerpt"] },
    ], options);
    await reports.updateMany({ reporter: accountId }, [
      { $set: { reporter: { $concat: ["erased:", { $toString: "$_id" }] } } },
      { $unset: ["reason", "excerpt"] },
    ], options);
    const audit = db.collection("admin_audit");
    await audit.updateMany({ target: { $in: [accountId, user.username] } },
      { $unset: { target: "", reason: "" } }, options);
    await audit.updateMany({ actor: accountId }, { $unset: { actor: "", reason: "" } }, options);
    await db.collection("class_calendar_imports").updateMany({ actor: accountId }, { $unset: { actor: "" } }, options);
    return removedIds;
  }));
}

module.exports = { eraseAccount };
