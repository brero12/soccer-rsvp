import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api";
import AuthForm, { POSITIONS } from "../components/AuthForm";

const input = "w-full rounded-lg border border-slate-300 px-3 py-2";

export default function Profile() {
  const nav = useNavigate();
  const [me, setMe] = useState(undefined);
  const [f, setF] = useState({ nickName: "", position: "" });
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const fill = (p) => { setMe(p); setF({ nickName: p.nickName || "", position: p.position || "" }); };
  useEffect(() => { api("/auth/me").then(fill).catch(() => setMe(null)); }, []);

  if (me === undefined) return <p className="p-6">Loading…</p>;
  if (me === null) return <main className="mx-auto max-w-lg p-4"><AuthForm slug="" defaultMode="login" onDone={fill} /></main>;

  async function save(e) {
    e.preventDefault(); setErr(""); setMsg("");
    try { fill(await api("/auth/me", { method: "PATCH", body: f })); setMsg("Saved."); }
    catch (x) { setErr(x.message); }
  }
  async function signOut() { await api("/auth/logout", { method: "POST" }); setMe(null); }

  return (
    <main className="mx-auto max-w-lg space-y-4 p-4">
      <button onClick={() => nav(-1)} className="text-sm text-slate-600">← Back</button>
      <form onSubmit={save} className="space-y-3 rounded-xl bg-white p-4 shadow">
        <h1 className="text-lg font-bold">My profile</h1>
        <p className="text-sm text-slate-500">
          <b>{me.name}</b> · {me.phone}<br />
          Your name and phone can only be changed by an organizer.
        </p>
        <label className="block text-sm">Nickname
          <input className={input} maxLength={30} value={f.nickName}
            onChange={(e) => setF({ ...f, nickName: e.target.value })}
            placeholder="Shown on lists and comments (optional)" />
        </label>
        <label className="block text-sm">Preferred position
          <select className={input} value={f.position} onChange={(e) => setF({ ...f, position: e.target.value })}>
            {POSITIONS.map((p) => <option key={p} value={p}>{p || "Not set"}</option>)}
          </select>
        </label>
        {err && <p className="text-sm text-red-600">{err}</p>}
        {msg && <p className="text-sm text-green-700">{msg}</p>}
        <button className="w-full rounded-lg bg-green-600 py-2 font-semibold text-white">Save</button>
      </form>
      <button onClick={signOut} className="text-sm text-slate-500">Sign out</button>
    </main>
  );
}