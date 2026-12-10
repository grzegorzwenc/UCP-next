"use client";
import { useEffect, useMemo, useState } from "react";
import { ChevronDown, Ellipsis, ShieldCheck, Zap, Users, User as UserIcon } from "lucide-react";
import { ModalShell, Err } from "@/components/models/ModalShell";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/shadcn/dropdown-menu";
import { ucpApi } from "@/lib/api";
import { errorText as errText } from "@/lib/api/errors";
import type { Asset, AssetApproval } from "@/lib/ucp/types";

/**
 * Publishing a file: "Publish… ▾" offers Publish with approval (one person or group approves, then
 * the person who asked publishes it) or Quick publish (publishers only, a note, marked in the Audit
 * log). A live file is not deleted: Unpublish first, then Delete offers Archive or Delete for good.
 */
type Approvers = { groups: { name: string; members: { id: string; name: string }[] }[]; people: { id: string; name: string; team?: string }[] };

export function PublishMenu({ canPublish, busy, onApproval, onQuick }: { canPublish: boolean; busy: boolean; onApproval: () => void; onQuick: () => void }) {
  return <DropdownMenu>
    <DropdownMenuTrigger render={<button type="button" className="btn btn-sm btn-primary" disabled={busy} />}>Publish… <ChevronDown className="size-3.5" /></DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="w-72">
      <DropdownMenuItem onClick={onApproval} className="items-start"><ShieldCheck className="mt-0.5" /><span><b className="block font-medium">Publish with approval</b><span className="text-xs text-ink-3">One person or group approves it, then you publish it</span></span></DropdownMenuItem>
      {canPublish && <DropdownMenuItem onClick={onQuick} className="items-start"><Zap className="mt-0.5" /><span><b className="block font-medium">Quick publish</b><span className="text-xs text-ink-3">Skips the approval · publishers only</span></span></DropdownMenuItem>}
    </DropdownMenuContent>
  </DropdownMenu>;
}

export function MoreMenu({ items }: { items: { label: string; onClick: () => void; danger?: boolean; disabled?: boolean; title?: string; sep?: boolean }[] }) {
  return <DropdownMenu>
    <DropdownMenuTrigger render={<button type="button" className="btn btn-sm btn-secondary" />}><Ellipsis className="size-4" />More <ChevronDown className="size-3.5" /></DropdownMenuTrigger>
    <DropdownMenuContent align="start" className="min-w-48">
      {items.map((x) => <span key={x.label}>{x.sep && <DropdownMenuSeparator />}<DropdownMenuItem disabled={x.disabled} title={x.title} className={x.danger ? "text-crit" : ""} onClick={x.onClick}>{x.label}</DropdownMenuItem></span>)}
    </DropdownMenuContent>
  </DropdownMenu>;
}

