import { useEffect, useState } from "react";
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

  const load = () => api(`/admin/games/${id}/roster`).then(setData).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, [id]);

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
                <p className="truncate">{i + 1}. {p.name}{p.isCompanion && <em className="text-slate-400"> (+1)</em>}</p>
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