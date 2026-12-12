import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../api";
import AuthForm from "../components/AuthForm";

const CHIP = {
  blue: "bg-blue-100 text-blue-800",
  red: "bg-red-100 text-red-800",
  white: "bg-white text-slate-700 border border-slate-300",
};
const LABEL = { blue: "Blue", red: "Red", white: "White" };
const fmt = (d, tz, o) => new Intl.DateTimeFormat([], { timeZone: tz, ...o }).format(new Date(d));

function CommentBox({ max, placeholder, onSend, onCancel }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function submit(e) {
    e.preventDefault();
    if (!text.trim()) return;
    setBusy(true); setErr("");
    try { await onSend(text); setText(""); onCancel?.(); }
    catch (x) { setErr(x.message); }
    finally { setBusy(false); }
  }

  return (
    <form onSubmit={submit} className="space-y-1">
      <textarea rows={2} maxLength={max} value={text} placeholder={placeholder}
        onChange={(e) => setText(e.target.value)}
        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
      <div className="flex items-center justify-between text-xs text-slate-400">
        <span>{text.length}/{max}</span>
        <span className="flex items-center gap-3">
          {onCancel && <button type="button" onClick={onCancel}>Cancel</button>}
          <button disabled={busy || !text.trim()}
            className="rounded bg-green-600 px-3 py-1 text-white disabled:opacity-50">Post</button>
        </span>
      </div>
      {err && <p className="text-xs text-red-600">{err}</p>}
    </form>
  );
}

