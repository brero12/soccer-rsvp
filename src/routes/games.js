const router = require("express").Router();
const { Game, Signup, Community } = require("../models");
const { HttpError, wrap, normalizePhone } = require("../utils/http");
const { requirePlayer, isAdmin } = require("../middleware/auth");
const { joinGame, cancelSignup } = require("../services/games");
const { buildWhatsAppText } = require("../services/whatsapp");
const { gameState } = require("../utils/gameState");

async function loadList(gameId) {
  const game = await Game.findById(gameId).catch(() => null);
  if (!game || ["draft", "disabled"].includes(game.status)) throw new HttpError(404, "Game not found");
  const community = await Community.findById(game.communityId);
  const signups = await Signup.find({ gameId: game._id, status: { $ne: "cancelled" } }).sort({ seq: 1 }).lean();
  return {
    game, community, state: gameState(game),
    confirmed: signups.filter((s) => s.status === "confirmed"),
    waitlist: signups.filter((s) => s.status === "waitlist"),
  };
}

// Public: never expose phones here, only display names
router.get("/g/:gameId", wrap(async (req, res) => {
  const { game, community, state, confirmed, waitlist } = await loadList(req.params.gameId);
  const strip = (s) => ({ id: s._id, name: s.displayName, ownerId: s.ownerPlayerId,
    playerId: s.playerId, isCompanion: s.isCompanion, team: s.team, goals: s.goals, isMvp: s.isMvp });
  res.json({ game, state, timezone: community.timezone,
             confirmed: confirmed.map(strip), waitlist: waitlist.map(strip) });
}));

router.get("/g/:gameId/text", wrap(async (req, res) => {
  const { game, community, confirmed, waitlist } = await loadList(req.params.gameId);
  const base = process.env.PUBLIC_URL || `${req.protocol}://${req.get("host")}`;
  const url = `${base}/c/${community.slug}/g/${game.id}`;
  res.type("text/plain").send(buildWhatsAppText({ game, community, confirmed, waitlist, url }));
}));

router.post("/g/:gameId/join", requirePlayer, wrap(async (req, res) => {
  const companions = (req.body.companions || [])
    .map((c) => ({ name: String(c.name || "").trim(), phone: c.phone ? normalizePhone(c.phone) : null }))
    .filter((c) => c.name);
  const created = await joinGame({ gameId: req.params.gameId, actor: req.player, companions });
  res.status(201).json(created);
}));

router.delete("/signups/:id", requirePlayer, wrap(async (req, res) => {
  const s = await Signup.findById(req.params.id);
  if (!s) throw new HttpError(404, "Not found");
  await cancelSignup({
    signupId: s._id, actor: req.player,
    isAdmin: await isAdmin(req, s.communityId),
    withCompanions: req.query.group === "true",
  });
  res.sendStatus(204);
}));

// Public results: finished games with teams, score, scorers and MVP (no phone numbers)
router.get("/c/:slug/results", wrap(async (req, res) => {
  const community = await Community.findOne({ slug: req.params.slug });
  if (!community) throw new HttpError(404, "Community not found");

  const limit = Math.min(parseInt(req.query.limit, 10) || 10, 30);
  const before = req.query.before ? new Date(req.query.before) : null;
  if (before && isNaN(before)) throw new HttpError(400, "Invalid cursor");

  const filter = {
    communityId: community._id,
    status: { $in: ["open", "closed"] },
    endsAt: { $lt: new Date() },
  };
  if (before) filter.startsAt = { $lt: before };

  const found = await Game.find(filter).sort({ startsAt: -1 }).limit(limit + 1);
  const hasMore = found.length > limit;
  const games = found.slice(0, limit);
  const next = hasMore ? games[games.length - 1].startsAt : null; // cursor for "Load more"

  const signups = await Signup.find({
    gameId: { $in: games.map((g) => g._id) },
    status: "confirmed",
    attendance: { $ne: "no_show" },
  }).sort({ seq: 1 }).lean();

  const out = [];
  for (const g of games) {
    const ss = signups.filter((s) => String(s.gameId) === String(g._id));
    const r = g.toObject().result || {};
    const keys = ["blue", "red", "white"].slice(0, g.teamCount);
    const person = (s) => ({ name: s.displayName, goals: s.goals, isMvp: s.isMvp });

    const teams = keys.map((k) => ({
      key: k,
      score: r[k] ?? null,
      players: ss.filter((s) => s.team === k).map(person),
    }));
    const unassigned = ss.filter((s) => !s.team).map(person);

    let outcome = null;
    if (teams.every((t) => t.score !== null)) {
      const top = Math.max(...teams.map((t) => t.score));
      const leaders = teams.filter((t) => t.score === top);
      outcome = leaders.length === 1 ? { type: "win", team: leaders[0].key } : { type: "draw" };
    }

    const scorers = ss.filter((s) => s.goals > 0)
      .sort((a, b) => b.goals - a.goals)
      .map((s) => ({ name: s.displayName, goals: s.goals, team: s.team }));
    const mv = ss.find((s) => s.isMvp);
    const mvp = mv ? { name: mv.displayName, team: mv.team } : null;

    // Skip finished games where nothing was recorded yet
    const hasData = outcome || scorers.length || mvp || teams.some((t) => t.players.length);
    if (!hasData) continue;

    out.push({
      id: g.id, title: g.title, startsAt: g.startsAt, locationName: g.locationName,
      teams, unassigned, outcome, scorers, mvp,
    });
  }
    res.json({
      community: { name: community.name, slug: community.slug, timezone: community.timezone },
      games: out,
      next,
    });
}));

module.exports = router;