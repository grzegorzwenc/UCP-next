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
 * Quick publish: a publisher puts a small fix live now, without the review. Only a note
 * and whom to notify — nothing else to read or decide. The Audit log marks it "workflow skipped".
 */
export function QuickPublishDialog({ marketId, path, title, defaultNotify = [], onClose, onDone }: { marketId: string; path: string; title: string; defaultNotify?: string[]; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState("");
  const [people, setPeople] = useState<Person[]>([]); const [picked, setPicked] = useState<string[]>(defaultNotify);
  const [q, setQ] = useState(""); const [open, setOpen] = useState(false); const [hot, setHot] = useState(0);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const findRef = useRef<HTMLInputElement>(null);
  useEffect(() => { let on = true; ucpApi.reviewers(marketId, path).then((r) => on && setPeople(r.map((x) => ({ id: x.id, name: x.name, team: x.team }))), () => {}); return () => { on = false; }; }, [marketId, path]);
  const name = (id: string) => people.find((p) => p.id === id)?.name ?? id;
  /* Teams and people in one list: picking a team adds everyone in it who is not picked yet. */
  const needle = q.trim().toLowerCase();
  const teams = [...new Set(people.map((p) => p.team).filter(Boolean) as string[])].map((t) => ({ t, ids: people.filter((p) => p.team === t && !picked.includes(p.id)).map((p) => p.id) })).filter((x) => x.ids.length > 1 && (!needle || x.t.toLowerCase().includes(needle))).slice(0, 3);
  const persons = people.filter((p) => !picked.includes(p.id) && (!needle || `${p.name} ${p.team ?? ""}`.toLowerCase().includes(needle))).slice(0, 8);
  const options: { key: string; label: string; sub?: string; ids: string[] }[] = [...teams.map((x) => ({ key: `t:${x.t}`, label: x.t, sub: `Team · ${x.ids.length} ${x.ids.length === 1 ? "person" : "people"}`, ids: x.ids })), ...persons.map((p) => ({ key: p.id, label: p.name, sub: p.team, ids: [p.id] }))];
  const add = (ids: string[]) => { setPicked((x) => [...x, ...ids.filter((i) => !x.includes(i))]); setQ(""); setHot(0); findRef.current?.focus(); };
  const run = async () => { if (!note.trim()) return; setBusy(true); setErr(null);
    try { await ucpApi.quickPublish(marketId, path, { note: note.trim(), notify: picked }); onDone(); } catch (e) { setErr(errorText(e)); } finally { setBusy(false); } };

  return <ModalShell title="Quick publish" subtitle={<><b className="text-ink-2">{title}</b> goes live now and skips the review. It is marked in the Audit log.</>} width={600} onClose={onClose}
    footer={<><button className="btn btn-sm btn-secondary" onClick={onClose}>Cancel</button><button className="btn btn-sm btn-primary" disabled={busy || !note.trim()} onClick={() => void run()}><BoltIcon />{busy ? "Publishing…" : "Publish now"}</button></>}>
    <label className="block mb-4"><span className="flex items-center text-xs text-ink-2 font-medium mb-1">Note<span className="text-brand">&nbsp;*</span></span>
      <input className="bdl-field" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Fixed a typo in the representative APR" autoFocus onKeyDown={(e) => { if (e.key === "Enter") void run(); }} /></label>
    <div>
      <label htmlFor="qp-notify" className="flex items-center text-xs text-ink-2 font-medium mb-1">Notify<span className="ms-1 font-normal text-ink-3">(optional)</span></label>
      <div className="bdl-field flex !h-auto min-h-10 flex-wrap items-center gap-1.5 !py-1.5" onClick={() => findRef.current?.focus()}>
        {picked.map((id) => <span key={id} className="inline-flex items-center gap-1.5 border border-line-2 bg-surface-2 px-2 py-0.5 text-xs">{name(id)}<button type="button" className="text-ink-3 hover:text-ink" aria-label={`Don't notify ${name(id)}`} onClick={() => setPicked(picked.filter((x) => x !== id))}>✕</button></span>)}
        <input id="qp-notify" ref={findRef} className="min-w-32 flex-1 bg-transparent text-sm outline-none" value={q} placeholder={picked.length ? "Add more…" : "Find a person or team"}
          role="combobox" aria-expanded={open && options.length > 0} aria-controls="qp-notify-list" autoComplete="off"
          onChange={(e) => { setQ(e.target.value); setOpen(true); setHot(0); }} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => { if (e.key === "ArrowDown") { e.preventDefault(); setHot((h) => Math.min(options.length - 1, h + 1)); } else if (e.key === "ArrowUp") { e.preventDefault(); setHot((h) => Math.max(0, h - 1)); } else if (e.key === "Enter" && open && options[hot]) { e.preventDefault(); add(options[hot].ids); } else if (e.key === "Backspace" && !q && picked.length) setPicked(picked.slice(0, -1)); else if (e.key === "Escape" && open) { e.stopPropagation(); setOpen(false); } }} />
      </div>
      {open && options.length > 0 && <div id="qp-notify-list" role="listbox" className="mt-1 max-h-64 overflow-auto border border-line-2 bg-surface py-1">
        {options.map((o, i) => <button key={o.key} type="button" role="option" aria-selected={i === hot} className={`flex w-full items-baseline gap-2 px-3 py-1.5 text-left text-sm ${i === hot ? "bg-surface-2" : ""}`} onMouseEnter={() => setHot(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => add(o.ids)}>{o.label}{o.sub && <span className="text-xs text-ink-3">{o.sub}</span>}</button>)}
      </div>}
      <p className="mt-1 text-xs text-ink-3">{picked.length ? `${picked.length === 1 ? "They get" : `These ${picked.length} people get`} a message when it is live.` : "Leave empty to publish without telling anyone."}</p>
    </div>
    <Err err={err} />
  </ModalShell>;
}
