"use client";
import { useEffect, useMemo, useState } from "react";
import { ModalShell, Err } from "@/components/models/ModalShell";
import { ucpApi } from "@/lib/api";
import { errorText } from "@/lib/api/errors";
import type { ChainStep, ReviewChain } from "@/lib/ucp/types";
import { stepDeciders } from "@/lib/ucp/types";

type Group = { team: string; members: { id: string; name: string }[] };
type Person = { id: string; name: string; team?: string };
const ini = (n: string) => n.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
const Av = ({ name }: { name: string }) => <span aria-hidden className="inline-grid size-6 flex-none place-items-center rounded-full bg-surface-3 text-[10px] font-semibold text-ink-2">{ini(name)}</span>;

/**
 * Send for review: who reviews the page, in order. Type a group or a person, or pick an often-used
 * group. A group shows everyone in it straight away and can be "Anyone in the group" (the first
 * one to open it decides) or "Choose people". Rows can be reordered. The page then waits for step 1;
 * each Approve hands it to the next. The button says where it goes first.
 */
export function ReviewChainDialog({ marketId, path, title, start, onClose, onSent }: { marketId: string; path: string; title: string; start?: ChainStep[]; onClose: () => void; onSent: (steps: ChainStep[], note: string) => Promise<void> }) {
  const [groups, setGroups] = useState<Group[]>([]); const [people, setPeople] = useState<Person[]>([]);
  const [steps, setSteps] = useState<ChainStep[]>(start ?? []); const [q, setQ] = useState("");
  const [noteOpen, setNoteOpen] = useState(false); const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const [drag, setDrag] = useState<number | null>(null);
  useEffect(() => { let on = true;
    ucpApi.reviewGroups(marketId, path).then((g) => on && setGroups(g.filter((x) => x.members.length).map((x) => ({ team: x.team, members: x.members.map((m) => ({ id: m.id, name: m.name })) }))), () => {});
    ucpApi.reviewers(marketId, path).then((r) => on && setPeople(r.map((x) => ({ id: x.id, name: x.name, team: x.team }))), () => {});
    return () => { on = false; }; }, [marketId, path]);
  const used = (s: { kind: string; name: string; id?: string }) => steps.some((x) => x.kind === s.kind && (s.kind === "group" ? x.name === s.name : x.id === s.id));
  const addGroup = (g: Group) => { if (!used({ kind: "group", name: g.team })) setSteps((s) => [...s, { kind: "group", name: g.team, members: g.members, mode: "anyone", people: [] }]); setQ(""); };
  const addPerson = (p: Person) => { if (!used({ kind: "person", name: p.name, id: p.id })) setSteps((s) => [...s, { kind: "person", name: p.name, id: p.id, members: [{ id: p.id, name: p.name }], mode: "anyone", people: [] }]); setQ(""); };
  const hits = useMemo(() => { const t = q.trim().toLowerCase(); if (!t) return { g: [], p: [] };
    return { g: groups.filter((g) => g.team.toLowerCase().includes(t) && !used({ kind: "group", name: g.team })).slice(0, 4), p: people.filter((p) => `${p.name} ${p.team ?? ""}`.toLowerCase().includes(t) && !used({ kind: "person", name: p.name, id: p.id })).slice(0, 5) }; }, [q, groups, people, steps]); // eslint-disable-line react-hooks/exhaustive-deps
  const often = groups.filter((g) => !used({ kind: "group", name: g.team })).slice(0, 3);
  const set = (i: number, patch: Partial<ChainStep>) => setSteps((s) => s.map((x, k) => (k === i ? { ...x, ...patch } : x)));
  const move = (from: number, to: number) => setSteps((s) => { if (to < 0 || to >= s.length) return s; const c = s.slice(); const [x] = c.splice(from, 1); c.splice(to, 0, x); return c; });
  const empty = steps.find((s) => s.kind === "group" && s.mode === "people" && !s.people.length);
  const send = async () => { if (!steps.length || empty) return; setBusy(true); setErr(null); try { await onSent(steps, note); } catch (e) { setErr(errorText(e)); setBusy(false); } };

  return <ModalShell title="Send for review" subtitle={<><b className="text-ink-2">{title}</b> goes to each reviewer in turn. Anyone can send it back to you with changes.</>} width={600} onClose={() => { if (!busy) onClose(); }}
    footer={<><button className="btn btn-sm btn-secondary" onClick={onClose} disabled={busy}>Cancel</button><button className="btn btn-sm btn-primary" disabled={busy || !steps.length || !!empty} onClick={() => void send()}>{busy ? "Sending…" : steps.length ? `Send to ${steps[0].name}` : "Send"}</button></>}>
    <label className="block"><span className="block text-xs text-ink-2 font-medium mb-1">Who reviews it</span>
      <input className="bdl-field" value={q} onChange={(e) => setQ(e.target.value)} placeholder="A group or a person" onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (hits.g[0]) addGroup(hits.g[0]); else if (hits.p[0]) addPerson(hits.p[0]); } }} /></label>
    {(hits.g.length > 0 || hits.p.length > 0) && <div role="listbox" className="mt-1 border border-line-2 bg-surface py-1">
      {hits.g.map((g) => <button key={g.team} type="button" role="option" aria-selected={false} className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-surface-2" onClick={() => addGroup(g)}><b className="font-medium">{g.team}</b><span className="text-xs text-ink-3">Group · {g.members.length} {g.members.length === 1 ? "person" : "people"}</span></button>)}
      {hits.p.map((p) => <button key={p.id} type="button" role="option" aria-selected={false} className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-surface-2" onClick={() => addPerson(p)}><Av name={p.name} />{p.name}{p.team && <span className="text-xs text-ink-3">{p.team}</span>}</button>)}
    </div>}
    {often.length > 0 && <div className="mt-2 flex flex-wrap items-center gap-1.5"><span className="text-xs text-ink-3">Often used:</span>{often.map((g) => <button key={g.team} type="button" className="bdl-chip" onClick={() => addGroup(g)}>+ {g.team}</button>)}</div>}

    <div className="mt-4 mb-1.5 text-xs text-ink-2 font-medium">Reviewers, in this order</div>
    {steps.length === 0 ? <p className="border border-dashed border-line-2 px-3 py-4 text-center text-sm text-ink-3">Nobody yet. Add a group or a person above.</p>
      : <ol className="grid gap-2">{steps.map((s, i) => { const who = stepDeciders(s); return (
        <li key={`${s.kind}:${s.id ?? s.name}`} draggable onDragStart={() => setDrag(i)} onDragOver={(e) => e.preventDefault()} onDrop={() => { if (drag !== null) move(drag, i); setDrag(null); }} onDragEnd={() => setDrag(null)}
          className={`border border-line-2 bg-surface ${drag === i ? "opacity-50" : ""}`}>
          <div className="flex items-center gap-2 px-3 py-2">
            <span aria-hidden className="cursor-grab text-ink-4" title="Drag to change the order">⠿</span>
            <span className="grid size-5 flex-none place-items-center rounded-full bg-ink text-[11px] font-semibold text-white">{i + 1}</span>
            <span className="min-w-0 flex-1"><b className="text-sm">{s.name}</b><span className="block text-xs text-ink-3">{s.kind === "person" ? "Person" : s.mode === "anyone" ? `Group · ${s.members.length} people · anyone can approve` : `Group · ${s.people.length} of ${s.members.length} chosen`}</span></span>
            <button type="button" className="btn-ghost" disabled={i === 0} onClick={() => move(i, i - 1)} aria-label={`Move ${s.name} up`}>↑</button>
            <button type="button" className="btn-ghost" disabled={i === steps.length - 1} onClick={() => move(i, i + 1)} aria-label={`Move ${s.name} down`}>↓</button>
            <button type="button" className="btn-ghost" onClick={() => setSteps((x) => x.filter((_, k) => k !== i))} aria-label={`Remove ${s.name}`}>✕</button>
          </div>
          {s.kind === "group" && <div className="border-t border-line px-3 py-2">
            <div role="radiogroup" aria-label={`Who in ${s.name}`} className="mb-2 inline-flex border border-line-2 text-xs">
              {(["anyone", "people"] as const).map((m) => <button key={m} type="button" role="radio" aria-checked={s.mode === m} className={`px-2.5 py-1 ${s.mode === m ? "bg-ink text-white" : "bg-surface text-ink-2 hover:text-ink"}`} onClick={() => set(i, { mode: m, people: m === "people" && !s.people.length ? [] : s.people })}>{m === "anyone" ? "Anyone in the group" : "Choose people"}</button>)}
            </div>
            <ul className="flex flex-wrap gap-1.5">{s.members.map((m) => { const on = s.mode === "people" ? s.people.includes(m.id) : who.includes(m.id); return <li key={m.id}>{s.mode === "people"
              ? <label className={`inline-flex cursor-pointer items-center gap-1.5 border px-2 py-1 text-xs ${on ? "border-ink bg-surface-2" : "border-line-2"}`}><input type="checkbox" className="accent-[var(--brand)]" checked={on} onChange={() => set(i, { people: on ? s.people.filter((x) => x !== m.id) : [...s.people, m.id] })} />{m.name}</label>
              : <span className="inline-flex items-center gap-1.5 border border-line-2 px-2 py-1 text-xs"><Av name={m.name} />{m.name}</span>}</li>; })}</ul>
            {s.mode === "people" && !s.people.length && <p className="mt-1.5 text-xs text-crit">Choose at least one person, or switch to Anyone in the group.</p>}
          </div>}
        </li>); })}</ol>}

    <div className="mt-4">{noteOpen ? <label className="block"><span className="block text-xs text-ink-2 font-medium mb-1">Note for the reviewers</span><textarea className="bdl-field" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What should they look at?" autoFocus /></label>
      : <button type="button" className="text-xs text-ink-2 underline" onClick={() => setNoteOpen(true)}>+ Add a note for the reviewers</button>}</div>
    <Err err={err} />
  </ModalShell>;
}

/** The reviewer's bar while the page waits for a chain step: where it is, and the two decisions. */
export function ChainBar({ chain, canDecide, onApprove, onChanges }: { chain: ReviewChain; canDecide: boolean; onApprove: () => void; onChanges: () => void }) {
  const s = chain.steps[chain.step]; const next = chain.steps[chain.step + 1];
  return <>
    <span className="hidden md:inline whitespace-nowrap text-xs text-white/70 pr-1">Review {chain.step + 1} of {chain.steps.length} · <b className="text-white">{s.name}</b>{!canDecide && " · waiting"}</span>
    {canDecide && <><button type="button" className="btn btn-sm btn-secondary whitespace-nowrap" onClick={onChanges} title="Send it back to the author with what needs to change. When it comes back, the review starts again from step 1.">Request changes</button>
      <button type="button" className="btn btn-sm btn-primary btn-next whitespace-nowrap" onClick={onApprove} title={next ? `Approve: it goes on to ${next.name}` : "Approve: it becomes ready to publish"}>{next ? `Approve · to ${next.name}` : "Approve · ready to publish"}</button></>}
  </>;
}

/** Request changes: one required field, what needs to change. */
export function ChangesDialog({ step, onClose, onSend }: { step: string; onClose: () => void; onSend: (note: string) => Promise<void> }) {
  const [note, setNote] = useState(""); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  return <ModalShell title="Request changes" subtitle={`Goes back to the author. When they send it again, the review starts from step 1 (${step} included).`} width={480} onClose={() => { if (!busy) onClose(); }}
    footer={<><button className="btn btn-sm btn-secondary" onClick={onClose} disabled={busy}>Cancel</button><button className="btn btn-sm btn-primary" disabled={busy || !note.trim()} onClick={async () => { setBusy(true); try { await onSend(note.trim()); } catch (e) { setErr(errorText(e)); setBusy(false); } }}>{busy ? "Sending…" : "Send back to the author"}</button></>}>
    <label className="block"><span className="flex items-center text-xs text-ink-2 font-medium mb-1">What needs to change<span className="text-brand">&nbsp;*</span></span><textarea className="bdl-field" rows={3} value={note} onChange={(e) => setNote(e.target.value)} autoFocus placeholder="e.g. The APR in the second tile is out of date" /></label>
    <Err err={err} />
  </ModalShell>;
}