/** Ask one person or one group to approve the file. */
export function RequestApprovalDialog({ marketId, asset, onClose, onDone }: { marketId: string; asset: Asset; onClose: () => void; onDone: (a: Asset) => void }) {
  const [list, setList] = useState<Approvers | null>(null); const [q, setQ] = useState(""); const [note, setNote] = useState("");
  const [pick, setPick] = useState<AssetApproval["approver"] | null>(null); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  useEffect(() => { ucpApi.assetApprovers(marketId).then(setList, (e) => setErr(errText(e))); }, [marketId]);
  const opts = useMemo(() => { if (!list) return []; const m = (s: string) => s.toLowerCase().includes(q.trim().toLowerCase());
    return [...list.groups.filter((g) => m(g.name)).map((g) => ({ kind: "group" as const, name: g.name, members: g.members.map((x) => x.id), note: `${g.members.length} people · anyone can approve` })),
      ...list.people.filter((p) => m(p.name)).map((p) => ({ kind: "person" as const, name: p.name, id: p.id, members: [p.id], note: p.team ?? "" }))]; }, [list, q]);
  const send = async () => { if (!pick) return; setBusy(true); setErr(null); try { onDone(await ucpApi.assetApproval(marketId, asset.id, { action: "request", approver: pick, note })); } catch (e) { setErr(errText(e)); setBusy(false); } };
  return <ModalShell title="Publish with approval" subtitle={asset.name} width={520} onClose={onClose}
    footer={<><button type="button" className="btn btn-sm btn-secondary" onClick={onClose}>Cancel</button><button type="button" className="btn btn-sm btn-primary" disabled={!pick || busy} onClick={send}>{busy ? "Sending…" : pick ? `Ask ${pick.name}` : "Ask for approval"}</button></>}>
    <p className="text-sm text-ink-2 mb-3">Choose who approves it. When they do, you are told and you publish it with <b>Publish now</b>.</p>
    <label className="text-xs font-medium text-ink-2">Who approves it<input className="bdl-field mt-1 w-full" placeholder="Find a group or a person…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus /></label>
    <div role="listbox" aria-label="Approvers" className="mt-2 max-h-64 overflow-y-auto rounded-md border border-line">
      {!list && !err && <p className="p-3 text-xs text-ink-3">Loading…</p>}
      {list && !opts.length && <p className="p-3 text-xs text-ink-3">Nobody matches “{q}”.</p>}
      {opts.map((o) => { const on = pick?.name === o.name && pick.kind === o.kind; return <button key={`${o.kind}-${o.name}`} type="button" role="option" aria-selected={on} onClick={() => setPick(o)}
        className={`flex w-full items-center gap-2.5 border-b border-line px-3 py-2 text-left text-sm last:border-0 ${on ? "bg-brand-soft" : "hover:bg-surface-2"}`}>
        {o.kind === "group" ? <Users className="size-4 text-ink-3" /> : <UserIcon className="size-4 text-ink-3" />}
        <span className="min-w-0 flex-1"><span className="block text-ink">{o.name}</span>{o.note && <span className="block text-xs text-ink-3">{o.note}</span>}</span>
        {on && <span className="text-xs font-medium text-brand-hover">Chosen</span>}</button>; })}
    </div>
    <label className="mt-3 block text-xs font-medium text-ink-2">Note <span className="font-normal text-ink-3">(optional)</span><textarea rows={2} className="bdl-field mt-1 w-full !h-auto py-1.5" value={note} onChange={(e) => setNote(e.target.value)} placeholder="What it is for, where it will be used…" /></label>
    <Err err={err} />
  </ModalShell>;
}

