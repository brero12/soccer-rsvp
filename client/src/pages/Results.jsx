import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../api";

// Full class names so Tailwind can detect them
const TEAM = {
  blue: { label: "Blue", pill: "bg-blue-100 text-blue-800", head: "bg-blue-600 text-white", cell: "bg-blue-50" },
  red: { label: "Red", pill: "bg-red-100 text-red-800", head: "bg-red-600 text-white", cell: "bg-red-50" },
  white: { label: "White", pill: "bg-white text-slate-800 border border-slate-300", head: "bg-white text-slate-800 border-b-2 border-slate-300", cell: "bg-white" },
  none: { label: "No team", pill: "bg-slate-100 text-slate-700", head: "bg-slate-500 text-white", cell: "bg-slate-100" },
};

function ScoreLine({ g }) {
  if (!g.teams.some((t) => t.score !== null)) return null;
  return (
    <div className="space-y-1 text-center">
      <div className="flex items-center justify-center gap-2 text-xl font-extrabold">
        {g.teams.map((t, i) => (
          <span key={t.key} className="flex items-center gap-2">
            {i > 0 && <span className="text-slate-300">–</span>}
            <span className={`rounded-lg px-3 py-1 ${TEAM[t.key].pill}`}>
              {TEAM[t.key].label} {t.score ?? "?"}
            </span>
          </span>
        ))}
      </div>
      {g.outcome?.type === "win" && <p className="font-semibold">🏆 {TEAM[g.outcome.team].label} won</p>}
      {g.outcome?.type === "draw" && <p className="font-semibold">🤝 Draw</p>}
    </div>
  );
}

function TeamsTable({ g }) {
  const columns = [...g.teams];
  if (g.unassigned.length) columns.push({ key: "none", players: g.unassigned });
  const rows = Math.max(...columns.map((c) => c.players.length));
  if (!rows) return null;
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-green-700">Teams</summary>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c.key} className={`px-2 py-1.5 text-left ${TEAM[c.key].head}`}>{TEAM[c.key].label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: rows }, (_, i) => (
              <tr key={i}>
                {columns.map((c) => {
                  const p = c.players[i];
                  return (
                    <td key={c.key} className={`h-8 border border-white px-2 py-1 ${TEAM[c.key].cell}`}>
                      {p && <>{p.name}{p.isMvp && " ⭐"}{p.goals > 0 && <span className="text-slate-500"> ⚽{p.goals}</span>}</>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function summary(g) {
  const scored = g.teams.filter((t) => t.score !== null);
  if (!scored.length) return g.mvp ? `⭐ ${g.mvp.name}` : "";
  const line = g.teams.map((t) => `${TEAM[t.key].label} ${t.score ?? "?"}`).join(" – ");
  const verdict = g.outcome?.type === "win" ? ` · 🏆 ${TEAM[g.outcome.team].label}`
    : g.outcome?.type === "draw" ? " · 🤝 Draw" : "";
  return line + verdict;
}

export default function Results() {
  const { slug } = useParams();
  const [community, setCommunity] = useState(null);
  const [games, setGames] = useState([]);
  const [next, setNext] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    api(`/c/${slug}/results`)
      .then((d) => { setCommunity(d.community); setGames(d.games); setNext(d.next); setLoaded(true); })
      .catch((e) => setErr(e.message));
  }, [slug]);

  async function loadMore() {
    setLoadingMore(true);
    try {
      const d = await api(`/c/${slug}/results?before=${encodeURIComponent(next)}`);
      setGames((prev) => [...prev, ...d.games]);
      setNext(d.next);
    } catch (e) { setErr(e.message); } finally { setLoadingMore(false); }
  }

  if (err && !loaded) return <p className="p-6">{err}</p>;
  if (!loaded) return <p className="p-6">Loading…</p>;

  const fmt = (d, o) => new Intl.DateTimeFormat([], { timeZone: community.timezone, ...o }).format(new Date(d));

  return (
    <main className="mx-auto max-w-lg space-y-3 p-4">
      <header className="rounded-xl bg-green-700 p-4 text-white">
        <h1 className="text-xl font-bold">🏆 {community.name}</h1>
        <p className="text-sm opacity-90">Results, scorers and MVPs</p>
      </header>

      {games.length === 0 && (
        <p className="rounded-xl bg-white p-6 text-center text-slate-500 shadow">No results yet.</p>
      )}

      {games.map((g, i) => (
        <details key={g.id} open={i === 0} className="group rounded-xl bg-white shadow">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-4">
            <div className="min-w-0">
              <p className="truncate font-semibold">{g.title}</p>
              <p className="text-sm text-slate-500">
                {fmt(g.startsAt, { weekday: "short", month: "short", day: "numeric", year: "numeric" })}
              </p>
              <p className="truncate text-sm group-open:hidden">{summary(g)}</p>
            </div>
            <span className="text-slate-400 transition group-open:rotate-180">▾</span>
          </summary>

          <div className="space-y-3 border-t px-4 pb-4 pt-3">
            {g.locationName && <p className="text-sm text-slate-500">📍 {g.locationName}</p>}

            <ScoreLine g={g} />

            {g.mvp && (
              <p className="rounded-lg bg-amber-50 p-2 text-center text-sm">
                ⭐ <b>MVP:</b> {g.mvp.name}
                {g.mvp.team && <span className={`ml-2 rounded-full px-2 text-xs ${TEAM[g.mvp.team].pill}`}>{TEAM[g.mvp.team].label}</span>}
              </p>
            )}

            {g.scorers.length > 0 && (
              <div className="text-sm">
                <p className="mb-1 font-medium">⚽ Scorers</p>
                <ul className="space-y-0.5">
                  {g.scorers.map((s) => (
                    <li key={s.name} className="flex items-center justify-between">
                      <span>
                        {s.name}
                        {s.team && <span className={`ml-2 rounded-full px-2 text-xs ${TEAM[s.team].pill}`}>{TEAM[s.team].label}</span>}
                      </span>
                      <b>{s.goals}</b>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <TeamsTable g={g} />
            <Link to={`/c/${slug}/g/${g.id}/feedback`} className="block text-center text-sm font-medium text-green-700">
              💬 Comments &amp; MVP vote
            </Link>
          </div>
        </details>
      ))}

      {err && <p className="text-center text-sm text-red-600">{err}</p>}
      {next && (
        <button onClick={loadMore} disabled={loadingMore}
          className="w-full rounded-lg bg-white py-2 text-sm shadow disabled:opacity-50">
          {loadingMore ? "Loading…" : "Load more games"}
        </button>
      )}
    </main>
  );
}