function Item({ c, ctx, isReply }) {
  const [replying, setReplying] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const replies = c.replies || [];
  const visible = showAll ? replies : replies.slice(0, 2); // only the first 2 until expanded
  const hidden = replies.length - visible.length;

  return (
    <li className={isReply ? "mt-2" : "border-b border-slate-100 py-3 last:border-0"}>
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm">
          <b>{c.author}</b>{" "}
          <span className="text-xs text-slate-400">
            {fmt(c.createdAt, ctx.tz, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
          </span>
        </p>
        {ctx.isAdmin && <button onClick={() => ctx.remove(c)} className="text-xs text-red-600">Remove</button>}
      </div>
      <p className="whitespace-pre-line break-words text-sm">{c.text}</p>
      <div className="mt-1 flex gap-4 text-xs text-slate-500">
        <button disabled={!ctx.canAct} onClick={() => ctx.like(c)}
          className={c.liked ? "font-semibold text-green-700" : ""}>👍 {c.likes}</button>
        {ctx.canAct && <button onClick={() => setReplying(!replying)}>Reply</button>}
      </div>

      {replying && (
        <div className="mt-2">
          <CommentBox max={ctx.max} placeholder={`Reply to ${c.author}…`}
            onSend={(t) => ctx.post(t, c.id)} onCancel={() => setReplying(false)} />
        </div>
      )}

      {visible.length > 0 && (
        <ul className="ml-3 mt-2 border-l-2 border-slate-100 pl-3">
          {visible.map((r) => <Item key={r.id} c={r} ctx={ctx} isReply />)}
        </ul>
      )}
      {hidden > 0 && (
        <button onClick={() => setShowAll(true)} className="ml-3 mt-1 text-xs text-green-700">
          … see more comments ({hidden})
        </button>
      )}
    </li>
  );
}

export default function Feedback() {
  const { slug, gameId } = useParams();
  const [me, setMe] = useState(undefined);
  const [data, setData] = useState(null);
  const [err, setErr] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => { api("/auth/me").then(setMe).catch(() => setMe(null)); }, []);

  const load = () => api(`/g/${gameId}/feedback`).then((d) => { setData(d); setErr(""); }).catch((e) => setErr(e.message));
  useEffect(() => {
    if (!me) return;
    load();
    const t = setInterval(load, 20000);
    return () => clearInterval(t);
  }, [me, gameId]);

  if (me === undefined) return <p className="p-6">Loading…</p>;
  if (me === null) return (
    <main className="mx-auto max-w-lg space-y-3 p-4">
      <p className="text-center">Sign in to see comments and vote for the MVP.</p>
      <AuthForm slug={slug} defaultMode="login" onDone={setMe} />
    </main>
  );
  if (!data) return err ? (
    <main className="mx-auto max-w-lg space-y-3 p-6">
      <p>{err}</p>
      <Link to={`/c/${slug}/results`} className="text-green-700 underline">← Results</Link>
    </main>
  ) : <p className="p-6">Loading…</p>;

  const g = data.game, w = data.window, tz = data.timezone;
  const canAct = w.state === "open" && data.me.isParticipant;
  const mvp = data.candidates.find((c) => c.isMvp);

  const act = async (fn) => { setNotice(""); try { await fn(); await load(); } catch (e) { setNotice(e.message); } };
  const post = async (text, parentId) => {
    await api(`/g/${gameId}/comments`, { method: "POST", body: { text, parentId } });
    await load();
  };
  const like = (c) => act(() => api(`/comments/${c.id}/like`, { method: "POST" }));
  const remove = (c) => {
    if (confirm("Remove this comment and its replies?")) act(() => api(`/comments/${c.id}`, { method: "DELETE" }));
  };
  const vote = (p) => act(() => api(`/g/${gameId}/vote`, { method: "PUT", body: { signupId: p.signupId } }));
  const ctx = { canAct, isAdmin: data.me.isAdmin, max: data.commentMax, tz, post, like, remove };

  const banner =
    w.state === "before" ? `Comments and voting open when the game ends (${fmt(w.opensAt, tz, { weekday: "short", hour: "numeric", minute: "2-digit" })}).`
    : w.state === "open" ? `Open until ${fmt(w.closesAt, tz, { weekday: "short", hour: "numeric", minute: "2-digit" })}.`
    : "Comments and voting are closed. You can still read everything.";

  return (
    <main className="mx-auto max-w-lg space-y-4 p-4">
      <header className="rounded-xl bg-green-700 p-4 text-white">
        <h1 className="text-xl font-bold">⚽ {g.title}</h1>
        <p className="text-sm">{fmt(g.startsAt, tz, { dateStyle: "full", timeStyle: "short" })}</p>
        {g.locationName && <p className="text-sm">📍 {g.locationName}</p>}
        {data.teams.some((t) => t.score !== null) && (
          <p className="mt-2 font-semibold">
            {data.teams.map((t) => `${LABEL[t.key]} ${t.score ?? "?"}`).join(" – ")}
            {data.outcome?.type === "win" && ` · 🏆 ${LABEL[data.outcome.team]} won`}
            {data.outcome?.type === "draw" && " · 🤝 Draw"}
          </p>
        )}
        {mvp && <p className="mt-1 text-sm">⭐ MVP: <b>{mvp.name}</b></p>}
      </header>

      <p className={`rounded-lg p-3 text-center text-sm ${canAct ? "bg-green-50 text-green-900" : "bg-slate-200 text-slate-700"}`}>
        {banner}
        {!data.me.isParticipant && data.me.isAdmin && " You're viewing as an admin."}
      </p>
      {notice && <p className="rounded bg-red-100 p-2 text-sm text-red-700">{notice}</p>}

      <section className="rounded-xl bg-white p-4 shadow">
        <h2 className="font-semibold">⭐ Vote for the MVP</h2>
        <p className="text-xs text-slate-500">One vote each. You can change it until voting closes.</p>
        <ul className="mt-2">
          {data.candidates.map((p) => (
            <li key={p.signupId} className="flex items-center justify-between gap-2 border-b border-slate-100 py-2 last:border-0">
              <span className="min-w-0 text-sm">
                {p.name}{p.isMvp && " ⭐"}
                {p.team && <span className={`ml-2 rounded-full px-2 text-xs ${CHIP[p.team]}`}>{LABEL[p.team]}</span>}
                {p.goals > 0 && <span className="ml-2 text-xs text-slate-500">⚽ {p.goals}</span>}
              </span>
              <span className="flex shrink-0 items-center gap-2 text-sm">
                <span className="text-xs text-slate-500">{p.votes} vote{p.votes === 1 ? "" : "s"}</span>
                {data.myVote === p.signupId
                  ? <span className="text-green-700">✓ Your vote</span>
                  : <button disabled={!canAct || p.isMe} onClick={() => vote(p)}
                      className="rounded border px-2 py-0.5 disabled:opacity-30">Vote</button>}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="rounded-xl bg-white p-4 shadow">
        <h2 className="mb-2 font-semibold">💬 Comments</h2>
        {canAct && <CommentBox max={data.commentMax} placeholder="Share your thoughts about the game…" onSend={(t) => post(t, null)} />}
        {data.comments.length === 0
          ? <p className="py-4 text-sm text-slate-500">No comments yet.</p>
          : <ul className="mt-2">{data.comments.map((c) => <Item key={c.id} c={c} ctx={ctx} />)}</ul>}
      </section>

      <p className="pb-6 text-center text-sm">
        <Link to={`/c/${slug}/results`} className="text-green-700 underline">← Results</Link>
      </p>
    </main>
  );
}