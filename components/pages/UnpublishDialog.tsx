"use client";
import { useEffect, useState } from "react";
import { ModalShell, Err } from "@/components/models/ModalShell";
import { Pill } from "@/components/ui/Pill";
import { ucpApi } from "@/lib/api";
import { ApproverPicker, type Approver } from "@/components/ui/ApproverPicker";
import { errorText } from "@/lib/api/errors";

export type UnpublishItem = { path: string; title: string; status: string; unpublishAt?: string; /** waiting for approval to go offline */ request?: { approver: string; by: string } };
export type UnpublishOutcome = { path: string; title: string; ok: boolean; status?: string; reason?: string; at?: string };

const pad = (n: number) => String(n).padStart(2, "0");
const toLocalInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const fmt = (iso: string) => new Date(iso).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const tomorrowEvening = () => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(23, 59, 0, 0); return toLocalInput(d); };

/** The crossed-out eye: "no longer visible". A globe read as Translate. */
export function EyeOffIcon({ className = "size-3.5" }: { className?: string }) {
  return <svg viewBox="0 0 24 24" aria-hidden className={`${className} fill-none stroke-current`} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round"><path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c5 0 8.5 4.2 9.5 7-.4 1.1-1.2 2.5-2.4 3.8M6.5 6.6C4.7 7.8 3.2 9.7 2.5 12c1 2.8 4.5 7 9.5 7 1.7 0 3.2-.5 4.5-1.2M9.9 9.9a3 3 0 0 0 4.2 4.2" /></svg>;
}

/**
 * Unpublish one live page or several: offline now, or on a date (e.g. when an offer ends).
 * The drafts are kept, so a page can go live again through the workflow. The reason goes to the
 * Audit log, and the author types the page name (or UNPUBLISH for several) to confirm, because
 * customers lose the page the moment it runs. Pages that link here are listed: those links break.
 */
