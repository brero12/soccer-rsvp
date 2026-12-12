const router = require("express").Router();
const mongoose = require("mongoose");
const { DateTime } = require("luxon");
const rateLimit = require("express-rate-limit");
const { Game, Signup, Community, Comment, Vote } = require("../models");
const { HttpError, wrap } = require("../utils/http");
const { requirePlayer, isAdmin } = require("../middleware/auth");

const writeLimiter = rateLimit({ windowMs: 60 * 1000, limit: 30 });
const commentMax = () => Math.max(parseInt(process.env.COMMENT_MAX_LENGTH, 10) || 500, 1);

// Opens when the game ends, closes at the end of that day (+ optional extra days)
function feedbackWindow(game, tz, now = new Date()) {
  const extra = Math.max(parseInt(process.env.FEEDBACK_EXTRA_DAYS, 10) || 0, 0);
  const opensAt = game.endsAt;
  const closesAt = DateTime.fromJSDate(game.endsAt, { zone: tz }).endOf("day").plus({ days: extra }).toJSDate();
  const state = now < opensAt ? "before" : now <= closesAt ? "open" : "closed";
  return { opensAt, closesAt, state };
}

async function loadAccess(req, gameId, { needParticipant = false, needOpen = false } = {}) {
  if (!mongoose.isValidObjectId(gameId)) throw new HttpError(404, "Game not found");
  const game = await Game.findById(gameId);
  if (!game || ["draft", "disabled"].includes(game.status)) throw new HttpError(404, "Game not found");
  const community = await Community.findById(game.communityId);
  const win = feedbackWindow(game, community.timezone);

  const mine = await Signup.findOne({
    gameId: game._id, playerId: req.player._id, status: "confirmed", attendance: { $ne: "no_show" },
  });
  const admin = await isAdmin(req, game.communityId);

  if (!mine && !admin) throw new HttpError(403, "Only players who were in this game can open this page");
  if (needParticipant && !mine) throw new HttpError(403, "Only players who were in this game can do this");
  if (needOpen && win.state !== "open")
    throw new HttpError(409, win.state === "before" ? "Comments and voting open when the game ends" : "Comments and voting are closed for this game");
  return { game, community, win, mine, admin };
}

async function findComment(id) {
  if (!mongoose.isValidObjectId(id)) throw new HttpError(404, "Comment not found");
  const c = await Comment.findById(id);
  if (!c) throw new HttpError(404, "Comment not found");
  return c;
}

// The vote leader becomes MVP (replacing the admin's pick). On a tie the current MVP
// stays if tied; otherwise the candidate who reached the count first wins.
async function applyVotes(gameId) {
  const tally = await Vote.aggregate([
    { $match: { gameId } },
    { $group: { _id: "$signupId", n: { $sum: 1 }, last: { $max: "$updatedAt" } } },
    { $sort: { n: -1, last: 1 } },
  ]);
  if (!tally.length) return;
  const top = tally.filter((t) => t.n === tally[0].n);
  const current = await Signup.findOne({ gameId, isMvp: true });
  if (current && top.some((t) => String(t._id) === String(current._id))) return;
  await Signup.updateMany({ gameId, isMvp: true }, { $set: { isMvp: false } });
  await Signup.updateOne({ _id: top[0]._id }, { $set: { isMvp: true } });
}