/** A required note, then straight live. */
export function AssetQuickPublishDialog({ marketId, asset, onClose, onDone }: { marketId: string; asset: Asset; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState(""); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const go = async () => { setBusy(true); setErr(null); try { await ucpApi.quickPublishAsset(marketId, asset.id, note); onDone(); } catch (e) { setErr(errText(e)); setBusy(false); } };
  return <ModalShell title="Quick publish" subtitle={asset.name} width={480} onClose={onClose}
    footer={<><button type="button" className="btn btn-sm btn-secondary" onClick={onClose}>Cancel</button><button type="button" className="btn btn-sm btn-primary" disabled={!note.trim() || busy} onClick={go}>{busy ? "Publishing…" : "Publish now"}</button></>}>
    <p className="mb-3 rounded-md bg-warn-soft px-3 py-2 text-xs text-ink">The approval is skipped. It goes live straight away and is marked in the Audit log.</p>
    <label className="text-xs font-medium text-ink-2">What changed<textarea rows={3} autoFocus className="bdl-field mt-1 w-full !h-auto py-1.5" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Corrected the rate in the PDF" /></label>
    <Err err={err} />
  </ModalShell>;
}

/** Take a live file offline: the pages that use it, a required reason. */
export function AssetUnpublishDialog({ marketId, asset, used, onClose, onDone }: { marketId: string; asset: Asset; used: { path: string; title: string; status?: string }[]; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState(""); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const live = used.filter((p) => p.status === "published");
  const go = async () => { setBusy(true); setErr(null); try { await ucpApi.unpublishAsset(marketId, asset.id, reason); onDone(); } catch (e) { setErr(errText(e)); setBusy(false); } };
  return <ModalShell title={`Unpublish ${asset.name}?`} subtitle="Visitors will no longer get the file." width={520} onClose={onClose}
    footer={<><button type="button" className="btn btn-sm btn-secondary" onClick={onClose}>Cancel</button><button type="button" className="btn btn-sm btn-primary" disabled={!reason.trim() || busy} onClick={go}>{busy ? "Unpublishing…" : "Unpublish"}</button></>}>
    {live.length ? <div className="mb-3 rounded-md border border-crit/40 bg-crit-soft px-3 py-2 text-xs text-ink"><b className="text-crit">Used on {live.length} live page{live.length === 1 ? "" : "s"}.</b> They will show a broken image or link until it is replaced.
      <ul className="mt-1.5 list-disc ps-4">{live.slice(0, 6).map((p) => <li key={p.path}>{p.title}</li>)}{live.length > 6 && <li>and {live.length - 6} more</li>}</ul></div>
      : <p className="mb-3 text-sm text-ink-2">No live page uses it.</p>}
    <label className="text-xs font-medium text-ink-2">Why it goes offline<textarea rows={2} autoFocus className="bdl-field mt-1 w-full !h-auto py-1.5" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Out-of-date terms" /></label>
    <Err err={err} />
  </ModalShell>;
}

/** Archive (restorable) or Delete for good. */
export function AssetDeleteDialog({ asset, used, onClose, onArchive, onDelete }: { asset: Asset; used: number; onClose: () => void; onArchive: () => Promise<void>; onDelete: () => Promise<void> }) {
  const [mode, setMode] = useState<"archive" | "delete">("archive"); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const go = async () => { setBusy(true); setErr(null); try { await (mode === "archive" ? onArchive() : onDelete()); } catch (e) { setErr(errText(e)); setBusy(false); } };
  const opt = (v: "archive" | "delete", t: string, d: string, off = false) => <label className={`flex gap-2.5 rounded-md border px-3 py-2.5 ${off ? "opacity-50" : "cursor-pointer"} ${mode === v ? "border-brand bg-brand-soft" : "border-line"}`}>
    <input type="radio" name="del" className="mt-1 accent-[var(--brand)]" disabled={off} checked={mode === v} onChange={() => setMode(v)} /><span><b className="block text-sm font-medium text-ink">{t}</b><span className="text-xs text-ink-3">{d}</span></span></label>;
  return <ModalShell title={`Delete ${asset.name}?`} width={480} onClose={onClose}
    footer={<><button type="button" className="btn btn-sm btn-secondary" onClick={onClose}>Cancel</button><button type="button" className={`btn btn-sm ${mode === "delete" ? "btn-primary" : "btn-primary"}`} disabled={busy} onClick={go}>{busy ? "Working…" : mode === "archive" ? "Archive" : "Delete for good"}</button></>}>
    <div className="grid gap-2">
      {opt("archive", "Archive", "Hidden from the library and pickers. You can restore it from Archived.")}
      {opt("delete", "Delete for good", used ? `Used on ${used} page${used === 1 ? "" : "s"}: remove it from them first.` : "Removed from the library. This cannot be undone.", !!used)}
    </div>
    <Err err={err} />
  </ModalShell>;
}

/** The approval state inside the file details: who decides, and their buttons. */
export function ApprovalBox({ asset, meId, isAdmin, names, busy, onApprove, onReject, onWithdraw }: { asset: Asset; meId: string; isAdmin: boolean; names: (id: string) => string; busy: boolean; onApprove: () => void; onReject: (reason: string) => void; onWithdraw: () => void }) {
  const ap = asset.approval; const [rejecting, setRejecting] = useState(false); const [reason, setReason] = useState("");
  if (!ap) return null;
  const decider = isAdmin || ap.approver.members.includes(meId);
  if (ap.state === "approved") return <div className="rounded-md border border-good/40 bg-good-soft px-3 py-2 text-xs text-ink"><b>Approved</b> by {names(ap.decidedBy ?? "")}. {ap.by === meId ? "You can publish it now." : `${names(ap.by)} can publish it now.`}</div>;
  if (ap.state === "rejected") return <div className="rounded-md border border-crit/40 bg-crit-soft px-3 py-2 text-xs text-ink"><b className="text-crit">Not approved</b> by {names(ap.decidedBy ?? "")}: {ap.reason}</div>;
  return <div className="rounded-md border border-warn/50 bg-warn-soft px-3 py-2.5 text-xs text-ink">
    <b>Waiting for {ap.approver.name}</b> · asked by {names(ap.by)}{ap.note ? <span className="mt-1 block text-ink-2">“{ap.note}”</span> : null}
    {decider && !rejecting && <div className="mt-2 flex gap-1.5"><button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={onApprove}>Approve</button><button type="button" className="btn btn-sm btn-secondary" disabled={busy} onClick={() => setRejecting(true)}>Not approved…</button></div>}
    {decider && rejecting && <div className="mt-2 grid gap-1.5"><textarea rows={2} autoFocus aria-label="Why not" className="bdl-field !h-auto w-full py-1.5" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="What needs to change" />
      <div className="flex gap-1.5"><button type="button" className="btn btn-sm btn-primary" disabled={!reason.trim() || busy} onClick={() => onReject(reason)}>Send back</button><button type="button" className="btn btn-sm btn-secondary" onClick={() => setRejecting(false)}>Cancel</button></div></div>}
    {!decider && ap.by === meId && <div className="mt-2"><button type="button" className="btn btn-sm btn-secondary" disabled={busy} onClick={onWithdraw}>Withdraw request</button></div>}
  </div>;
}
