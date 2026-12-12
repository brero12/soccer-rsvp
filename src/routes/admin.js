const router = require("express").Router();
const mongoose = require("mongoose");
const { DateTime } = require("luxon");
const { Game, Signup, Membership, Community, Player } = require("../models");
const { HttpError, wrap } = require("../utils/http");
const { requirePlayer, assertAdmin } = require("../middleware/auth");
const { promoteWaitlist } = require("../services/games");
const { gameState } = require("../utils/gameState");
const { syncDisplayName } = require("../services/players");

router.use(requirePlayer);

// "2026-11-22T09:45" typed by the admin = wall-clock time in the COMMUNITY's zone
const parseLocal = (str, tz) => {
  const dt = DateTime.fromISO(String(str), { zone: tz });
  if (!dt.isValid) throw new HttpError(400, "Invalid date or time");
  return dt.toUTC().toJSDate();
};
const toLocal = (d, tz) => DateTime.fromJSDate(d, { zone: tz }).toFormat("yyyy-LL-dd'T'HH:mm");

function buildGameData(body, tz) {
  const out = {};
  for (const k of ["title", "description", "locationName", "locationUrl"]) if (k in body) out[k] = body[k];
  if ("maxWaitlist" in body) out.maxWaitlist = Math.max(0, parseInt(body.maxWaitlist, 10) || 0);
  if ("startsAt" in body) out.startsAt = parseLocal(body.startsAt, tz);
  if ("endsAt" in body) out.endsAt = parseLocal(body.endsAt, tz);
  if ("teamCount" in body) {
    out.teamCount = Number(body.teamCount);
    if (![2, 3].includes(out.teamCount)) throw new HttpError(400, "Teams must be 2 or 3");
  }
  if ("playersPerTeam" in body) {
    out.playersPerTeam = Number(body.playersPerTeam);
    if (!Number.isInteger(out.playersPerTeam) || out.playersPerTeam < 1 || out.playersPerTeam > 30)
      throw new HttpError(400, "Players per team must be between 1 and 30");
  }
  return out;
}

function toAdminGame(g, tz, counts = {}) {
  return {
    ...g.toObject(),
    state: gameState(g),
    startsAtLocal: toLocal(g.startsAt, tz),
    endsAtLocal: toLocal(g.endsAt, tz),
    confirmed: counts.confirmed || 0,
    waiting: counts.waitlist || 0,
  };
}

router.get("/communities", wrap(async (req, res) => {
  if (req.lvl !== "strong") throw new HttpError(403, "Admin only");
  const ms = await Membership.find({ playerId: req.player._id, role: "admin" }).populate("communityId");
  res.json(ms.map((m) => ({
    id: m.communityId.id, name: m.communityId.name, slug: m.communityId.slug,
    joinCode: m.communityId.joinCode, timezone: m.communityId.timezone,
  })));
}));

router.post("/games", wrap(async (req, res) => {
  const { communityId } = req.body;
  await assertAdmin(req, communityId);
  const community = await Community.findById(communityId);
  const data = buildGameData(req.body, community.timezone);
  if (!data.startsAt || !data.endsAt) throw new HttpError(400, "Start and end time are required");
  if (data.endsAt <= data.startsAt) throw new HttpError(400, "End time must be after start time");
  data.maxPlayers = (data.teamCount ?? 2) * (data.playersPerTeam ?? 9);
  const game = await Game.create({
    ...data, communityId, createdBy: req.player._id,
    status: req.body.publish ? "open" : "draft",
  });
  res.status(201).json(toAdminGame(game, community.timezone));
}));

router.get("/games", wrap(async (req, res) => {
  const { communityId } = req.query;
  await assertAdmin(req, communityId);
  const community = await Community.findById(communityId);
  const [games, counts] = await Promise.all([
    Game.find({ communityId }).sort({ startsAt: -1 }),
    Signup.aggregate([
      { $match: { communityId: new mongoose.Types.ObjectId(communityId), status: { $in: ["confirmed", "waitlist"] } } },
      { $group: { _id: { g: "$gameId", s: "$status" }, n: { $sum: 1 } } },
    ]),
  ]);
  const by = {};
  for (const c of counts) (by[c._id.g] ||= {})[c._id.s] = c.n;
  res.json(games.map((g) => toAdminGame(g, community.timezone, by[g._id] || {})));
}));

router.get("/games/:id", wrap(async (req, res) => {
  const game = await Game.findById(req.params.id).catch(() => null);
  if (!game) throw new HttpError(404, "Not found");
  await assertAdmin(req, game.communityId);
  const community = await Community.findById(game.communityId);
  res.json(toAdminGame(game, community.timezone));
}));

