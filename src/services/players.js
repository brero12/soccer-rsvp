const { Signup } = require("../models");

const POSITIONS = ["Goalkeeper", "Defender", "Midfielder", "Winger", "Striker", "Any"];

// Keep the names shown on game lists in sync when a player's name or nickname changes
async function syncDisplayName(player) {
  await Signup.updateMany(
    { playerId: player._id, status: { $ne: "cancelled" } },
    { $set: { displayName: player.nickName || player.name } }
  );
}

module.exports = { POSITIONS, syncDisplayName };