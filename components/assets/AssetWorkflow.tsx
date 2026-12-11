"use client";
import { useState } from "react";
import { ChevronDown, Ellipsis, ShieldCheck, Zap } from "lucide-react";
import { FieldLabel } from "@/components/ui/FieldLabel";
import { ApproverPicker, type Approver } from "@/components/ui/ApproverPicker";
import { ModalShell, Err } from "@/components/models/ModalShell";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/shadcn/dropdown-menu";
import { ucpApi } from "@/lib/api";
import { errorText as errText } from "@/lib/api/errors";
import type { Asset } from "@/lib/ucp/types";

/**
 * Publishing a file: "Publish… ▾" offers Publish with approval (one person or group approves, then
 * the person who asked publishes it) or Quick publish (publishers only, a note, marked in the Audit
 * log). A live file is not deleted: Unpublish first, then Delete offers Archive or Delete for good.
 */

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
  const [note, setNote] = useState(""); const [pick, setPick] = useState<Approver | null>(null); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const send = async () => { if (!pick) return; setBusy(true); setErr(null); try { onDone(await ucpApi.assetApproval(marketId, asset.id, { action: "request", approver: pick, note })); } catch (e) { setErr(errText(e)); setBusy(false); } };
  return <ModalShell title="Publish with approval" subtitle={asset.name} width={520} onClose={onClose}
    footer={<><button type="button" className="btn btn-sm btn-secondary" onClick={onClose}>Cancel</button><button type="button" className="btn btn-sm btn-primary" disabled={!pick || busy} onClick={send}>{busy ? "Sending…" : pick ? `Ask ${pick.name}` : "Ask for approval"}</button></>}>
    <p className="text-sm text-ink-2 mb-3">Choose who approves it. When they do, you are told and you publish it with <b>Publish now</b>.</p>
    <ApproverPicker marketId={marketId} value={pick} onChange={setPick} />
    <div className="mt-4"><FieldLabel htmlFor="asset-req-note" hint="(optional)">Note</FieldLabel><textarea id="asset-req-note" rows={2} className="bdl-field w-full !h-auto py-1.5" value={note} onChange={(e) => setNote(e.target.value)} placeholder="What it is for, where it will be used…" /></div>
    <Err err={err} />
  </ModalShell>;
}

/** "Unpublish… ▾": with approval (anyone who edits) or now (publishers, marked in the Audit log). Same for pages and files. */
export function UnpublishMenu({ canNow, busy, onApproval, onNow, label = "Unpublish…", primary = false }: { canNow: boolean; busy?: boolean; onApproval: () => void; onNow: () => void; label?: string; primary?: boolean }) {
  return <DropdownMenu>
    <DropdownMenuTrigger render={<button type="button" className={`btn btn-sm ${primary ? "btn-primary" : "btn-secondary"}`} disabled={busy} />}>{label} <ChevronDown className="size-3.5" /></DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="w-72">
      <DropdownMenuItem onClick={onApproval} className="items-start"><ShieldCheck className="mt-0.5" /><span><b className="block font-medium">Unpublish with approval</b><span className="text-xs text-ink-3">One person or group approves it, then it goes offline</span></span></DropdownMenuItem>
      <DropdownMenuItem disabled={!canNow} onClick={onNow} className="items-start"><Zap className="mt-0.5" /><span><b className="block font-medium">Unpublish now</b><span className="text-xs text-ink-3">{canNow ? "Skips the approval · for urgent fixes" : "Publishers only"}</span></span></DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>;
}