router.patch("/games/:id", wrap(async (req, res) => {
  const game = await Game.findById(req.params.id).catch(() => null);
  if (!game) throw new HttpError(404, "Not found");
  await assertAdmin(req, game.communityId);
  const community = await Community.findById(game.communityId);

  Object.assign(game, buildGameData(req.body, community.timezone));
  if ("teamCount" in req.body || "playersPerTeam" in req.body)
    game.maxPlayers = game.teamCount * game.playersPerTeam;
  if (game.endsAt <= game.startsAt) throw new HttpError(400, "End time must be after start time");
  if (["draft", "open", "closed"].includes(req.body.status)) game.status = req.body.status;

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const confirmed = await Signup.countDocuments({ gameId: game._id, status: "confirmed" }).session(session);
      if (confirmed > game.maxPlayers)
        throw new HttpError(409, `${confirmed} players are already confirmed but this setup has ${game.maxPlayers} slots. Remove ${confirmed - game.maxPlayers} player(s) first.`);
      if (game.teamCount === 2)
        await Signup.updateMany({ gameId: game._id, team: "white" }, { $set: { team: null } }, { session });
      await game.save({ session });
      await promoteWaitlist(game._id, session); // slots increased: waitlist moves up (FIFO)
    });
  } finally { session.endSession(); }
  res.json(toAdminGame(game, community.timezone));
}));

router.post("/games/:id/disable", wrap(async (req, res) => {
  const game = await Game.findById(req.params.id).catch(() => null);
  if (!game) throw new HttpError(404, "Not found");
  await assertAdmin(req, game.communityId);
  game.status = "disabled"; await game.save();
  res.json({ ok: true });
}));

// Admin adds players by name (they count toward the slots)
router.post("/games/:id/players", wrap(async (req, res) => {
  const game = await Game.findById(req.params.id).catch(() => null);
  if (!game) throw new HttpError(404, "Not found");
  await assertAdmin(req, game.communityId);
  const names = (req.body.names || []).map((n) => String(n).trim()).filter(Boolean);

  const session = await mongoose.startSession();
  let created;
  try {
    await session.withTransaction(async () => {
      const g = await Game.findByIdAndUpdate(game._id, { $inc: { signupSeq: names.length } }, { new: true, session });
      let confirmed = await Signup.countDocuments({ gameId: g._id, status: "confirmed" }).session(session);
      let waiting = await Signup.countDocuments({ gameId: g._id, status: "waitlist" }).session(session);
      const docs = names.map((name, i) => {
        let status;
        if (confirmed < g.maxPlayers) { status = "confirmed"; confirmed++; }
        else if (waiting < g.maxWaitlist) { status = "waitlist"; waiting++; }
        else throw new HttpError(409, "List is full");
        return {
          gameId: g._id, communityId: g.communityId, ownerPlayerId: req.player._id,
          displayName: name, status, addedByAdmin: true, seq: g.signupSeq - names.length + i + 1,
        };
      });
      created = await Signup.insertMany(docs, { session });
    });
  } finally { session.endSession(); }
  res.status(201).json(created);
}));

const TEAM_NAMES = ["red", "blue", "white"];
const cleanIds = (ids) => (Array.isArray(ids) ? ids : []).filter((i) => mongoose.isValidObjectId(i)).slice(0, 100);

async function loadAdminGame(req) {
  const game = await Game.findById(req.params.id).catch(() => null);
  if (!game) throw new HttpError(404, "Not found");
  await assertAdmin(req, game.communityId);
  return game;
}

// 1. Clone: same settings, one week later (or the next future week), saved as a draft
router.post("/games/:id/clone", wrap(async (req, res) => {
  const src = await loadAdminGame(req);
  const tz = (await Community.findById(src.communityId)).timezone;
  let start = DateTime.fromJSDate(src.startsAt, { zone: tz });
  let end = DateTime.fromJSDate(src.endsAt, { zone: tz });
  const now = DateTime.now();
  do { start = start.plus({ weeks: 1 }); end = end.plus({ weeks: 1 }); } while (start < now); // keeps wall-clock time across DST

  const copy = await Game.create({
    communityId: src.communityId, title: src.title, description: src.description,
    locationName: src.locationName, locationUrl: src.locationUrl,
    maxPlayers: src.maxPlayers, maxWaitlist: src.maxWaitlist,
    teamCount: src.teamCount, playersPerTeam: src.playersPerTeam,
    startsAt: start.toUTC().toJSDate(), endsAt: end.toUTC().toJSDate(),
    status: "draft", createdBy: req.player._id,
  });
  res.status(201).json(toAdminGame(copy, tz));
}));

