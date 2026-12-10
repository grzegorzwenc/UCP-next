"use client";
import { useEffect, useMemo, useState } from "react";
import { Users, User as UserIcon } from "lucide-react";
import { ucpApi } from "@/lib/api";
import { errorText } from "@/lib/api/errors";

/** One person, or one group where anyone in it can approve. */
export type Approver = { kind: "group" | "person"; name: string; id?: string; members: string[] };
type List = { groups: { name: string; members: { id: string; name: string }[] }[]; people: { id: string; name: string; team?: string }[] };

/** "Who approves it": search over the review groups and the people who review or publish; pick one. */
export function ApproverPicker({ marketId, value, onChange, exclude }: { marketId: string; value: Approver | null; onChange: (a: Approver) => void; /** leave yourself out */ exclude?: string }) {
  const [list, setList] = useState<List | null>(null); const [q, setQ] = useState(""); const [err, setErr] = useState<string | null>(null);
  useEffect(() => { ucpApi.assetApprovers(marketId).then(setList, (e) => setErr(errorText(e))); }, [marketId]);
  const opts = useMemo(() => { if (!list) return []; const m = (s: string) => s.toLowerCase().includes(q.trim().toLowerCase());
    return [...list.groups.filter((g) => m(g.name)).map((g) => ({ kind: "group" as const, name: g.name, members: g.members.map((x) => x.id), note: `${g.members.length} people · anyone can approve` })),
      ...list.people.filter((p) => p.id !== exclude && m(p.name)).map((p) => ({ kind: "person" as const, name: p.name, id: p.id, members: [p.id], note: p.team ?? "" }))]; }, [list, q, exclude]);
  return <div>
    <label className="text-xs font-medium text-ink-2">Who approves it<input className="bdl-field mt-1 w-full" placeholder="Find a group or a person…" value={q} onChange={(e) => setQ(e.target.value)} /></label>
    <div role="listbox" aria-label="Approvers" className="mt-2 max-h-52 overflow-y-auto rounded-md border border-line">
      {!list && !err && <p className="p-3 text-xs text-ink-3">Loading…</p>}
      {err && <p className="p-3 text-xs text-crit">{err}</p>}
      {list && !opts.length && <p className="p-3 text-xs text-ink-3">Nobody matches “{q}”.</p>}
      {opts.map((o) => { const on = value?.name === o.name && value.kind === o.kind; return <button key={`${o.kind}-${o.name}`} type="button" role="option" aria-selected={on} onClick={() => onChange(o)}
        className={`flex w-full items-center gap-2.5 border-b border-line px-3 py-2 text-left text-sm last:border-0 ${on ? "bg-brand-soft" : "hover:bg-surface-2"}`}>
        {o.kind === "group" ? <Users className="size-4 text-ink-3" /> : <UserIcon className="size-4 text-ink-3" />}
        <span className="min-w-0 flex-1"><span className="block text-ink">{o.name}</span>{o.note && <span className="block text-xs text-ink-3">{o.note}</span>}</span>
        {on && <span className="text-xs font-medium text-brand-hover">Chosen</span>}</button>; })}
    </div>
  </div>;
}
