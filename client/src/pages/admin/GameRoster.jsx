import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../../api";
import { Badge, fmtWall } from "./shared";

const TEAM = {
  red: "bg-red-100 text-red-800",
  blue: "bg-blue-100 text-blue-800",
  white: "bg-white text-slate-700 border border-slate-300",
};
const ATT = {
  unknown: ["Pending", "bg-slate-100 text-slate-600"],
  attended: ["Attended", "bg-green-100 text-green-800"],
  no_show: ["No-show", "bg-red-100 text-red-700"],
};

export default function GameRoster() {
  const { id } = useParams();
  const [data, setData] = useState(null);
  const [sel, setSel] = useState(new Set());
  const [err, setErr] = useState("");
  const [score, setScore] = useState({ red: "", blue: "", white: "" });
  const [msg, setMsg] = useState("");
  const [editing, setEditing] = useState(null);
  const [draft, setDraft] = useState("");
  const scoreInit = useRef(false);

  const load = () => api(`/admin/games/${id}/roster`).then(setData).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, [id]);

  useEffect(() => {
    if (!data || scoreInit.current) return;
    scoreInit.current = true; // only fill the inputs once, so later reloads don't erase what you type
    const r = data.game.result || {};
    setScore({ red: r.red ?? "", blue: r.blue ?? "", white: r.white ?? "" });
  }, [data]);

  if (!data) return <p>{err || "Loading…"}</p>;

  const { game: g, players } = data;
  const confirmed = players.filter((p) => p.status === "confirmed");
  const waitlist = players.filter((p) => p.status === "waitlist");
  const teams = ["red", "blue", "white"].slice(0, g.teamCount);
  const count = (fn) => confirmed.filter(fn).length;
  const totalGoals = confirmed.reduce((n, p) => n + p.goals, 0);
  const mvp = confirmed.find((p) => p.isMvp);

  const allSelected = confirmed.length > 0 && confirmed.every((p) => sel.has(p.id));
  const toggle = (pid) => { const n = new Set(sel); n.has(pid) ? n.delete(pid) : n.add(pid); setSel(n); };
  const toggleAll = () => setSel(allSelected ? new Set() : new Set(confirmed.map((p) => p.id)));

  async function bulk(path, body) {
    if (!sel.size) return;
    setErr("");
    try {
      await api(`/admin/games/${id}/${path}`, { method: "POST", body: { ids: [...sel], ...body } });
      setSel(new Set()); await load();
    } catch (e) { setErr(e.message); }
  }

  // Optimistic update so the +/- buttons feel instant
  async function stats(p, patch) {
    setData((d) => ({ ...d, players: d.players.map((x) =>
      x.id === p.id ? { ...x, ...patch } : patch.isMvp ? { ...x, isMvp: false } : x) }));
    try { await api(`/admin/signups/${p.id}/stats`, { method: "PATCH", body: patch }); }
    catch (e) { setErr(e.message); load(); }
  }

  async function rename(p) {
    setErr("");
    try {
      await api(`/admin/signups/${p.id}/name`, { method: "PATCH", body: { name: draft } });
      setEditing(null); await load();
    } catch (e) { setErr(e.message); }
  }

  function fillFromGoals() {
  const sums = {};
  teams.forEach((t) => {
    sums[t] = confirmed.filter((p) => p.team === t).reduce((n, p) => n + p.goals, 0);
  });
  setScore((s) => ({ ...s, ...sums }));
}

