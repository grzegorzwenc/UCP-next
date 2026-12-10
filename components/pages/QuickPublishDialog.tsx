"use client";
import { useEffect, useRef, useState } from "react";
import { ModalShell, Err } from "@/components/models/ModalShell";
import { ucpApi } from "@/lib/api";
import { errorText } from "@/lib/api/errors";

type Person = { id: string; name: string; team?: string };

export function BoltIcon({ className = "size-3.5" }: { className?: string }) {
  return <svg viewBox="0 0 24 24" aria-hidden className={`${className} fill-none stroke-current`} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round"><path d="M13 2 4 14h7l-1 8 9-12h-7z" /></svg>;
}

/**
 * Quick publish: a publisher puts a small fix live now, without the review. Only "What changed"
 * and whom to tell — nothing else to read or decide. The Audit log marks it "workflow skipped".
 */
export function QuickPublishDialog({ marketId, path, title, defaultNotify = [], onClose, onDone }: { marketId: string; path: string; title: string; defaultNotify?: string[]; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState(""); const [tell, setTell] = useState(true);
  const [people, setPeople] = useState<Person[]>([]); const [picked, setPicked] = useState<string[]>(defaultNotify);
  const [adding, setAdding] = useState(false); const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const addRef = useRef<HTMLInputElement>(null);
  useEffect(() => { let on = true; ucpApi.reviewers(marketId, path).then((r) => on && setPeople(r.map((x) => ({ id: x.id, name: x.name, team: x.team }))), () => {}); return () => { on = false; }; }, [marketId, path]);
  useEffect(() => { if (adding) addRef.current?.focus(); }, [adding]);
  const name = (id: string) => people.find((p) => p.id === id)?.name ?? id;
  const options = people.filter((p) => !picked.includes(p.id) && (!q.trim() || `${p.name} ${p.team ?? ""}`.toLowerCase().includes(q.trim().toLowerCase()))).slice(0, 6);
  const run = async () => { if (!note.trim()) return; setBusy(true); setErr(null);
    try { await ucpApi.quickPublish(marketId, path, { note: note.trim(), notify: tell ? picked : [] }); onDone(); } catch (e) { setErr(errorText(e)); } finally { setBusy(false); } };

  return <ModalShell title="Quick publish" subtitle={<><b className="text-ink-2">{title}</b> goes live now and skips the review. It is marked in the Audit log.</>} width={520} onClose={onClose}
    footer={<><button className="btn btn-sm btn-secondary" onClick={onClose}>Cancel</button><button className="btn btn-sm btn-primary" disabled={busy || !note.trim()} onClick={() => void run()}><BoltIcon />{busy ? "Publishing…" : "Publish now"}</button></>}>
    <label className="block mb-4"><span className="flex items-center text-xs text-ink-2 font-medium mb-1">What changed<span className="text-brand">&nbsp;*</span></span>
      <input className="bdl-field" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Typo in the representative APR: 29.9% → 29.5%" autoFocus onKeyDown={(e) => { if (e.key === "Enter") void run(); }} /></label>
    <label className="flex items-center gap-2 text-sm font-medium text-ink mb-2 cursor-pointer"><input type="checkbox" className="accent-[var(--brand)]" checked={tell} onChange={(e) => setTell(e.target.checked)} />Let people know when it is live</label>
    {tell && <div className="ms-6 flex flex-wrap items-center gap-1.5">
      {picked.map((id) => <span key={id} className="inline-flex items-center gap-1.5 text-xs px-2 py-1 border border-line-2 bg-surface">{name(id)}<button type="button" className="text-ink-3 hover:text-ink" aria-label={`Don't tell ${name(id)}`} onClick={() => setPicked(picked.filter((x) => x !== id))}>✕</button></span>)}
      {adding ? <span className="basis-full"><input ref={addRef} className="bdl-field !h-7 !py-0 text-xs w-48" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or team" onBlur={() => setTimeout(() => { setAdding(false); setQ(""); }, 150)} onKeyDown={(e) => { if (e.key === "Escape") { setAdding(false); setQ(""); } if (e.key === "Enter" && options[0]) { setPicked([...picked, options[0].id]); setQ(""); } }} />
        {options.length > 0 && <span role="listbox" className="block mt-1 w-64 border border-line-2 bg-surface py-1">{options.map((o) => <button key={o.id} type="button" role="option" aria-selected={false} className="w-full text-left px-3 py-1.5 text-sm hover:bg-surface-2" onMouseDown={(e) => e.preventDefault()} onClick={() => { setPicked([...picked, o.id]); setQ(""); }}>{o.name}{o.team && <span className="text-xs text-ink-3"> · {o.team}</span>}</button>)}</span>}</span>
        : <button type="button" className="text-xs px-2 py-1 border border-dashed border-line-2 text-ink-2 hover:text-ink" onClick={() => setAdding(true)}>+ Add</button>}
    </div>}
    <Err err={err} />
  </ModalShell>;
}