/** A required note, then straight live. */
export function AssetQuickPublishDialog({ marketId, asset, onClose, onDone }: { marketId: string; asset: Asset; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState(""); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const go = async () => { setBusy(true); setErr(null); try { await ucpApi.quickPublishAsset(marketId, asset.id, note); onDone(); } catch (e) { setErr(errText(e)); setBusy(false); } };
  return <ModalShell title="Quick publish" subtitle={asset.name} width={480} onClose={onClose}
    footer={<><button type="button" className="btn btn-sm btn-secondary" onClick={onClose}>Cancel</button><button type="button" className="btn btn-sm btn-primary" disabled={!note.trim() || busy} onClick={go}>{busy ? "Publishing…" : "Publish now"}</button></>}>
    <p className="mb-3 rounded-md bg-warn-soft px-3 py-2 text-xs text-ink">The approval is skipped. It goes live straight away and is marked in the Audit log.</p>
    <FieldLabel htmlFor="asset-qp-note" req>Note</FieldLabel><textarea id="asset-qp-note" rows={3} autoFocus className="bdl-field w-full !h-auto py-1.5" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Corrected the rate in the PDF" />
    <Err err={err} />
  </ModalShell>;
}

/** Take a live file offline: the pages that use it, a required reason; with approval, also who approves it. */
export function AssetUnpublishDialog({ marketId, asset, used, mode, onClose, onDone }: { marketId: string; asset: Asset; used: { path: string; title: string; status?: string }[]; mode: "approval" | "now"; onClose: () => void; onDone: (asked?: string) => void }) {
  const [reason, setReason] = useState(""); const [pick, setPick] = useState<Approver | null>(null); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const live = used.filter((p) => p.status === "published"); const ask = mode === "approval";
  const go = async () => { setBusy(true); setErr(null); try {
    if (ask) { await ucpApi.assetApproval(marketId, asset.id, { action: "request", approver: pick!, note: reason, kind: "unpublish" }); onDone(pick!.name); }
    else { await ucpApi.unpublishAsset(marketId, asset.id, reason); onDone(); } } catch (e) { setErr(errText(e)); setBusy(false); } };
  return <ModalShell title={ask ? `Unpublish ${asset.name} with approval` : `Unpublish ${asset.name} now`} subtitle={ask ? "It stays live until they approve, then it goes offline." : "Visitors will no longer get the file."} width={520} onClose={onClose}
    footer={<><button type="button" className="btn btn-sm btn-secondary" onClick={onClose}>Cancel</button><button type="button" className="btn btn-sm btn-primary" disabled={!reason.trim() || (ask && !pick) || busy} onClick={go}>{busy ? "Working…" : ask ? (pick ? `Ask ${pick.name}` : "Ask for approval") : "Unpublish now"}</button></>}>
    {!ask && <p className="mb-3 rounded-md bg-warn-soft px-3 py-2 text-xs text-ink">The approval is skipped. It goes offline straight away and is marked in the Audit log.</p>}
    {live.length ? <div className="mb-3 rounded-md border border-crit/40 bg-crit-soft px-3 py-2 text-xs text-ink"><b className="text-crit">Used on {live.length} live page{live.length === 1 ? "" : "s"}.</b> They will show a broken image or link until it is replaced.
      <ul className="mt-1.5 list-disc ps-4">{live.slice(0, 6).map((p) => <li key={p.path}>{p.title}</li>)}{live.length > 6 && <li>and {live.length - 6} more</li>}</ul></div>
      : <p className="mb-4 text-sm text-ink-2">No live page uses it.</p>}
    {ask && <div className="mb-4"><ApproverPicker marketId={marketId} value={pick} onChange={setPick} /></div>}
    <FieldLabel htmlFor="asset-unpub-reason" req>Reason</FieldLabel><textarea id="asset-unpub-reason" rows={2} className="bdl-field w-full !h-auto py-1.5" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Out-of-date terms" />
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
  if (ap.state === "approved" && ap.kind === "unpublish") return null;
  if (ap.state === "approved") return <div className="rounded-md border border-good/40 bg-good-soft px-3 py-2 text-xs text-ink"><b>Approved</b> by {names(ap.decidedBy ?? "")}. {ap.by === meId ? "You can publish it now." : `${names(ap.by)} can publish it now.`}</div>;
  if (ap.state === "rejected") return <div className="rounded-md border border-crit/40 bg-crit-soft px-3 py-2 text-xs text-ink"><b className="text-crit">Not approved{ap.kind === "unpublish" ? " to take offline" : ""}</b> by {names(ap.decidedBy ?? "")}: {ap.reason}</div>;
  return <div className="rounded-md border border-warn/50 bg-warn-soft px-3 py-2.5 text-xs text-ink">
    <b>Waiting for {ap.approver.name}</b>{ap.kind === "unpublish" ? " to approve taking it offline" : ""} · asked by {names(ap.by)}{ap.note ? <span className="mt-1 block text-ink-2">“{ap.note}”</span> : null}
    {decider && !rejecting && <div className="mt-2 flex gap-1.5"><button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={onApprove}>Approve</button><button type="button" className="btn btn-sm btn-secondary" disabled={busy} onClick={() => setRejecting(true)}>Not approved…</button></div>}
    {decider && rejecting && <div className="mt-2 grid gap-1.5"><textarea rows={2} autoFocus aria-label="Why not" className="bdl-field !h-auto w-full py-1.5" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="What needs to change" />
      <div className="flex gap-1.5"><button type="button" className="btn btn-sm btn-primary" disabled={!reason.trim() || busy} onClick={() => onReject(reason)}>Send back</button><button type="button" className="btn btn-sm btn-secondary" onClick={() => setRejecting(false)}>Cancel</button></div></div>}
    {!decider && ap.by === meId && <div className="mt-2"><button type="button" className="btn btn-sm btn-secondary" disabled={busy} onClick={onWithdraw}>Withdraw request</button></div>}
  </div>;
}