async function saveScore(clear = false) {
  setErr(""); setMsg("");
  try {
    const body = clear ? {} : Object.fromEntries(teams.map((t) => [t, score[t] === "" ? null : Number(score[t])]));
    await api(`/admin/games/${id}/result`, { method: "POST", body });
    if (clear) setScore({ red: "", blue: "", white: "" });
    setMsg(clear ? "Score cleared." : "Score saved.");
  } catch (e) { setErr(e.message); }
}

  const b = "rounded-lg border px-3 py-1 text-sm disabled:opacity-40";

  return (
    <>
      <section className="rounded-xl bg-white p-4 shadow">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">{g.title}</h2><Badge state={g.state} />
        </div>
        <p className="text-sm text-slate-600">{fmtWall(g.startsAtLocal)}</p>
        <p className="mt-2 text-sm">
          ✅ {count((p) => p.attendance === "attended")} attended ·
          {" "}❌ {count((p) => p.attendance === "no_show")} no-show ·
          {" "}⚽ {totalGoals} goals · ⭐ {mvp ? mvp.name : "no MVP yet"}
        </p>
        <div className="mt-2 flex flex-wrap gap-2 text-xs">
          {teams.map((t) => (
            <span key={t} className={`rounded-full px-2 py-0.5 ${TEAM[t]}`}>
              {t} {count((p) => p.team === t)}/{g.playersPerTeam}
            </span>
          ))}
          <span className="rounded-full bg-slate-100 px-2 py-0.5">
            no team {count((p) => !p.team)}
          </span>
        </div>
        <Link to="/admin/games" className="mt-3 inline-block text-sm text-slate-600">← All games</Link>
      </section>

      {err && <p className="rounded bg-red-100 p-2 text-sm text-red-700">{err}</p>}

      <section className="space-y-3 rounded-xl bg-white p-4 shadow">
        <h3 className="font-semibold">Final score</h3>
        <div className="flex flex-wrap gap-3">
          {teams.map((t) => (
            <label key={t} className="text-sm capitalize">
              {t}
              <input type="number" min="0" max="99" value={score[t]}
                onChange={(e) => setScore({ ...score, [t]: e.target.value })}
                className="mt-1 block w-20 rounded-lg border border-slate-300 px-2 py-1" />
            </label>
          ))}
        </div>
        <div className="flex flex-wrap gap-3 text-sm">
          <button className="rounded-lg bg-green-600 px-3 py-1.5 text-white" onClick={() => saveScore()}>Save score</button>
          <button className="rounded-lg border px-3 py-1.5" onClick={fillFromGoals}>Use players' goals</button>
          <button className="text-slate-500" onClick={() => saveScore(true)}>Clear</button>
        </div>
        {msg && <p className="text-sm text-green-700">{msg}</p>}
        <p className="text-xs text-slate-500">Public results page: <b>/c/{/* slug */}results</b> appears once a finished game has data.</p>
      </section>

      <section className="rounded-xl bg-white p-4 shadow">
        <div className="sticky top-0 z-10 -mx-4 -mt-4 space-y-2 rounded-t-xl border-b bg-white p-4">
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" className="h-5 w-5" checked={allSelected} onChange={toggleAll} />
            Select all ({sel.size} selected)
          </label>
          <div className="flex flex-wrap gap-2">
            <button disabled={!sel.size} className={b} onClick={() => bulk("attendance", { attendance: "attended" })}>✅ Attended</button>
            <button disabled={!sel.size} className={b} onClick={() => bulk("attendance", { attendance: "no_show" })}>❌ No-show</button>
            <button disabled={!sel.size} className={b} onClick={() => bulk("attendance", { attendance: "unknown" })}>Reset</button>
          </div>
          <div className="flex flex-wrap gap-2">
            {teams.map((t) => (
              <button key={t} disabled={!sel.size} className={`${b} capitalize ${TEAM[t]}`}
                onClick={() => bulk("team", { team: t })}>→ {t}</button>
            ))}
            <button disabled={!sel.size} className={b} onClick={() => bulk("team", { team: null })}>No team</button>
          </div>
        </div>

        {confirmed.length === 0 && <p className="py-4 text-slate-500">Nobody confirmed yet.</p>}
        <ul>
          {confirmed.map((p, i) => (
            <li key={p.id} className="flex flex-wrap items-center gap-2 border-b border-slate-100 py-2">
              <input type="checkbox" className="h-5 w-5" checked={sel.has(p.id)} onChange={() => toggle(p.id)} />
              <div className="min-w-0 flex-1">
                {editing === p.id ? (
                  <div className="flex gap-1">
                    <input autoFocus className="w-full rounded border px-2 py-0.5 text-sm" value={draft} maxLength={60}
                      onChange={(e) => setDraft(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") rename(p); if (e.key === "Escape") setEditing(null); }} />
                    <button className="text-sm text-green-700" onClick={() => rename(p)}>Save</button>
                    <button className="text-sm text-slate-500" onClick={() => setEditing(null)}>✕</button>
                  </div>
                ) : (
                  <p className="truncate">
                    {i + 1}. {p.name}{p.isCompanion && <em className="text-slate-400"> (+1)</em>}
                    {p.fullName && p.fullName !== p.name && <span className="text-xs text-slate-400"> ({p.fullName})</span>}
                    <button title="Edit name" className="ml-1 text-xs text-slate-400"
                      onClick={() => { setEditing(p.id); setDraft(p.fullName ?? p.name); }}>✏️</button>
                  </p>
                )}
                {p.phone && <p className="text-xs text-slate-400">{p.phone}</p>}
              </div>
              {p.team && <span className={`rounded-full px-2 py-0.5 text-xs ${TEAM[p.team]}`}>{p.team}</span>}
              <span className={`rounded-full px-2 py-0.5 text-xs ${ATT[p.attendance][1]}`}>{ATT[p.attendance][0]}</span>
              <div className="flex items-center gap-1">
                <button className="h-7 w-7 rounded border disabled:opacity-30" disabled={p.goals === 0}
                  onClick={() => stats(p, { goals: p.goals - 1 })}>−</button>
                <span className="w-6 text-center text-sm">{p.goals}</span>
                <button className="h-7 w-7 rounded border" onClick={() => stats(p, { goals: p.goals + 1 })}>+</button>
              </div>
              <button title="MVP" className="text-xl" onClick={() => stats(p, { isMvp: !p.isMvp })}>
                {p.isMvp ? "⭐" : "☆"}
              </button>
            </li>
          ))}
        </ul>
      </section>

      {waitlist.length > 0 && (
        <section className="rounded-xl bg-white p-4 shadow">
          <h3 className="font-semibold">Waitlist</h3>
          <ul className="text-sm text-slate-600">
            {waitlist.map((p, i) => <li key={p.id} className="py-1">W{i + 1}. {p.name}</li>)}
          </ul>
        </section>
      )}
    </>
  );
}