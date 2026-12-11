"use client";
import { SideTree } from "@/components/ui/SideTree";
import { ViewToggle } from "@/components/explorer/PagesViews";
import { MultiFilter, SortHeader, type Sort } from "@/components/explorer/PagesFilters";
import { FolderList } from "@/components/ui/FolderList";
import { NewFolderButton } from "@/components/ui/NewFolderButton";
import { NewFolderDialog } from "@/components/ui/NewFolderDialog";
import { FolderUp, Lock, Search, TriangleAlert, Upload, X } from "lucide-react";
import { accepted, folderTree, fromDrop, fromInput, groupByFolder, inFolder, type FolderNode, type Picked } from "@/components/assets/folderUpload";
import type { FolderItem } from "@/components/ui/FolderList";

/** The file types the library holds, as their assets dropdown lists its own. */
const TYPE_OPTIONS = [{ value: "image", label: "Images" }, { value: "pdf", label: "PDFs" }, { value: "svg", label: "SVGs" }];
const VIEW_MODES = ["compact", "grid", "list"] as const;
/** "1.4 MB" -> bytes, so the Size column sorts by magnitude and not by its first digit. */
const UNIT: Record<string, number> = { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3 };
const bytesOf = (size: string) => { const m = /^([\d.]+)\s*(b|kb|mb|gb)$/i.exec(size.trim()); return m ? parseFloat(m[1]) * (UNIT[m[2].toLowerCase()] ?? 1) : 0; };
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { Asset, AssetA11y } from "@/lib/ucp/types";
import { a11yGaps } from "@/lib/ucp/schema";
import { ukDateTime } from "@/lib/dates";
import { WhenBy } from "@/components/ui/WhenBy";
import { PersonLink } from "@/components/ui/PersonLink";
import { A11yPanel } from "./A11yPanel";
import { PublishMenu, UnpublishMenu, MoreMenu, RequestApprovalDialog, AssetQuickPublishDialog, AssetUnpublishDialog, AssetDeleteDialog, ApprovalBox } from "./AssetWorkflow";
import { repoApi, ucpApi, ApiError } from "@/lib/api";
import { errorText as errText } from "@/lib/api/errors";
import { useSession } from "@/components/shell/Session";
import { Pill } from "@/components/ui/Pill";
import { Dialog, DialogContent, DialogTitle } from "@/components/shadcn/dialog";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/shadcn/sheet";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/shadcn/tooltip";
import { FileTypeBadge } from "@/components/ui/FileTypeBadge";

import { Badge } from "@/components/shadcn/badge";
import { useConfirm } from "@/components/ui/Confirm";

type Usage = Record<string, { path: string; title: string; status: string }[]>;
type Props = { marketId: string; envId: string; marketName: string; root: string; assets: Asset[]; folders: string[]; usage: Usage; locales: string[]; folder: string; view: "" | "unused" | "noalt" | "waiting" | "archived"; /** ?file=<id>: open this file's details (from My tasks) */ open?: string };

const TYPE_LABEL: Record<string, string> = { image: "IMAGE", pdf: "PDF", svg: "SVG", file: "FILE" };
const PAGE = 60;
const who = (id?: string) => (!id ? "" : id === "system" ? "System" : id.split(".").map((s) => (s[0]?.toUpperCase() ?? "") + s.slice(1)).join(" "));
const when = (iso?: string) => { if (!iso) return ""; const d = new Date(iso); if (isNaN(d.getTime())) return iso; const diff = Math.round((Date.now() - d.getTime()) / 60000); if (diff < -1) return ukDateTime(iso); /* a date ahead of the clock (demo data) is shown as it is */ return diff < 2 ? "just now" : diff < 60 ? `${diff} min ago` : diff < 1440 ? `${Math.round(diff / 60)} h ago` : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }); };

/* grid/list preference, kept in localStorage and read after hydration (server always renders the grid) */
const VIEW_KEY = "ucp-assets-view"; const viewSubs = new Set<() => void>();
const subscribeView = (cb: () => void) => { viewSubs.add(cb); return () => { viewSubs.delete(cb); }; };
type Mode = "compact" | "grid" | "list";
const readView = (): Mode => { try { const v = localStorage.getItem(VIEW_KEY); return v === "list" || v === "compact" ? v : "grid"; } catch { return "grid"; } };
const setView = (v: Mode) => { try { localStorage.setItem(VIEW_KEY, v); } catch { /* private mode: keep the default */ } viewSubs.forEach((cb) => cb()); };

/** Thumbnail: the real picture when the repository holds it, otherwise a calm grey tile with the file type. */
/**
 * Stock photos for the seeded library, cloned from hsbc-ucpmock's `static/images/assets`. Their
 * `photoSrc` picks one by index; ours derives the index from the asset id, so a given file always
 * shows the same photo without the seed having to carry one.
 *
 * Only raster images get a photo, as their `hasPhoto` decides — an SVG or a PDF keeps its tile,
 * because a photograph would misrepresent what the file is.
 */
const PHOTO_COUNT = 24;
const photoFor = (id: string) => {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return `/images/assets/photo-${Math.abs(h) % PHOTO_COUNT}.jpg`;
};


const srcOf = (a: Asset) => a.data ?? (a.type === "image" && !a.name.toLowerCase().endsWith(".svg") ? photoFor(a.id) : undefined);