// The whole page in one request
router.get("/g/:gameId/feedback", requirePlayer, wrap(async (req, res) => {
  const { game, community, win, mine, admin } = await loadAccess(req, req.params.gameId);
  const me = String(req.player._id);

  const [signups, votes, raw] = await Promise.all([
    Signup.find({ gameId: game._id, status: "confirmed", attendance: { $ne: "no_show" } }).sort({ seq: 1 }).lean(),
    Vote.find({ gameId: game._id }).lean(),
    Comment.find({ gameId: game._id }).sort({ createdAt: 1 }).populate("authorId", "name nickName").lean(),
  ]);

  const counts = {};
  votes.forEach((v) => { counts[String(v.signupId)] = (counts[String(v.signupId)] || 0) + 1; });
  const myVote = votes.find((v) => String(v.voterId) === me);
  const candidates = signups.map((s) => ({
    signupId: s._id, name: s.displayName, team: s.team, goals: s.goals, isMvp: s.isMvp,
    votes: counts[String(s._id)] || 0, isMe: String(s.playerId) === me,
  }));

  // Game info: score and winner only when the admin saved a final score
  const keys = ["blue", "red", "white"].slice(0, game.teamCount);
  const r = game.toObject().result || {};
  const teams = keys.map((k) => ({ key: k, score: r[k] ?? null }));
  let outcome = null;
  if (teams.every((t) => t.score !== null)) {
    const top = Math.max(...teams.map((t) => t.score));
    const leaders = teams.filter((t) => t.score === top);
    outcome = leaders.length === 1 ? { type: "win", team: leaders[0].key } : { type: "draw" };
  }

  const shape = (c) => ({
    id: c._id, parentId: c.parentId || null, text: c.text,
    author: c.authorId ? (c.authorId.nickName || c.authorId.name) : "Player",
    createdAt: c.createdAt, likes: c.likes.length,
    liked: c.likes.some((id) => String(id) === me),
  });
  const comments = raw.filter((c) => !c.parentId).reverse().map((c) => ({
    ...shape(c),
    replies: raw.filter((x) => String(x.parentId) === String(c._id)).map(shape), // oldest first
  }));

  res.json({
    game: { id: game.id, title: game.title, startsAt: game.startsAt, endsAt: game.endsAt, locationName: game.locationName },
    community: { name: community.name, slug: community.slug }, timezone: community.timezone,
    window: { state: win.state, opensAt: win.opensAt, closesAt: win.closesAt },
    me: { isParticipant: !!mine, isAdmin: admin },
    commentMax: commentMax(),
    teams, outcome, candidates, myVote: myVote ? myVote.signupId : null, comments,
  });
}));

router.post("/g/:gameId/comments", requirePlayer, writeLimiter, wrap(async (req, res) => {
  const { game } = await loadAccess(req, req.params.gameId, { needParticipant: true, needOpen: true });
  const text = String(req.body.text || "").trim();
  const max = commentMax();
  if (!text) throw new HttpError(400, "Write something first");
  if (text.length > max) throw new HttpError(400, `Comments are limited to ${max} characters`);

  let parentId = null;
  if (req.body.parentId) {
    if (!mongoose.isValidObjectId(req.body.parentId)) throw new HttpError(400, "Invalid comment");
    const parent = await Comment.findOne({ _id: req.body.parentId, gameId: game._id });
    if (!parent) throw new HttpError(404, "Comment not found");
    parentId = parent.parentId || parent._id; // a reply to a reply stays in the same thread
  }
  const c = await Comment.create({
    gameId: game._id, communityId: game.communityId, authorId: req.player._id, parentId, text,
  });
  res.status(201).json({ id: c.id });
}));

router.post("/comments/:id/like", requirePlayer, writeLimiter, wrap(async (req, res) => {
  const c = await findComment(req.params.id);
  await loadAccess(req, c.gameId, { needParticipant: true, needOpen: true });
  const me = req.player._id;
  const has = c.likes.some((id) => String(id) === String(me));
  const updated = await Comment.findByIdAndUpdate(
    c._id, has ? { $pull: { likes: me } } : { $addToSet: { likes: me } }, { new: true });
  res.json({ liked: !has, likes: updated.likes.length });
}));

// Admin only: removes the comment and its replies
router.delete("/comments/:id", requirePlayer, wrap(async (req, res) => {
  const c = await findComment(req.params.id);
  if (!(await isAdmin(req, c.communityId))) throw new HttpError(403, "Admin only");
  await Comment.deleteMany({ $or: [{ _id: c._id }, { parentId: c._id }] });
  res.sendStatus(204);
}));

router.put("/g/:gameId/vote", requirePlayer, writeLimiter, wrap(async (req, res) => {
  const { game } = await loadAccess(req, req.params.gameId, { needParticipant: true, needOpen: true });
  if (!mongoose.isValidObjectId(req.body.signupId)) throw new HttpError(400, "Pick a player");
  const target = await Signup.findOne({
    _id: req.body.signupId, gameId: game._id, status: "confirmed", attendance: { $ne: "no_show" },
  });
  if (!target) throw new HttpError(404, "That player isn't in this game");
  if (String(target.playerId) === String(req.player._id)) throw new HttpError(400, "You can't vote for yourself");

  await Vote.findOneAndUpdate(
    { gameId: game._id, voterId: req.player._id },
    { $set: { signupId: target._id } },
    { upsert: true });
  await applyVotes(game._id);
  res.json({ ok: true });
}));

module.exports = router;