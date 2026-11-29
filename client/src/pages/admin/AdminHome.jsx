import { useEffect, useState } from "react";
import { Link, useOutletContext } from "react-router-dom";
import { api } from "../../api";
import { Badge, GameActions, fmtWall } from "./shared";

// Full class names (not built dynamically) so Tailwind can detect them
const COLS = {
  blue: { label: "Blue", head: "bg-blue-600 text-white", cell: "bg-blue-100" },
  red: { label: "Red", head: "bg-red-600 text-white", cell: "bg-red-100" },
  white: { label: "White", head: "bg-white text-slate-800 border-b-2 border-slate-300", cell: "bg-white" },
  none: { label: "Unassigned", head: "bg-slate-500 text-white", cell: "bg-slate-100" },
};

function TeamTable({ columns, onRemove }) {
  const rows = Math.max(...columns.map((c) => c.players.length));
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr>
            <th className="w-8" />
            {columns.map((c) => (
              <th key={c.key} className={`px-2 py-2 text-left ${COLS[c.key].head}`}>
                {COLS[c.key].label} <span className="font-normal opacity-80">({c.players.length})</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: rows }, (_, i) => (
            <tr key={i}>
              <td className="pr-2 text-right text-slate-500">{i + 1}</td>
              {columns.map((c) => {
                const p = c.players[i];
                return (
                  <td key={c.key} className={`h-9 border border-white px-2 py-1.5 ${COLS[c.key].cell}`}>
                    {p && (
                      <div className="flex items-center justify-between gap-1">
                        <span>{p.name}{p.isMvp && " ⭐"}</span>
                        <button className="text-xs text-red-600" title="Remove" onClick={() => onRemove(p)}>✕</button>
                      </div>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function AdminHome() {
  const { community } = useOutletContext();
  const [main, setMain] = useState(undefined); // undefined = loading, null = none

  const load = async () => {
    const games = await api(`/admin/games?communityId=${community.id}`);
    const next = games
      .filter((g) => ["open", "closed"].includes(g.state))
      .sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt))[0];
    setMain(next ? { game: next, list: await api(`/g/${next._id}`) } : null);
  };
  useEffect(() => { load(); }, [community.id]);

  async function remove(s) {
    if (!confirm(`Remove ${s.name} from the list?`)) return;
    await api(`/signups/${s.id}`, { method: "DELETE" });
    load();
  }

  if (main === undefined) return <p>Loading…</p>;
  if (main === null) return (
    <div className="space-y-3 rounded-xl bg-white p-6 text-center shadow">
      <p className="text-slate-600">No upcoming game.</p>
      <Link to="/admin/games/new" className="inline-block rounded-lg bg-green-600 px-4 py-2 font-semibold text-white">
        Create a game
      </Link>
      <div><Link to="/admin/games" className="text-sm text-slate-600">See all games</Link></div>
    </div>
  );

  const { game: g, list } = main;

  // Teams in the same order as your spreadsheet: Blue, Red, White
  const teamKeys = g.teamCount === 3 ? ["blue", "red", "white"] : ["blue", "red"];
  const anyTeam = list.confirmed.some((p) => p.team);
  const unassigned = list.confirmed.filter((p) => !p.team);
  const columns = teamKeys.map((k) => ({ key: k, players: list.confirmed.filter((p) => p.team === k) }));
  if (unassigned.length) columns.push({ key: "none", players: unassigned }); // only when someone is left out

  return (
    <>
      <section className="rounded-xl bg-white p-4 shadow">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">⚽ {g.title}</h2><Badge state={g.state} />
        </div>
        <p className="text-sm">{fmtWall(g.startsAtLocal)} – {fmtWall(g.endsAtLocal).split(", ").pop()}</p>
        {g.locationName && <p className="text-sm">📍 {g.locationName}</p>}
        <p className="mt-1 text-sm font-semibold">
          {g.teamCount} teams of {g.playersPerTeam} · {list.confirmed.length}/{g.maxPlayers} confirmed ·
          {" "}{list.waitlist.length}/{g.maxWaitlist} waiting
        </p>
        <GameActions g={g} community={community} onChange={load} />
      </section>

      <section className="rounded-xl bg-white p-4 shadow">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="font-semibold">Players</h3>
          <Link to={`/admin/games/${g._id}/roster`} className="text-sm text-green-700">
            {anyTeam ? "Edit teams" : "Assign teams"}
          </Link>
        </div>

        {list.confirmed.length === 0 && <p className="text-slate-500">Nobody confirmed yet.</p>}

        {list.confirmed.length > 0 && (anyTeam
          ? <TeamTable columns={columns} onRemove={remove} />
          : (
            <ul>
              {list.confirmed.map((s, i) => (
                <li key={s.id} className="flex justify-between border-b border-slate-100 py-2">
                  <span>{i + 1}. {s.name}</span>
                  <button className="text-xs text-red-600" onClick={() => remove(s)}>Remove</button>
                </li>
              ))}
            </ul>
          ))}

        {list.waitlist.length > 0 && (<>
          <h3 className="mt-4 font-semibold">Waitlist</h3>
          <ul>
            {list.waitlist.map((s, i) => (
              <li key={s.id} className="flex justify-between border-b border-slate-100 py-2">
                <span>W{i + 1}. {s.name}</span>
                <button className="text-xs text-red-600" onClick={() => remove(s)}>Remove</button>
              </li>
            ))}
          </ul>
        </>)}
      </section>

      <div className="flex gap-3">
        <Link to="/admin/games/new" className="rounded-lg bg-green-600 px-4 py-2 text-sm font-semibold text-white">+ New game</Link>
        <Link to="/admin/games" className="rounded-lg bg-white px-4 py-2 text-sm shadow">All games</Link>
      </div>
    </>
  );
}