function Thumb({ a, className = "", badge = true }: { a: Asset; className?: string; badge?: boolean }) {
  const src = srcOf(a);
  if (src) return <div className={`bg-surface-3 bg-cover bg-center ${className}`} style={{ backgroundImage: `url(${src})` }} role="img" aria-label={a.name} />;
  return a.data
    ? <div className={`bg-surface-3 bg-cover bg-center rounded-md ${className}`} style={{ backgroundImage: `url(${a.data})` }} role="img" aria-label={a.name} />
    : <div className={`relative rounded-md grid place-items-center overflow-hidden ${a.type === "image" ? "bg-[linear-gradient(135deg,var(--line-2),var(--ink-4))]" : a.type === "pdf" ? "bg-brand-soft" : "bg-surface-3"} ${className}`} role="img" aria-label={`${a.name} (${TYPE_LABEL[a.type] ?? "FILE"})`}>
        {a.type === "image" ? <svg viewBox="0 0 24 24" className="w-[38%] h-[38%] max-w-8 max-h-8 fill-none stroke-white" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="10" r="1.6" /><path d="M21 16l-5-5-8 8" /></svg>
        : a.type === "pdf" ? <svg viewBox="0 0 24 24" className="w-[38%] h-[38%] max-w-8 max-h-8 fill-none stroke-brand" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M6 3h8l5 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM14 3v5h5M8 13h8M8 17h5" /></svg>
        : <svg viewBox="0 0 24 24" className="w-[38%] h-[38%] max-w-8 max-h-8 fill-none stroke-ink-3" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M12 3l9 5-9 5-9-5zM3 13l9 5 9-5" /></svg>}
        {a.status === "draft" && <span className="absolute top-1 left-1 text-xs font-bold uppercase tracking-[.04em] bg-warn text-white px-1.5 py-px rounded" title="Not published · pages that use it cannot go live until it is">Draft</span>}
        {badge && <span className="absolute bottom-1 right-1 text-xs font-medium tracking-[.08em] px-1 rounded bg-black/55 text-white">{TYPE_LABEL[a.type] ?? "FILE"}</span>}
      </div>;
}

const STATUS_WORD: Record<string, string> = { published: "live", review: "waiting for a reviewer", inreview: "in author's review", reviewed: "reviewed", bizreview: "in business review", approved: "ready to publish", draft: "draft", scheduled: "scheduled", failed: "failed" };
const FIRST = 5;
/** "Used on N pages": folded to one line with a status summary; opens to the first few pages, then all. */
function UsedOnPages({ used, hrefOf }: { used: { path: string; title: string; status: string }[]; hrefOf: (path: string) => string }) {
  const [open, setOpen] = useState(false); const [all, setAll] = useState(false);
  if (!used.length) return <p className="text-sm text-ink-3 mt-4 pt-3 border-t border-line"><b className="text-ink font-medium">Used on</b> · not used on any page yet</p>;
  const counts = Object.entries(used.reduce<Record<string, number>>((m, p) => ((m[p.status] = (m[p.status] ?? 0) + 1), m), {})).sort((x, y) => y[1] - x[1]);
  const shown = all ? used : used.slice(0, FIRST);
  return <section className="mt-4 border-t border-line pt-1">
    <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="w-full flex items-center gap-2 py-2 text-left rounded hover:bg-surface-2 -mx-1 px-1">
      <span className="min-w-0 flex-1"><b className="block text-sm font-medium">Used on {used.length} page{used.length === 1 ? "" : "s"}</b>
        <small className="block text-xs text-ink-3 truncate">{counts.map(([st, n]) => `${n} ${STATUS_WORD[st] ?? st}`).join(" · ")}</small></span>
      <span className="text-xs font-medium text-ink-2 whitespace-nowrap">{open ? "Hide" : "Show"}</span><span aria-hidden className={`text-ink-3 text-xs transition-transform ${open ? "rotate-180" : ""}`}>▾</span>
    </button>
    {open && <><ul className="text-sm mt-1">{shown.map((p) => <li key={p.path}><Link href={hrefOf(p.path)} className="flex items-center gap-2 py-1.5 border-b border-line last:border-0 hover:bg-surface-2"><Pill status={p.status} /><span className="truncate">{p.title}</span><span className="ml-auto text-ink-3">›</span></Link></li>)}</ul>
      {used.length > FIRST && <button type="button" className="btn-ghost mt-1.5" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${used.length}`}</button>}</>}
  </section>;
}

export function AssetLibrary({ marketId, envId, marketName, root, assets, folders, usage, locales, folder, view, open }: Props) {
  const ask = useConfirm();
  const router = useRouter(); const { can, marketRoot, user } = useSession();
  /** Assets that still miss accessibility info (alt text, or title/language/tagged for documents). */
  const noAlt = useMemo(() => assets.filter((x) => a11yGaps(x, locales[0]).length).map((x) => x.id), [assets, locales]);
  const canEdit = can("edit", marketRoot); const canPublish = can("publish", marketRoot);
  const base = `/${marketId}/${envId}`;
  const [q, setQ] = useState(""); const [types, setTypes] = useState<string[]>([]); const mode = useSyncExternalStore(subscribeView, readView, () => "grid" as Mode);
  const compact = mode === "compact";
  /* Multi-select for the bulk actions, as their card does: the box appears on hover and stays
     once it is ticked. A file used on a page is not deletable, so it is not selectable either. */
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const pick = (id: string, on: boolean) => setPicked((p) => { const n = new Set(p); if (on) n.add(id); else n.delete(id); return n; });
  const [limit, setLimit] = useState(PAGE); const listKey = `${folder}|${view}|${q}|${types.join(",")}`; const [seenKey, setSeenKey] = useState(listKey); if (seenKey !== listKey) { setSeenKey(listKey); setLimit(PAGE); }
  const [sel, setSel] = useState<string | null>(open ?? null);
  /** The details drawer: null closed, "view" read-only, "edit" the forms and actions. */
  const [details, setDetails] = useState<"view" | "edit" | null>(open ? "view" : null);
  const [toast, setToast] = useState<string | null>(null); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState<string | null>(null);
  const [newFolder, setNewFolder] = useState(false);
  /** the publishing dialogs of the open file */ const [flow, setFlow] = useState<null | "approval" | "quick" | "unpublish" | "unpublish-now" | "delete">(null);
  const [sort, setSort] = useState<Sort>({ id: "name", desc: false });
  const [drag, setDrag] = useState(false);
  const uplRef = useRef<HTMLInputElement>(null); const dirRef = useRef<HTMLInputElement>(null); const replRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 2600); return () => clearTimeout(t); }, [toast]);
  const say = (m: string) => { setErr(null); setToast(m); };

  const usedOn = useCallback((id: string) => usage[id] ?? [], [usage]);
  const list = useMemo(() => assets.filter((a) => (view === "archived" ? !!a.archived : !a.archived) && (view !== "waiting" || a.approval?.state === "waiting") && (!folder || inFolder(a.folder, folder)) && (view !== "unused" || !usedOn(a.id).length) && (view !== "noalt" || noAlt.includes(a.id)) && (!q || a.name.toLowerCase().includes(q.toLowerCase())) && (!types.length || types.includes(a.type))), [assets, folder, view, q, types, noAlt, usage]); // eslint-disable-line react-hooks/exhaustive-deps
  const sorted = useMemo(() => {
    const by = (x: Asset) => sort.id === "updatedAt" ? x.updatedAt ?? "" : sort.id === "publishedAt" ? (x.status === "published" ? x.publishedAt ?? "" : "") : sort.id === "size" ? bytesOf(x.size) : sort.id === "type" ? `${x.type} ${x.name}` : sort.id === "used" ? usedOn(x.id).length : sort.id === "status" ? (x.status === "published" ? 0 : 1) : sort.id === "a11y" ? (noAlt.includes(x.id) ? 0 : 1) : x.name.toLowerCase();
    return [...list].sort((p, q2) => { const l = by(p), r = by(q2); const c = typeof l === "number" && typeof r === "number" ? l - r : String(l).localeCompare(String(r)); return sort.desc ? -c : c; });
  }, [list, sort, usedOn, noAlt]);
  const shown = sorted.slice(0, limit);
  /* Only ever the explicitly selected file. The old sidebar fell back to list[0] so it always had
     something to show; as a modal that fallback meant it opened on load and reopened on close. */
  const a = assets.find((x) => x.id === sel) ?? null;
  const used = a ? usedOn(a.id) : [];
  const unusedCount = assets.filter((x) => !x.archived && !usedOn(x.id).length).length;
  const waitingCount = assets.filter((x) => !x.archived && x.approval?.state === "waiting").length; const archivedCount = assets.filter((x) => x.archived).length;
  const title = view === "archived" ? "Archived" : view === "waiting" ? "Waiting for approval" : view === "unused" ? "Not used on any page" : view === "noalt" ? "Missing accessibility info" : folder ? folder.split("/").join(" / ") : "All assets";
  const go = (qs: string) => router.push(`${base}/assets${qs}`);

  async function run(label: string, fn: () => Promise<void>) { setBusy(label); setErr(null); try { await fn(); router.refresh(); } catch (e) { setErr(errText(e)); } finally { setBusy(null); } }
  /** Files and whole folders: one upload per target folder, so nested folders keep their structure under the current folder. Loose files with no folder open go to Uploads. */
  const uploadPicked = (picked: Picked[]) => {
    if (!canEdit) return; const ok = picked.filter((p) => accepted(p.file)); const skipped = picked.length - ok.length;
    if (!ok.length) { if (skipped) setErr(`Nothing to upload: ${skipped} file${skipped === 1 ? " is" : "s are"} not an image or PDF`); return; }
    const batches = groupByFolder(ok, folder, "Uploads");
    run("upload", async () => {
      let first: string | undefined; for (const [into, files] of batches) { const out = await ucpApi.upload(marketId, into, files); first ??= out[0]?.id; }
      const n = ok.length; const dirs = batches.length; const skip = skipped ? ` · skipped ${skipped} that ${skipped === 1 ? "is not an image or PDF" : "are not images or PDFs"}` : "";
      if (n === 1 && first) setSel(first);
      say(n === 1 ? `Uploaded ${ok[0].file.name}${skip}` : `Uploaded ${n} files${dirs > 1 ? ` into ${dirs} folders` : ""}${skip}`);
      const dropped = ok.find((p) => p.dir)?.dir.split("/")[0]; if (!folder && dropped) go(`?folder=${encodeURIComponent(dropped)}`); // a folder uploaded at the top level: open it
    });
  };
  const upload = (files: File[]) => uploadPicked(files.map((file) => ({ file, dir: "" })));
  const replace = (file: File) => { if (!a) return; const old = a; run("replace", async () => { const [n] = await ucpApi.upload(marketId, old.folder, [file]); if (!n) throw new Error("Upload returned nothing"); await repoApi.deleteNode(old.path, { text: `replaced ${old.name} with ${n.name}`, target: "assets" }); await repoApi.setProps(n.path, old.a11y ? { "ucp:id": old.id, "ucp:a11y": JSON.stringify(old.a11y) } : { "ucp:id": old.id }); /* keep the id so pages that use it keep working */ setSel(old.id); say(`Replaced ${old.name}`); }); };
  const move = (to: string) => { if (!a || to === a.folder) return; const x = a; run("move", async () => { const folderPath = `/content/dam/${marketId}/${to}`; await repoApi.createNode(folderPath, "sling:Folder", { "jcr:title": to }).catch((e) => { if (!(e instanceof ApiError && e.problem.status === 409)) throw e; }); const n = await repoApi.moveNode(x.path, `${folderPath}/${x.name}`, `moved ${x.name} to ${to}`); await repoApi.setProps(n.path, { "dam:folder": to }); say(`Moved ${x.name} to ${to}`); }); };
  /* Bulk delete over the ticked files. Same guard as the single delete: a file used on a page is
     never selectable, so nothing here can be in use. Colours come from the theme rather than a
     hardcoded white, which is what made the Pages bulk bar vanish in dark mode. */
  const delPicked = async () => {
    const files = assets.filter((x) => picked.has(x.id));
    if (!files.length) return;
    if (!(await ask({ title: `Delete ${files.length} file${files.length === 1 ? "" : "s"}? This cannot be undone.`, danger: true, confirmLabel: `Delete ${files.length} file${files.length === 1 ? "" : "s"}`, items: files.map((x) => ({ label: x.name, note: x.folder })) }))) return;
    run("delete", async () => {
      for (const x of files) await repoApi.deleteNode(x.path, { text: `deleted ${x.name}`, target: "assets" });
      setPicked(new Set()); setSel(null); say(`Deleted ${files.length} file${files.length === 1 ? "" : "s"}`);
    });
  };
  const del = async () => { if (!a || used.length) return; const x = a; if (!(await ask({ title: `Delete ${x.name}? This cannot be undone.`, danger: true, confirmLabel: "Delete asset" }))) return; run("delete", async () => { await repoApi.deleteNode(x.path, { text: `deleted ${x.name}`, target: "assets" }); setSel(null); say(`Deleted ${x.name}`); }); };
  const saveA11y = (v: AssetA11y) => { if (!a) return; const x = a; run("a11y", async () => { await repoApi.setProps(x.path, { "ucp:a11y": JSON.stringify({ ...v, checkedBy: user.name, checkedAt: new Date().toISOString() }) }, { text: `updated accessibility of ${x.name}`, target: "assets" }); say(`Saved accessibility for ${x.name}`); }); };
  const copyId = async () => { if (!a) return; try { await navigator.clipboard.writeText(a.id); say(`Copied ${a.id}`); } catch { setErr("Clipboard is not available in this browser"); } };

  const onDrop = (e: React.DragEvent) => { e.preventDefault(); setDrag(false); if (!canEdit) return; fromDrop(e.dataTransfer).then(uploadPicked, (x) => setErr(errText(x))); };
  /* The folder tree: nested folders open under their parent; a parent counts and shows everything below it. */
  const countIn = (f: string) => assets.filter((x) => inFolder(x.folder, f)).length;
  const toItem = (n: FolderNode): FolderItem => ({ key: n.path, label: n.name, title: n.path, count: countIn(n.path), active: folder === n.path, open: !!folder && inFolder(folder, n.path) && folder !== n.path, onClick: () => go(`?folder=${encodeURIComponent(n.path)}`), children: n.children.length ? n.children.map(toItem) : undefined });
  const tree = useMemo(() => folderTree(folders), [folders]);

  return (
    <div className="grid h-[calc(100svh-4rem)] min-h-0 grid-cols-1 gap-4 overflow-hidden p-4 pt-0 lg:grid-cols-[16rem_minmax(0,1fr)] lg:grid-rows-[auto_minmax(0,1fr)] group-has-data-[collapsible=icon]/sidebar-wrapper:h-[calc(100svh-3rem)]">
      <SideTree label="Folders" className="lg:row-span-2" action={canEdit ? <NewFolderButton onClick={() => setNewFolder(true)} /> : undefined}>
        <FolderList root={{ label: "All assets", count: assets.length, active: !folder && !view, onClick: () => go("") }} items={tree.map(toItem)} />
        <h3 className="mt-3 mb-1 px-4 text-xs font-medium text-ink-3">Smart views</h3>
        <FolderList root={{ label: "Needs attention", count: unusedCount + noAlt.length + waitingCount }} items={[{ key: "unused", label: "Not used on any page", count: unusedCount, active: view === "unused", onClick: () => go("?view=unused"), icon: "page" }, { key: "noalt", label: "Missing accessibility info", count: noAlt.length, active: view === "noalt", onClick: () => go("?view=noalt"), icon: "page" }, { key: "waiting", label: "Waiting for approval", count: waitingCount, active: view === "waiting", onClick: () => go("?view=waiting"), icon: "page" }, { key: "archived", label: "Archived", count: archivedCount, active: view === "archived", onClick: () => go("?view=archived"), icon: "page" }]} />
      </SideTree>

      {canEdit && <div className="flex min-w-0 shrink-0 items-center justify-end gap-2">
        <button type="button" className="btn btn-secondary inline-flex h-9 shrink-0 cursor-pointer items-center gap-2 px-4 text-sm" disabled={busy === "upload"} onClick={() => dirRef.current?.click()} title="Upload a folder with its subfolders"><FolderUp className="size-4" />Upload folder</button>
        {canEdit && <button type="button" className="btn btn-primary inline-flex h-9 shrink-0 cursor-pointer items-center gap-2 px-4 text-sm" disabled={busy === "upload"} onClick={() => uplRef.current?.click()}><Upload className="size-4" />{busy === "upload" ? "Uploading…" : "Upload files"}</button>}
      </div>}
      <div className={`bdl-card flex min-h-0 flex-col ${canEdit ? "" : "lg:row-span-2"} ${drag ? "outline outline-2 outline-dashed outline-brand -outline-offset-8" : ""}`} onDragOver={(e) => { if (canEdit && e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDrag(true); } }} onDragLeave={(e) => { if (e.currentTarget === e.target) setDrag(false); }} onDrop={onDrop}>
        <input ref={uplRef} type="file" multiple accept="image/*,.pdf,.svg" className="hidden" onChange={(e) => { upload(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
        <input ref={(el) => { dirRef.current = el; el?.setAttribute("webkitdirectory", ""); }} type="file" multiple className="hidden" onChange={(e) => { uploadPicked(fromInput(e.target.files)); e.target.value = ""; }} />
        <input ref={replRef} type="file" accept="image/*,.pdf,.svg" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) replace(f); e.target.value = ""; }} />
        <div className="flex shrink-0 items-center gap-4 border-b border-line px-4 py-3">
          <div className="min-w-28 flex-1">
            <h2 className="truncate text-base font-medium" title={title}>{title}</h2>
            <p className="truncate text-xs text-ink-3">{list.length} file{list.length === 1 ? "" : "s"}{folder ? (list.some((x) => x.folder !== folder) ? " in this folder and its subfolders" : " in this folder") : view ? " in this view" : ` in the ${marketName} library`}</p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
              <input className="bdl-field w-44 ps-8! pe-8! xl:w-56" placeholder="Find a file" aria-label="Find a file by name" value={q} onChange={(e) => setQ(e.target.value)} />
              {q && <button type="button" className="absolute end-1.5 top-1/2 inline-flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center text-ink-3 transition-colors hover:text-ink" aria-label="Clear search" onClick={() => setQ("")}><X className="size-4" /></button>}
            </div>
            <MultiFilter label="Type" noun="files" options={TYPE_OPTIONS} value={types} onChange={setTypes} />
            <ViewToggle view={mode} onChange={setView} modes={VIEW_MODES} />
          </div>
        </div>
        <div className={`relative min-h-0 flex-1 overflow-auto ${mode === "list" ? "" : "p-4"}`}>
        {err && <div className="text-crit text-xs bg-crit-soft px-3 py-2 rounded mb-4 flex items-center">{err}<button className="ml-auto underline" onClick={() => setErr(null)}>Dismiss</button></div>}

        <div className="min-w-0">
          {mode === "list"
            ? <div className="min-w-0"><table className="w-full table-fixed text-sm [&_tr>.col-size]:hidden 2xl:[&_tr>.col-size]:table-cell [&_tr>.col-type]:hidden 2xl:[&_tr>.col-type]:table-cell [&_tr>.col-used]:hidden 2xl:[&_tr>.col-used]:table-cell ">
              <thead className="sticky top-0 z-10 bg-surface-2"><tr className="text-left text-xs text-ink-3">
                <th className="h-11 border-b border-line-2 px-4"><SortHeader id="name" label="Name" sort={sort} onSort={setSort} /></th>
                <th className="h-11 w-24 border-b border-line-2 px-4 col-type"><SortHeader id="type" label="Type" sort={sort} onSort={setSort} /></th>
                <th className="h-11 w-24 border-b border-line-2 px-4 col-size"><SortHeader id="size" label="Size" sort={sort} onSort={setSort} /></th>
                <th className="h-11 w-28 border-b border-line-2 px-4"><SortHeader id="status" label="Status" sort={sort} onSort={setSort} /></th>
                <th className="h-11 w-32 border-b border-line-2 px-4 col-used"><SortHeader id="used" label="Used on" sort={sort} onSort={setSort} /></th>
                <th className="h-11 w-44 border-b border-line-2 px-4 whitespace-nowrap"><SortHeader id="publishedAt" label="Published on" sort={sort} onSort={setSort} /></th>
                <th className="h-11 w-44 border-b border-line-2 px-4 whitespace-nowrap"><SortHeader id="updatedAt" label="Updated on" sort={sort} onSort={setSort} /></th>
                <th className="h-11 w-36 border-b border-line-2 px-4"><SortHeader id="a11y" label="Accessibility" sort={sort} onSort={setSort} /></th></tr></thead>
              <tbody>{list.length ? shown.map((x) => { const on = x.id === a?.id; const n = usedOn(x.id).length; const gaps = noAlt.includes(x.id) ? a11yGaps(x, locales[0]) : [];
                const a11y = gaps.length
                  ? <Badge variant="outline" className="bdl-badge-warning font-normal whitespace-nowrap" title={`Missing: ${gaps.join(", ")}`}>{gaps.length > 1 ? `${gaps.length} things missing` : `No ${gaps[0].toLowerCase()}`}</Badge>
                  : <Badge variant="outline" className="bdl-badge-success font-normal whitespace-nowrap">Complete</Badge>;
                return <tr key={x.id} onClick={() => setSel(x.id)} aria-selected={on} className={`cursor-pointer border-b border-line last:border-0 ${on ? "bg-brand-soft shadow-[inset_3px_0_0_var(--brand)]" : "hover:bg-surface-2"}`}>
                  <td className="px-4 py-2.5 max-w-0 w-full"><div className="flex items-center gap-3 min-w-0"><Thumb a={x} badge={false} className="w-12 h-9 shrink-0" />
                    <div className="min-w-0"><b className="block truncate font-medium" title={x.name}>{x.name}</b>
                      <div className="flex items-center gap-1.5 text-xs text-ink-3 truncate"><span className="2xl:hidden inline-flex shrink-0 items-center gap-1.5"><FileTypeBadge name={x.name} /><span className="tabular-nums">{x.size}</span></span>{x.folder !== folder && <span className="min-w-0 truncate">{x.folder}</span>}<span className="2xl:hidden shrink-0 whitespace-nowrap"> · {n ? `${n} page${n === 1 ? "" : "s"}` : "not used"}</span></div></div></div></td>
                  <td className="px-4 py-2.5 whitespace-nowrap col-type"><FileTypeBadge name={x.name} /></td>
                  <td className="px-4 py-2.5 whitespace-nowrap tabular-nums text-ink-2 col-size">{x.size}</td>
                  <td className="px-4 py-2.5 whitespace-nowrap"><Pill status={x.status} /></td>
                  <td className="px-4 py-2.5 whitespace-nowrap col-used">{n ? <span className="text-ink-2">{n} page{n === 1 ? "" : "s"}</span> : <span className="text-ink-4">Not used</span>}</td>
                  <td className="px-4 py-2.5"><WhenBy at={x.status === "published" ? x.publishedAt : undefined} by={x.status === "published" && x.publishedBy ? who(x.publishedBy) : undefined} byId={x.status === "published" ? x.publishedBy : undefined} /></td>
                  <td className="px-4 py-2.5"><WhenBy at={x.updatedAt} by={x.updatedBy ? who(x.updatedBy) : undefined} byId={x.updatedBy} /></td>
                  <td className="px-4 py-2.5">{a11y}</td>
                </tr>; })
                : <tr><td colSpan={8} className="p-10 text-center text-ink-3">No files here yet.{canEdit && " Upload some or drag them in."}</td></tr>}</tbody></table>
            {list.length > shown.length && <div className="flex items-center justify-center gap-3 py-4 text-xs text-ink-3">Showing {shown.length} of {list.length}<button className="btn btn-sm btn-secondary" onClick={() => setLimit(limit + PAGE)}>Show more</button></div>}</div>
            : <div className={`grid gap-3 ${compact ? "[grid-template-columns:repeat(auto-fill,minmax(9rem,1fr))]" : "[grid-template-columns:repeat(auto-fill,minmax(13.5rem,1fr))]"}`}>{list.length ? shown.map((x) => { const gaps = a11yGaps(x, locales[0]); const uses = usedOn(x.id).length; const selectable = canEdit && !uses; return (
              <div
                key={x.id}
                data-selected={a?.id === x.id}
                className="group relative flex flex-col border border-line bg-surface transition-[box-shadow,border-color] duration-160 ease-out hover:shadow-sm data-[selected=true]:border-brand data-[selected=true]:shadow-[inset_0_0_0_1px_var(--brand)]"
              >
                <div className="relative">
                  <button type="button" onClick={() => setSel(x.id)} aria-label={`Open ${x.name}`} className="block w-full cursor-pointer focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none">
                    <Thumb a={x} className="aspect-[16/10] w-full border-b border-line" />
                  </button>
                  {selectable ? (
                    <label className="absolute top-2 start-2 flex size-7 cursor-pointer items-center justify-center bg-background/90 opacity-0 shadow-xs transition-opacity duration-160 ease-out group-hover:opacity-100 focus-within:opacity-100 has-[:checked]:opacity-100">
                      <input type="checkbox" className="bdl-checkbox bdl-checkbox-sm" aria-label={`Select ${x.name}`} checked={picked.has(x.id)} onChange={(e) => pick(x.id, e.target.checked)} />
                    </label>
                  ) : canEdit && uses > 0 ? (
                    <Tooltip>
                      <TooltipTrigger
                        render={<span className="absolute top-2 start-2 flex size-7 cursor-help items-center justify-center bg-background/90 text-ink-3 shadow-xs" aria-label={`Used on ${uses} page${uses === 1 ? "" : "s"}, so it cannot be selected for deletion`} />}
                      >
                        <Lock className="size-3.5" />
                      </TooltipTrigger>
                      <TooltipContent side="right" className="max-w-56">Used on {uses} page{uses === 1 ? "" : "s"} · remove it from {uses === 1 ? "that page" : "those pages"} before it can be deleted.</TooltipContent>
                    </Tooltip>
                  ) : null}
                </div>
                <div className={`flex flex-col ${compact ? "gap-1 p-2" : "gap-1.5 p-3"}`}>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Pill status={x.status} />
                    <FileTypeBadge name={x.name} />
                    {!compact && noAlt.includes(x.id) && <Badge variant="outline" className="bdl-badge-warning ms-auto shrink-0 font-normal" title={`Missing: ${gaps.join(", ")}`}>Needs alt</Badge>}
                    {compact && noAlt.includes(x.id) && <TriangleAlert className="ms-auto size-3.5 shrink-0 text-warn" aria-label={`Missing: ${gaps.join(", ")}`} />}
                  </div>
                  <button type="button" onClick={() => setSel(x.id)} title={x.name} className={`block w-full cursor-pointer truncate text-start font-medium hover:underline focus-visible:underline focus-visible:outline-none ${compact ? "text-xs" : "text-sm"}`}>{x.name}</button>
                  <p className="truncate text-xs text-ink-3" title={`${x.name} · ${x.size} · ${x.folder}`}>
                    <span className="tabular-nums">{x.size}</span>{!compact && x.folder !== folder ? ` · ${x.folder}` : ""}
                  </p>
                  {!compact && <p className="truncate text-xs text-ink-3" title={x.status === "published" && x.publishedAt ? `Published ${ukDateTime(x.publishedAt)}${x.publishedBy ? ` by ${who(x.publishedBy)}` : ""}` : "Not published"}>{x.status === "published" && x.publishedAt ? <>Published {ukDateTime(x.publishedAt)}{x.publishedBy ? ` · ${who(x.publishedBy)}` : ""}</> : "Not published"}</p>}
                  {!compact && x.updatedAt && <p className="truncate text-xs text-ink-3">Updated {ukDateTime(x.updatedAt)}{x.updatedBy ? ` · ${who(x.updatedBy)}` : ""}</p>}
                </div>
              </div>
            ); })
              : <div className="col-span-full p-10 text-center text-ink-3 border border-dashed border-line-2 rounded-lg">No files here yet.{canEdit && " Upload some or drag them in."}</div>}
              {list.length > shown.length && <div className="col-span-full flex items-center justify-center gap-3 py-4 text-xs text-ink-3">Showing {shown.length} of {list.length}<button className="btn btn-sm btn-secondary" onClick={() => setLimit(limit + PAGE)}>Show more</button></div>}</div>}

        </div>
        {picked.size > 0 && (
          <div className="sticky bottom-2 z-20 mx-auto mt-4 flex w-fit max-w-full flex-wrap items-center justify-center gap-2 bg-foreground px-4 py-2.5 text-sm text-background shadow-xl">
            <b className="whitespace-nowrap">{picked.size} selected</b>
            <button type="button" className="btn btn-sm cursor-pointer border border-background/30 bg-transparent text-background hover:bg-background/10" disabled={!!busy} onClick={() => void delPicked()}>Delete</button>
            <button type="button" className="btn btn-sm cursor-pointer border border-transparent bg-transparent text-background/75 hover:text-background" onClick={() => setPicked(new Set())}>Clear</button>
          </div>
        )}
        </div>
      </div>

      {/* One surface at a time: opening the details drawer closes the preview, as the mock's
          `handOff` does, rather than stacking a drawer on top of an open modal. */}
      {a && !details && (
        <Dialog open onOpenChange={(open) => { if (!open) setSel(null); }}>
          <DialogContent className="gap-0 overflow-hidden p-0 sm:max-w-5xl">
            <DialogTitle className="sr-only">{a.name}</DialogTitle>
            <div className="grid max-h-[85svh] lg:grid-cols-[minmax(0,1fr)_18rem]">
              <div className="relative flex min-h-[18rem] items-center justify-center bg-neutral-950 lg:min-h-[28rem]">
                {srcOf(a)
                  ? <img src={srcOf(a)} alt={a.name} className="max-h-[85svh] w-full object-contain lg:max-h-[70svh]" />
                  : <Thumb a={a} badge={false} className="size-40" />}
              </div>
              {/* The preview column, after the mock's `asset-preview-dialog.svelte`: the name, where
                  it is in its life, and the half-dozen facts you came to check. Everything else —
                  the alt-text form, the pages that use it, and every action — is one click away in
                  the details drawer, which opens read-only and turns into the form on Edit. It used
                  to all live here: a second copy of the picture already on the stage, the whole
                  accessibility form, the usage list and five controls, in 288px. */}
              <div className="flex min-h-0 flex-col border-line lg:border-s">
                <div className="border-b border-line px-5 py-4 pe-12">
                  <h2 className="truncate text-base font-medium" title={a.name}>{a.name}</h2>
                  <div className="mt-1.5 flex items-center gap-2">
                    {a.status === "published"
                      ? <span className="inline-flex items-center gap-1.5 text-xs font-medium text-good"><i className="h-2 w-2 rounded-full bg-good" />Published</span>
                      : <span className="inline-flex items-center gap-1.5 text-xs font-medium text-warn"><i className="h-2 w-2 rounded-full bg-warn" />Not published</span>}
                    <span className="truncate text-xs text-ink-3" title={a.id}>{a.id}</span>
                  </div>
                </div>
                <dl className="grid flex-1 grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 overflow-y-auto px-5 py-4 text-sm [&_dd]:m-0 [&_dd]:min-w-0 [&_dd]:truncate [&_dt]:text-ink-3">
                  <dt>Type</dt><dd>{TYPE_LABEL[a.type] ?? "FILE"}</dd>
                  <dt>Size</dt><dd className="tabular-nums">{a.size}</dd>
                  {a.width && a.height ? <><dt>Dimensions</dt><dd className="tabular-nums">{a.width} × {a.height} px</dd></> : null}
                  <dt>Folder</dt><dd>{details === "edit" && canEdit ? <span className="bdl-select inline-block w-[180px]"><select className="bdl-field" value={a.folder} disabled={!!busy} onChange={(e) => move(e.target.value)} aria-label="Move to folder">{folders.map((f) => <option key={f} value={f}>{f}</option>)}</select></span> : a.folder}</dd>
                  {a.uploadedBy && <><dt>Uploaded by</dt><dd><PersonLink id={a.uploadedBy} name={who(a.uploadedBy)} /></dd></>}
                  {a.uploaded && <><dt>Uploaded</dt><dd>{when(a.uploaded)}</dd></>}
                  {a.status === "published" && a.publishedBy && <><dt>Published by</dt><dd><PersonLink id={a.publishedBy} name={who(a.publishedBy)} /></dd></>}
                  {a.status === "published" && a.publishedAt && <><dt>Published on</dt><dd>{ukDateTime(a.publishedAt)}</dd></>}
                  {a.updatedAt && <><dt>Updated on</dt><dd className="flex items-center gap-1">{ukDateTime(a.updatedAt)}{a.updatedBy && <> · <PersonLink id={a.updatedBy} name={who(a.updatedBy)} /></>}</dd></>}
                </dl>
                {!!used.length && <p className="flex items-start gap-2 border-t border-line bg-surface-2/40 px-5 py-3 text-xs text-ink-3">
                  <Lock className="mt-0.5 size-3.5 flex-none" aria-hidden />Used on {used.length} page{used.length === 1 ? "" : "s"}, so it cannot be deleted.</p>}
                <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
                  <button type="button" className="btn btn-sm btn-secondary" onClick={() => { setDetails("view"); }}>Details</button>
                  <button type="button" className="btn btn-sm btn-primary" onClick={() => { setDetails("edit"); }}>Edit</button>
                </div>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}

      {/* Details, in a right-hand drawer — the mock's `asset-details-dialog.svelte`, which is a Sheet
          for the same reason every edit form in that app is: the file stays on screen behind it, and
          one drawer serves both reading and editing instead of a second modal stacking on the first.
          `view` shows the full record; `edit` turns the same drawer into the forms and the actions. */}
      {a && (
        <Sheet open={!!details} onOpenChange={(open) => { if (!open) { setDetails(null); setSel(null); } }}>
          <SheetContent side="right" className="flex w-[min(28rem,100vw)] flex-col gap-0 p-0 sm:max-w-none">
            <SheetHeader className="gap-1.5 border-b border-line px-5 py-4 pe-12 text-left">
              <SheetTitle className="truncate text-base font-medium" title={a.name}>{a.name}</SheetTitle>
              <SheetDescription className="text-xs text-ink-3">{details === "edit" ? "Change the file, where it lives and how it is described." : "Everything recorded about this file."}</SheetDescription>
            </SheetHeader>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm [&_dd]:m-0 [&_dd]:min-w-0 [&_dd]:break-all [&_dt]:text-ink-3">
                <dt>File</dt><dd>{a.name}</dd>
                <dt>Id</dt><dd className="font-mono text-xs">{a.id}</dd>
                <dt>Path</dt><dd className="font-mono text-xs">{a.path}</dd>
                <dt>Type</dt><dd>{TYPE_LABEL[a.type] ?? "FILE"}</dd>
                <dt>Size</dt><dd className="tabular-nums">{a.size}</dd>
                {a.width && a.height ? <><dt>Dimensions</dt><dd className="tabular-nums">{a.width} × {a.height} px</dd></> : null}
                <dt>Folder</dt><dd>{a.folder}</dd>
                <dt>Status</dt><dd>{a.status === "published" && a.approval?.state === "waiting" && a.approval.kind === "unpublish" ? <>Live · waiting for approval to go offline</> : a.status === "published" ? <>Published{a.publishedAt ? ` ${when(a.publishedAt)}` : ""}{a.publishedBy ? ` by ${who(a.publishedBy)}` : ""}</> : a.archived ? "Archived" : a.approval?.state === "waiting" ? "Waiting for approval" : "Not published"}</dd>
                {a.uploadedBy && <><dt>Uploaded by</dt><dd><PersonLink id={a.uploadedBy} name={who(a.uploadedBy)} /></dd></>}
                {a.uploaded && <><dt>Uploaded</dt><dd>{when(a.uploaded)}</dd></>}
                {a.updatedAt && <><dt>Updated on</dt><dd className="flex items-center gap-1">{ukDateTime(a.updatedAt)}{a.updatedBy && <> · <PersonLink id={a.updatedBy} name={who(a.updatedBy)} /></>}</dd></>}
              </dl>
              {details === "edit" && <div className="mt-4 border-t border-line pt-4">
                <A11yPanel key={`${a.id}:${JSON.stringify(a.a11y ?? {})}`} asset={a} locales={locales} canEdit={canEdit} busy={busy === "a11y"} onSave={saveA11y} />
              </div>}
              <div className="mt-4 border-t border-line pt-4">
                <UsedOnPages key={a.id} used={used} hrefOf={(p) => `${base}/page${p.replace(root, "")}`} />
              </div>
            </div>
            {a.approval && !a.archived && <div className="border-t border-line px-5 py-3"><ApprovalBox asset={a} meId={user.id} isAdmin={user.role === "admin"} names={who} busy={!!busy}
              onApprove={() => { const x = a; run("approve", async () => { await ucpApi.assetApproval(marketId, x.id, { action: "approve" }); say(`Approved ${x.name} · ${who(x.approval?.by)} is told`); }); }}
              onReject={(reason) => { const x = a; run("approve", async () => { await ucpApi.assetApproval(marketId, x.id, { action: "reject", reason }); say(`Sent ${x.name} back`); }); }}
              onWithdraw={() => { const x = a; run("approve", async () => { await ucpApi.assetApproval(marketId, x.id, { action: "withdraw" }); say("Request withdrawn"); }); }} /></div>}
            <div className="flex flex-wrap items-center justify-end gap-1.5 border-t border-line px-5 py-3">
              {/* More ▾ holds the rest; one main action, by status */}
              <span className="me-auto"><MoreMenu items={[
                { label: "Copy id", onClick: () => void copyId() },
                ...(canEdit && !a.archived ? [{ label: busy === "replace" ? "Replacing…" : "Replace file", onClick: () => replRef.current?.click() }, { label: "Edit details", onClick: () => setDetails("edit") }] : []),
                ...(canEdit ? [{ label: a.archived ? "Restore" : "Delete…", sep: true, danger: !a.archived, disabled: a.status === "published", title: a.status === "published" ? "Unpublish it first" : undefined,
                  onClick: () => { if (a.archived) { const x = a; run("archive", async () => { await ucpApi.archiveAsset(marketId, x.id, false); say(`Restored ${x.name}`); }); } else setFlow("delete"); } }] : []),
              ]} /></span>
              {a.archived ? null
                : a.approval?.state === "waiting" ? <span className="text-xs text-ink-3">Waiting for {a.approval.approver.name}</span>
                : a.status === "published" ? (canEdit && <UnpublishMenu canNow={canPublish} busy={!!busy} onApproval={() => setFlow("unpublish")} onNow={() => setFlow("unpublish-now")} />)
                : a.approval?.state === "approved" && (a.approval.by === user.id || canPublish) ? <button className="btn btn-sm btn-primary" disabled={!!busy} onClick={() => { const x = a; run("publish", async () => { await ucpApi.publishAssets(marketId, [x.id]); say(`Published ${x.name}`); }); }}>{busy === "publish" ? "Publishing…" : "Publish now"}</button>
                : canEdit && <PublishMenu canPublish={canPublish} busy={!!busy} onApproval={() => setFlow("approval")} onQuick={() => setFlow("quick")} />}
            </div>
          </SheetContent>
        </Sheet>
      )}

      {a && flow === "approval" && <RequestApprovalDialog marketId={marketId} asset={a} onClose={() => setFlow(null)} onDone={(x) => { setFlow(null); say(`Asked ${x.approval?.approver.name} to approve ${x.name}`); router.refresh(); }} />}
      {a && flow === "quick" && <AssetQuickPublishDialog marketId={marketId} asset={a} onClose={() => setFlow(null)} onDone={() => { setFlow(null); say(`Published ${a.name} · approval skipped`); router.refresh(); }} />}
      {a && (flow === "unpublish" || flow === "unpublish-now") && <AssetUnpublishDialog marketId={marketId} asset={a} used={used} mode={flow === "unpublish" ? "approval" : "now"} onClose={() => setFlow(null)} onDone={(asked) => { setFlow(null); say(asked ? `Asked ${asked} to approve taking ${a.name} offline` : `Unpublished ${a.name}`); router.refresh(); }} />}
      {a && flow === "delete" && <AssetDeleteDialog asset={a} used={used.length} onClose={() => setFlow(null)}
        onArchive={async () => { await ucpApi.archiveAsset(marketId, a.id, true); setFlow(null); setSel(null); say(`Archived ${a.name}`); router.refresh(); }}
        onDelete={async () => { await repoApi.deleteNode(a.path, { text: `deleted ${a.name}`, target: "assets" }); setFlow(null); setSel(null); say(`Deleted ${a.name}`); router.refresh(); }} />}
      {newFolder && canEdit && <NewFolderDialog subtitle={folder && !view ? <>A subfolder of <b>{folder.split("/").join(" / ")}</b>. Files you upload into it stay together.</> : "Files you upload into it stay together in the library."} placeholder="e.g. Spring campaign"
        where={<span className="text-ink-3">{marketName} assets library{folder && !view ? ` / ${folder.split("/").join(" / ")}` : ""}</span>}
        preview={(name) => <>/content/dam/{marketId}/{folder && !view ? `${folder}/` : ""}{name || "…"}</>}
        onClose={() => setNewFolder(false)}
        onSubmit={async (raw) => { const name = raw.trim().replace(/[/:[\]|*]/g, "-"); const path = folder && !view ? `${folder}/${name}` : name; await repoApi.createNode(`/content/dam/${marketId}/${path}`, "sling:Folder", { "jcr:title": name }, { text: `created asset folder ${path}`, target: "assets" }); setNewFolder(false); say(`Created folder ${name}`); go(`?folder=${encodeURIComponent(path)}`); }} />}
      {toast && <div className="fixed bottom-6 left-1/2 -translate-x-1/2 bg-foreground text-background px-4 py-2.5 rounded-lg text-sm z-50">{toast}</div>}
    </div>
  );
}