export function UnpublishDialog({ marketId, envName, pages, mayPublish, how: how0 = "approval", onClose, onDone }: { marketId: string; envName: string; pages: UnpublishItem[]; mayPublish: (path: string) => boolean; /** with approval (default) or now, skipping it */ how?: "approval" | "now"; onClose: () => void; onDone: (results: UnpublishOutcome[], mode: "now" | "date" | "cancel" | "asked", asked?: string) => void }) {
  const canNow = pages.some((p) => p.status === "published" && mayPublish(p.path));
  const [how, setHow] = useState<"approval" | "now">(how0 === "now" && canNow ? "now" : "approval"); const ask = how === "approval";
  const [pick, setPick] = useState<Approver | null>(null);
  const live = pages.filter((p) => p.status === "published" && (ask ? !p.request : mayPublish(p.path)));
  const single = pages.length === 1 ? pages[0] : undefined;
  const [mode, setMode] = useState<"now" | "date">(single?.unpublishAt ? "date" : "now");
  const [when, setWhen] = useState(() => (single?.unpublishAt ? toLocalInput(new Date(single.unpublishAt)) : tomorrowEvening()));
  const [reason, setReason] = useState(""); const [confirm, setConfirm] = useState("");
  const [links, setLinks] = useState<{ path: string; title: string; count: number }[] | null>(null); const [showLinks, setShowLinks] = useState(false);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const [openedAt] = useState(() => Date.now());
  useEffect(() => { let on = true; ucpApi.linksTo(marketId, live.map((p) => p.path)).then((l) => on && setLinks(l), () => on && setLinks([])); return () => { on = false; }; }, [marketId, live.map((p) => p.path).join("|")]); // eslint-disable-line react-hooks/exhaustive-deps
  const at = mode === "date" ? new Date(when) : undefined;
  const whenErr = mode === "date" && (!when || isNaN(at!.getTime()) ? "Pick a date and time" : at!.getTime() < openedAt + 5 * 60_000 ? "Pick a time at least 5 minutes from now" : "");
  const want = live.length > 1 ? "UNPUBLISH" : live[0]?.title ?? "";
  const ready = live.length > 0 && !!reason.trim() && (ask ? !!pick : confirm.trim() === want) && !whenErr;
  const why = (p: UnpublishItem) => (p.status !== "published" ? "Not live" : ask && p.request ? `Waiting for ${p.request.approver}` : !ask && !mayPublish(p.path) ? "You don't have Publish here" : "");
  const n = live.length; const pl = n === 1 ? "" : "s"; const linkTotal = (links ?? []).reduce((a, l) => a + l.count, 0);
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;

  const run = async (cancel = false) => {
    if (!cancel && !ready) return; setBusy(true); setErr(null);
    try {
      if (ask && !cancel) { const r = await ucpApi.requestUnpublish(marketId, live.map((p) => p.path), { approver: pick!, reason: reason.trim(), at: at?.toISOString() }); onDone(r, "asked", pick!.name); return; }
      const r = await ucpApi.unpublish(marketId, cancel ? [single!.path] : live.map((p) => p.path), cancel ? { cancel: true } : { at: at?.toISOString(), reason: reason.trim() }); onDone(r, cancel ? "cancel" : mode); }
    catch (e) { setErr(errorText(e)); } finally { setBusy(false); }
  };

  const title = ask ? `Unpublish with approval · ${n || pages.length} page${(n || pages.length) === 1 ? "" : "s"}` : mode === "date" ? `Schedule unpublish · ${n || pages.length} page${n === 1 ? "" : "s"}` : single ? `Unpublish “${single.title}”` : `Unpublish ${n} page${pl}`;
  return <ModalShell title={title} subtitle={ask ? `${n === 1 ? "It stays" : "They stay"} live until approved${mode === "date" ? " and the date comes" : ""}, then ${n === 1 ? "goes" : "go"} offline on ${envName}.` : mode === "date" ? `${n === 1 ? "It stays" : "They stay"} live until the date you pick, then ${n === 1 ? "goes" : "go"} offline on ${envName}. The draft${pl} ${n === 1 ? "is" : "are"} kept.` : `${n === 1 ? "It goes" : "They go"} offline on ${envName}. The draft${pl} ${n === 1 ? "is" : "are"} kept.`} width={560} onClose={onClose}
    footer={<>{single?.unpublishAt ? <button className="btn btn-sm btn-secondary me-auto text-crit" disabled={busy} onClick={() => run(true)}>Cancel the scheduled unpublish</button> : <span className="me-auto self-center text-xs text-ink-3">You can publish again through the workflow.</span>}
      <button className="btn btn-sm btn-secondary" onClick={onClose}>Cancel</button>
      <button className="btn btn-sm btn-primary" disabled={busy || !ready} onClick={() => run()}>{busy ? "Working…" : ask ? (pick ? `Ask ${pick.name}` : "Ask for approval") : mode === "date" ? "Schedule unpublish" : `Unpublish ${n} page${pl} now`}</button></>}>
    <div role="radiogroup" aria-label="How" className="mb-3 grid grid-cols-2 gap-2">
      {([["approval", "With approval", "Someone approves it first"], ["now", "Now", canNow ? "Skips the approval · urgent fixes" : "Publishers only"]] as const).map(([v, t, d]) =>
        <label key={v} className={`flex items-start gap-2 rounded-lg border px-3 py-2 ${v === "now" && !canNow ? "opacity-50" : "cursor-pointer"} ${how === v ? "border-brand bg-brand-soft" : "border-line hover:bg-surface-2"}`}>
          <input type="radio" name="unpub-how" className="mt-1 accent-[var(--brand)]" disabled={v === "now" && !canNow} checked={how === v} onChange={() => setHow(v)} /><span><b className="block text-sm">{t}</b><small className="text-xs text-ink-3">{d}</small></span></label>)}
    </div>
    {!ask && <p className="mb-3 rounded-md bg-warn-soft px-3 py-2 text-xs text-ink">The approval is skipped. It is marked in the Audit log with your name.</p>}
    {single?.unpublishAt && <p className="text-sm bg-info-soft rounded-md px-3 py-2 mb-3">Goes offline on <b>{fmt(single.unpublishAt)}</b>. Change the date, take it offline now, or cancel.</p>}
    <div className="mb-3"><p className="text-xs text-ink-3 mb-1.5">{n === pages.length ? "Going offline:" : `${n} of ${pages.length} can be unpublished. The others are skipped:`}</p>
      <ul className="grid gap-1 max-h-[180px] overflow-auto">{pages.map((p) => { const w = why(p); return <li key={p.path} className={`flex items-center gap-2 text-sm border rounded-md px-3 py-1.5 border-line ${w ? "text-ink-3" : "bg-surface-2"}`}><span className="truncate flex-1">{p.title}</span><Pill status={p.status} />{w ? <span className="text-xs text-warn whitespace-nowrap">{w}</span> : <><span className="text-xs text-ink-3" aria-hidden>→</span><span className={`text-xs font-medium rounded-full px-2 py-0.5 ${mode === "date" ? "bg-warn-soft text-warn" : "bg-surface-3 text-ink-2"}`}>{mode === "date" && at && !isNaN(at.getTime()) ? `Offline ${at.toLocaleString("en-GB", { day: "numeric", month: "short" })} · ${pad(at.getHours())}:${pad(at.getMinutes())}` : "Unpublished"}</span></>}</li>; })}</ul></div>
    {links === null ? <div className="h-10 rounded-md bg-surface-2 animate-pulse mb-3" aria-label="Checking links to this page" />
      : links.length > 0 && <div className="mb-3 rounded-md bg-crit-soft text-crit text-sm px-3 py-2"><b>Still linked from {links.length} page{links.length === 1 ? "" : "s"}</b> ({linkTotal} link{linkTotal === 1 ? "" : "s"}). Those links will show “page not found” until you change them. <button type="button" className="underline" onClick={() => setShowLinks((v) => !v)}>{showLinks ? "Hide them" : "Show them"}</button>
        {showLinks && <ul className="mt-1.5 grid gap-0.5 text-xs">{links.map((l) => <li key={l.path}>{l.title} · {l.count} link{l.count === 1 ? "" : "s"}</li>)}</ul>}</div>}
    <div role="radiogroup" aria-label="When" className="grid gap-2 mb-4">
      <label className={`flex items-start gap-2.5 px-3 py-2.5 rounded-lg border cursor-pointer ${mode === "now" ? "border-brand bg-brand-soft" : "border-line hover:bg-surface-2"}`}><input type="radio" name="unpub-when" className="mt-1 accent-[var(--brand)]" checked={mode === "now"} onChange={() => setMode("now")} /><span><b className="block text-sm">{ask ? "As soon as it is approved" : "Straight away"}</b><small className="text-ink-3 text-xs">{ask ? "Offline for customers the moment they approve." : "Offline for customers straight away."}</small></span></label>
      <label className={`flex items-start gap-2.5 px-3 py-2.5 rounded-lg border cursor-pointer ${mode === "date" ? "border-brand bg-brand-soft" : "border-line hover:bg-surface-2"}`}><input type="radio" name="unpub-when" className="mt-1 accent-[var(--brand)]" checked={mode === "date"} onChange={() => setMode("date")} /><span className="flex-1 min-w-0"><b className="block text-sm">On a date</b><small className="text-ink-3 text-xs">Goes offline at the time you pick, e.g. when an offer ends.</small>
        {mode === "date" && <span className="block mt-2"><input type="datetime-local" className="border border-line-2 rounded-md px-2.5 py-1.5 text-sm bg-surface" value={when} min={toLocalInput(new Date(openedAt))} onChange={(e) => setWhen(e.target.value)} aria-invalid={!!whenErr} aria-label="Unpublish date and time" />
          <small className="block text-xs mt-1">{whenErr ? <span className="text-crit">{whenErr}</span> : <span className="text-ink-4">Until then the page stays live · your time zone ({tz})</span>}</small></span>}</span></label>
    </div>
    <label className="block mb-3"><span className="flex items-center text-xs text-ink-2 font-medium mb-1">Reason<span className="text-brand">&nbsp;*</span></span><textarea className="bdl-field" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Offer ended 30 November" /><small className="block text-xs text-ink-3 mt-1">Saved in the Audit log with your name.</small></label>
    {ask && n > 0 && <div className="mb-1"><ApproverPicker marketId={marketId} value={pick} onChange={setPick} /></div>}
    {!ask && n > 0 && <label className="block"><span className="block text-xs text-ink-2 font-medium mb-1">Type <b className="text-ink">{want}</b> to confirm<span className="text-brand">&nbsp;*</span></span><input className="bdl-field" value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder={want} autoComplete="off" /></label>}
    <Err err={err} />
  </ModalShell>;
}