// Everyone on the list, with attendance, team, goals and MVP (admins also see phones)
router.get("/games/:id/roster", wrap(async (req, res) => {
  const game = await loadAdminGame(req);
  const tz = (await Community.findById(game.communityId)).timezone;
  const signups = await Signup.find({ gameId: game._id, status: { $in: ["confirmed", "waitlist"] } })
    .sort({ seq: 1 }).populate("playerId", "phone name nickName");
  res.json({
    game: toAdminGame(game, tz),
        players: signups.map((s) => ({
      id: s.id, name: s.displayName, fullName: s.playerId?.name, phone: s.playerId?.phone,
      status: s.status, isCompanion: s.isCompanion, attendance: s.attendance, team: s.team,
      goals: s.goals, isMvp: s.isMvp,
    })),
  });
}));

// 2. Bulk attendance: ids[] + attended | no_show | unknown
router.post("/games/:id/attendance", wrap(async (req, res) => {
  const game = await loadAdminGame(req);
  const { attendance } = req.body;
  if (!["attended", "no_show", "unknown"].includes(attendance)) throw new HttpError(400, "Invalid attendance");
  const r = await Signup.updateMany(
    { _id: { $in: cleanIds(req.body.ids) }, gameId: game._id, status: "confirmed" },
    { $set: { attendance } });
  res.json({ updated: r.modifiedCount });
}));

// 4. Bulk team assignment: ids[] + red | blue | white | null
router.post("/games/:id/team", wrap(async (req, res) => {
  const game = await loadAdminGame(req);
  const team = req.body.team ?? null;
  if (team !== null && !TEAM_NAMES.slice(0, game.teamCount).includes(team))
    throw new HttpError(400, `This game has ${game.teamCount} teams`);
  const r = await Signup.updateMany(
    { _id: { $in: cleanIds(req.body.ids) }, gameId: game._id, status: "confirmed" },
    { $set: { team } });
  res.json({ updated: r.modifiedCount });
}));

// Final score per team. Send null or "" to clear a team's score.
router.post("/games/:id/result", wrap(async (req, res) => {
  const game = await loadAdminGame(req);
  const valid = ["blue", "red", "white"].slice(0, game.teamCount);
  const result = {};
  for (const k of ["red", "blue", "white"]) {
    const v = req.body[k];
    if (v === null || v === undefined || v === "") { result[k] = null; continue; }
    const n = Number(v);
    if (!valid.includes(k)) throw new HttpError(400, `This game has ${game.teamCount} teams`);
    if (!Number.isInteger(n) || n < 0 || n > 99) throw new HttpError(400, "Scores must be whole numbers from 0 to 99");
    result[k] = n;
  }
  await Game.updateOne({ _id: game._id }, { $set: { result } });
  res.json({ ok: true });
}));

// 3. Goals and MVP for one player (one MVP per game)
router.patch("/signups/:id/stats", wrap(async (req, res) => {
  const s = await Signup.findById(req.params.id).catch(() => null);
  if (!s || s.status !== "confirmed") throw new HttpError(404, "Player not found on the confirmed list");
  await assertAdmin(req, s.communityId);

  const set = {};
  if ("goals" in req.body) {
    const goals = Number(req.body.goals);
    if (!Number.isInteger(goals) || goals < 0 || goals > 99) throw new HttpError(400, "Goals must be 0 to 99");
    set.goals = goals;
  }
  if ("isMvp" in req.body) {
    if (req.body.isMvp)
      await Signup.updateMany({ gameId: s.gameId, isMvp: true, _id: { $ne: s._id } }, { $set: { isMvp: false } });
    set.isMvp = !!req.body.isMvp;
  }
  await Signup.updateOne({ _id: s._id }, { $set: set });
  res.json({ ok: true });
}));

// Rename a player from the roster. Players with an account get their Name changed;
// name-only friends just get the label changed.
router.patch("/signups/:id/name", wrap(async (req, res) => {
  const s = await Signup.findById(req.params.id).catch(() => null);
  if (!s) throw new HttpError(404, "Player not found");
  await assertAdmin(req, s.communityId);

  const name = String(req.body.name || "").trim();
  if (!name || name.length > 60) throw new HttpError(400, "Name is required (max 60 characters)");

  if (s.playerId) {
    const p = await Player.findByIdAndUpdate(s.playerId, { $set: { name } }, { new: true });
    await syncDisplayName(p);
  } else {
    await Signup.updateOne({ _id: s._id }, { $set: { displayName: name } });
  }
  res.json({ ok: true });
}));

module.exports = router;