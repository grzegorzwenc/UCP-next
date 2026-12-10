import "server-only";
import { repo } from "@/lib/repo";
import type { RepoNode, PageSummary, NodeProps } from "@/lib/repo";
import { PATHS } from "@/lib/ucp/paths";
import type { Asset, AssetApproval, AssetType, UnpublishRequest, AuditEvent, AuditType, Bindings, Entity, EntityValues, FormDef, Model, ModelField, ModelVersion, Notification, Perms, ReviewerOption, Role, Task, TaskKind, Template, User } from "@/lib/ucp/types";
import type { ResolvedEntities } from "@/lib/ucp/tokens";
import { bindingsOf } from "@/lib/ucp/tokens";
import { byOrder, sharedFields } from "@/lib/ucp/schema";
import { RepoError } from "@/lib/repo";
import { ME, REVIEW_GROUPS, SEED_USERS } from "@/lib/ucp/seed";
import { allPages } from "@/lib/server/pages";
import { FORMS_FOLDER, isFormTemplate } from "@/lib/blocks/registry";
import { sessionUserId } from "@/lib/server/session";
import { can } from "@/lib/ucp/perms";
import { BUILT_IN_PATTERNS, type DesignPattern, type PatternPart } from "@/lib/blocks/patterns";
import { BLOCK_BY_TYPE } from "@/lib/blocks/registry";
import { market as marketOf, MARKETS } from "@/lib/markets";
import { jiraLabel } from "@/lib/ucp/jira";

/**
 * Domain services over the repository port. Each object is one JCR node; these helpers only map properties.
 * Reads return [] when the backend has no such subtree (e.g. ContentLIBRE), so pages degrade instead of failing.
 */
const kids = async (path: string, depth = 1): Promise<RepoNode[]> => { try { const n = await repo().getNode(path, depth); return (n?.children ?? []).filter((c) => c.name !== "jcr:content"); } catch { return []; } };
const str = (v: unknown, d = "") => (v === undefined || v === null ? d : String(v));
const num = (v: unknown) => (typeof v === "number" ? v : v === undefined || v === null || v === "" ? undefined : Number(v));
const json = <T,>(v: unknown, d: T): T => { if (typeof v !== "string") return (v as T) ?? d; try { return JSON.parse(v) as T; } catch { return d; } };
export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9.]+/g, "-").replace(/^-|-$/g, "");

/* ---------------- assets (/content/dam/<market>/<folder>/<file>) ---------------- */
const toAsset = (n: RepoNode): Asset => ({ a11y: n.properties["ucp:a11y"] !== undefined ? json<Asset["a11y"]>(n.properties["ucp:a11y"], {}) : undefined, id: str(n.properties["ucp:id"], n.name), path: n.path, name: str(n.properties["jcr:title"], n.name), type: (str(n.properties["dam:type"], "file") as AssetType), size: str(n.properties["dam:size"]), folder: str(n.properties["dam:folder"], n.path.split("/").slice(-2, -1)[0]), width: num(n.properties["dam:width"]), height: num(n.properties["dam:height"]), data: n.properties["ucp:data"] as string | undefined, uploaded: str(n.properties["jcr:created"]) || undefined, uploadedBy: str(n.properties["jcr:createdBy"]) || undefined,
  /* files from before publishing existed count as live; new uploads start as drafts */ status: str(n.properties["ucp:status"]) === "draft" ? "draft" : "published", /* files live from before publishing existed went live when they were uploaded */
  publishedAt: str(n.properties["ucp:publishedAt"]) || (str(n.properties["ucp:status"]) ? undefined : str(n.properties["jcr:created"]) || undefined), publishedBy: str(n.properties["ucp:publishedBy"]) || (str(n.properties["ucp:status"]) ? undefined : str(n.properties["jcr:createdBy"]) || undefined), approval: n.properties["ucp:approval"] ? json<AssetApproval | undefined>(n.properties["ucp:approval"], undefined) : undefined, archived: n.properties["ucp:archived"] === true || n.properties["ucp:archived"] === "true" || undefined, updatedAt: str(n.properties["jcr:lastModified"]) || str(n.properties["jcr:created"]) || undefined, updatedBy: str(n.properties["jcr:lastModifiedBy"]) || str(n.properties["jcr:createdBy"]) || undefined });
/** Folders nest (`Campaigns/Spring 2026/Hero`): an asset's `folder` is its folder path under the market's DAM root. */
const DAM_DEPTH = 8;
const walkDam = (nodes: RepoNode[], at: string, out: { folders: string[]; assets: Asset[] }) => {
  for (const n of nodes) {
    if (n.primaryType === "dam:Asset") { if (at) out.assets.push({ ...toAsset(n), folder: at }); continue; }
    if (n.name === "jcr:content" || n.primaryType === "nt:file") continue;
    const rel = at ? `${at}/${n.name}` : n.name; out.folders.push(rel); walkDam(n.children ?? [], rel, out);
  }
  return out;
};
const damTree = async (marketId: string) => walkDam(await kids(PATHS.dam(marketId), DAM_DEPTH), "", { folders: [], assets: [] });
export async function listAssets(marketId: string): Promise<Asset[]> { return (await damTree(marketId)).assets; }
export async function assetFolders(marketId: string): Promise<string[]> { return (await damTree(marketId)).folders; }
/** A safe folder path from user input or a dropped directory: no empty, "." or ".." segments, at most DAM_DEPTH - 1 deep. */
export const cleanFolder = (f: string) => f.split("/").map((x) => x.trim().replace(/[:[\]|*]/g, "-")).filter((x) => x && x !== "." && x !== "..").slice(0, DAM_DEPTH - 1).join("/");
export async function createAsset(marketId: string, a: { name: string; type: AssetType; size: string; folder: string; width?: number; height?: number; data?: string; by: string }): Promise<Asset> {
  const folder = cleanFolder(a.folder) || "Uploads"; let folderPath = PATHS.dam(marketId);
  for (const seg of folder.split("/")) { folderPath += `/${seg}`; if (!(await repo().getNode(folderPath, 0))) await repo().createNode(folderPath, "sling:Folder", { "jcr:title": seg }); }
  let name = a.name; let i = 1; while (await repo().getNode(`${folderPath}/${name}`, 0)) { const m = a.name.match(/^(.*?)(\.[^.]+)?$/); name = `${m![1]}-${++i}${m![2] ?? ""}`; }
  const id = slug(name.replace(/\.[^.]+$/, "")) + "-" + Math.random().toString(36).slice(2, 6);
  const n = await repo().createNode(`${folderPath}/${name}`, "dam:Asset", { "jcr:title": name, "ucp:id": id, "dam:type": a.type, "dam:size": a.size, "dam:width": a.width, "dam:height": a.height, "dam:folder": folder, "ucp:data": a.data, "jcr:createdBy": a.by, "ucp:status": "draft" });
  return toAsset(n);
}
export async function assetUsage(marketId: string, all?: PageSummary[]): Promise<Record<string, PageSummary[]>> {
  // Which pages reference which asset id. Reads full pages; fine for the mock, paged on real backends.
  const pages = (all ?? await allPages(PATHS.content(marketId))).filter((p) => !p.isFolder); const out: Record<string, PageSummary[]> = {};
  for (const p of pages) { const v = await repo().getPage(p.path).catch(() => undefined); for (const c of v?.components ?? []) for (const [k, val] of Object.entries(c.props)) if ((k === "image" || k.endsWith("Image")) && typeof val === "string" && val) (out[val] ??= []).push(p); }
  return out;
}

/** Publish files (images, PDFs…) so pages that use them can go live. */
export async function publishAssets(marketId: string, ids: string[], u: User): Promise<Asset[]> {
  const all = await listAssets(marketId); const now = new Date().toISOString(); const done: Asset[] = [];
  for (const a of all.filter((x) => ids.includes(x.id) && x.status !== "published")) { await repo().setProps(a.path, { "ucp:status": "published", "ucp:publishedAt": now, "ucp:publishedBy": u.id }); done.push({ ...a, status: "published", publishedAt: now, publishedBy: u.id }); await logEvent(marketId, { type: "publishing", who: u.id, text: `published the file ${a.name}`, target: "assets" }); }
  return done;
}
/* ---------------- asset workflow: publish with approval, quick publish, unpublish, archive ----------------
   Publish with approval: the uploader names one person or a group; one of them approves; the
   uploader is told and clicks Publish now (no Publish button while it waits). Quick publish is the
   same as for pages: publishers only, a note, marked in the Audit log. A live file cannot be deleted
   until it is unpublished; Delete offers Archive (restorable) or Delete for good. */
const assetById = async (marketId: string, id: string) => { const a = (await listAssets(marketId)).find((x) => x.id === id); if (!a) throw new RepoError(404, "File not found", id); return a; };
export async function requestAssetApproval(marketId: string, id: string, approver: AssetApproval["approver"], note: string, u: User, kind: "publish" | "unpublish" = "publish"): Promise<Asset> {
  const a = await assetById(marketId, id); if (kind === "publish" && a.status === "published") throw new RepoError(409, "Already live", id);
  if (kind === "unpublish" && a.status !== "published") throw new RepoError(409, "Not live", id); if (kind === "unpublish" && !note.trim()) throw new RepoError(400, "Say why it goes offline");
  if (!approver?.name || !approver.members?.length) throw new RepoError(400, "Choose who approves it");
  const ap: AssetApproval = { kind, state: "waiting", approver: { kind: approver.kind === "group" ? "group" : "person", name: approver.name, id: approver.id, members: approver.members }, by: u.id, at: new Date().toISOString(), note: note.trim() || undefined };
  await repo().setProps(a.path, { "ucp:approval": JSON.stringify(ap) });
  await logEvent(marketId, { type: "publishing", who: u.id, text: kind === "unpublish" ? `asked ${ap.approver.name} to approve taking the file ${a.name} offline · ${ap.note}` : `asked ${ap.approver.name} to approve the file ${a.name}`, target: "assets" });
  return { ...a, approval: ap };
}
export async function decideAssetApproval(marketId: string, id: string, decision: "approve" | "reject" | "withdraw", reason: string, u: User): Promise<Asset> {
  const a = await assetById(marketId, id); const ap = a.approval; if (!ap || ap.state !== "waiting") throw new RepoError(409, "Nothing is waiting for approval", id);
  if (decision === "withdraw") { if (ap.by !== u.id && u.role !== "admin") throw new RepoError(403, "Only the person who asked can withdraw it"); await repo().setProps(a.path, { "ucp:approval": null }); await logEvent(marketId, { type: "publishing", who: u.id, text: `withdrew the approval request for ${a.name}`, target: "assets" }); return { ...a, approval: undefined }; }
  if (!(u.role === "admin" || ap.approver.members.includes(u.id))) throw new RepoError(403, `Waiting for ${ap.approver.name}`);
  if (decision === "reject" && !reason.trim()) throw new RepoError(400, "Say why");
  if (decision === "approve" && ap.kind === "unpublish") {
    await repo().setProps(a.path, { "ucp:status": "draft", "ucp:publishedAt": null, "ucp:publishedBy": null, "ucp:approval": null });
    await logEvent(marketId, { type: "publishing", who: u.id, text: `approved taking the file ${a.name} offline · ${ap.note ?? ""}`, target: "assets" });
    return { ...a, status: "draft", publishedAt: undefined, publishedBy: undefined, approval: undefined };
  }
  const next: AssetApproval = { ...ap, state: decision === "approve" ? "approved" : "rejected", decidedBy: u.id, decidedAt: new Date().toISOString(), reason: reason.trim() || undefined };
  await repo().setProps(a.path, { "ucp:approval": JSON.stringify(next) });
  await logEvent(marketId, { type: "publishing", who: u.id, text: decision === "approve" ? `approved the file ${a.name} · ${await userName(ap.by)} can publish it` : `did not approve ${ap.kind === "unpublish" ? "taking offline " : ""}the file ${a.name}: ${reason.trim()}`, target: "assets" });
  return { ...a, approval: next };
}
export async function clearAssetApproval(path: string) { await repo().setProps(path, { "ucp:approval": null }); }
/** Who may put this file live now: publishers, or the person whose request was approved. */
export const mayPublishAsset = (a: Asset, u: User, root: string) => can(u, "publish", root, root) || (a.approval?.state === "approved" && a.approval.by === u.id);
export async function quickPublishAsset(marketId: string, id: string, note: string, u: User): Promise<Asset[]> {
  const mk = marketOf(marketId); if (!can(u, "publish", mk.root, mk.root)) throw new RepoError(403, "Quick publish is for publishers"); if (!note.trim()) throw new RepoError(400, "Say what changed");
  const a = await assetById(marketId, id); const out = await publishAssets(marketId, [id], u);
  await repo().setProps(a.path, { "ucp:approval": null }); await logEvent(marketId, { type: "publishing", who: u.id, text: `quick published the file ${a.name} · approval skipped · ${note.trim()}`, target: "assets" });
  return out;
}
export async function unpublishAsset(marketId: string, id: string, reason: string, u: User): Promise<Asset> {
  const mk = marketOf(marketId); if (!can(u, "publish", mk.root, mk.root)) throw new RepoError(403, "You don't have Publish"); if (!reason.trim()) throw new RepoError(400, "Say why it goes offline");
  const a = await assetById(marketId, id); if (a.status !== "published") throw new RepoError(409, "Not live", id);
  await repo().setProps(a.path, { "ucp:status": "draft", "ucp:publishedAt": null, "ucp:publishedBy": null, "ucp:approval": null });
  await logEvent(marketId, { type: "publishing", who: u.id, text: `unpublished the file ${a.name} · ${reason.trim()} · approval skipped`, target: "assets" });
  return { ...a, status: "draft", publishedAt: undefined, publishedBy: undefined, approval: undefined };
}
export async function archiveAsset(marketId: string, id: string, archived: boolean, u: User): Promise<void> {
  const a = await assetById(marketId, id); if (archived && a.status === "published") throw new RepoError(409, "Unpublish it first", id);
  await repo().setProps(a.path, { "ucp:archived": archived ? true : null });
  await logEvent(marketId, { type: "content", who: u.id, text: `${archived ? "archived" : "restored"} the file ${a.name}`, target: "assets" });
}
/** Who can be asked to approve a file: the review groups and people who review or publish. */
export async function assetApprovers(marketId: string): Promise<{ groups: { name: string; members: { id: string; name: string }[] }[]; people: { id: string; name: string; team?: string }[] }> {
  const root = marketOf(marketId).root; const users = await listUsers(); const ok = users.filter((x) => can(x, "review", root, root) || can(x, "publish", root, root));
  return { groups: REVIEW_GROUPS.map((g) => ({ name: g.name, members: g.members.map((id) => users.find((x) => x.id === id)).filter((x): x is User => !!x).map((x) => ({ id: x.id, name: x.name })) })).filter((g) => g.members.length), people: ok.map((x) => ({ id: x.id, name: x.name, team: x.team })) };
}
/** Files waiting for this person's approval (My tasks shows them next to pages). */
export async function assetApprovalTasks(marketId: string, u: User): Promise<(Asset & { byName: string })[]> {
  const all = (await listAssets(marketId)).filter((a) => a.approval?.state === "waiting" && !a.archived && (u.role === "admin" || a.approval.approver.members.includes(u.id) || a.approval.by === u.id));
  return Promise.all(all.map(async (a) => ({ ...a, byName: await userName(a.approval!.by) })));
}
/** The files a page uses (image fields hold asset ids). */
/** Every file a page points at: an image field holding its id, or any text, link or button that mentions its id, file name or address (PDFs linked from the copy). */
const filesIn = (components: { props: Record<string, unknown> }[], assets: Asset[]) => {
  const texts = components.flatMap((c) => Object.values(c.props).map((v) => (typeof v === "string" ? v : v && typeof v === "object" ? JSON.stringify(v) : ""))).filter(Boolean);
  return assets.filter((a) => texts.some((t) => t === a.id || t.includes(`/assets/${a.id}`) || t.includes(a.name) || (a.path && t.includes(a.path)))).map((a) => a.id);
};
export type FileRef = { id: string; path?: string; name: string; type: string; status: "draft" | "published"; publishedAt?: string; onlyHere?: boolean; size?: string; folder?: string; /** small preview (images only) */ thumb?: string };
/** Files used by these pages, with whether they are live yet (for the Publish dialog). */
export async function filesForPublish(marketId: string, paths: string[]): Promise<FileRef[]> {
  const assets = await listAssets(marketId); const ids = new Set<string>();
  for (const p of paths) { const v = await repo().getPage(p).catch(() => undefined); for (const id of filesIn(v?.components ?? [], assets)) ids.add(id); }
  return assets.filter((a) => ids.has(a.id)).map((a) => ({ id: a.id, name: a.name, type: a.type, status: a.status, publishedAt: a.publishedAt, size: a.size, folder: a.folder, thumb: a.type === "image" && a.data && a.data.length < 300_000 ? a.data : undefined }));
}
/**
 * What depends on these pages before a move or delete: other pages that link to them (their links would break or need
 * updating), and the files they use, marked when no other page uses them (those can go with a delete).
 */
export type PageRefs = { path: string; title: string; linkedFrom: { path: string; title: string }[]; files: FileRef[]; entities: { path: string; title: string; usedElsewhere: number }[] };
export async function pageReferences(marketId: string, paths: string[]): Promise<PageRefs[]> {
  const mk = marketOf(marketId); const all = (await allPages(mk.root)).filter((p) => !p.isFolder); const assets = await listAssets(marketId);
  const full = new Map<string, { title: string; components: { props: Record<string, unknown> }[]; bindings: string[] }>();
  for (const p of all) { const v = await repo().getPage(p.path).catch(() => undefined); if (v) full.set(p.path, { title: v.title, components: v.components ?? [], bindings: Object.values(bindingsOf(v.meta)) }); }
  /* a folder stands for every page inside it */
  const targets = [...new Set(paths.flatMap((p) => (full.has(p) ? [p] : [...full.keys()].filter((q) => q.startsWith(p + "/")))))];
  const inScope = (q: string) => targets.includes(q);
  const routeOf = (p: string) => p.slice(mk.root.length) || "/";
  const links = (comps: { props: Record<string, unknown> }[], route: string) => comps.some((c) => Object.values(c.props).some((v) => typeof v === "string" && (v === route || v.startsWith(route + "#") || v.startsWith(route + "?") || v.endsWith(mk.domain + route))));
  const entTitle = new Map<string, string>(); for (const e of await listEntities(marketId).catch(() => [])) entTitle.set(e.path, e.title);
  return targets.map((p) => {
    const route = routeOf(p); const mine = full.get(p)!;
    const linkedFrom = [...full.entries()].filter(([q, v]) => !inScope(q) && links(v.components, route)).map(([q, v]) => ({ path: q, title: v.title }));
    const files = filesIn(mine.components, assets).map((id) => assets.find((a) => a.id === id)).filter((a): a is Asset => !!a).map((a) => ({ id: a.id, path: a.path, name: a.name, type: a.type, status: a.status, publishedAt: a.publishedAt,
      onlyHere: ![...full.entries()].some(([q, v]) => !inScope(q) && filesIn(v.components, assets).includes(a.id)) }));
    const entities = [...new Set(mine.bindings)].map((e) => ({ path: e, title: entTitle.get(e) ?? e.split("/").pop() ?? e, usedElsewhere: [...full.entries()].filter(([q, v]) => !inScope(q) && v.bindings.includes(e)).length }));
    return { path: p, title: mine.title, linkedFrom, files, entities };
  });
}
/** After a move: point links on these pages from the old address to the new one. */
export async function relinkPages(marketId: string, from: string, to: string, pages: string[]): Promise<number> {
  const mk = marketOf(marketId); const a = from.slice(mk.root.length) || "/", b = to.slice(mk.root.length) || "/"; let n = 0;
  for (const p of pages) { const v = await repo().getPage(p).catch(() => undefined); if (!v) continue;
    const next = v.components.map((c) => ({ ...c, props: Object.fromEntries(Object.entries(c.props).map(([k, val]) => [k, typeof val === "string" && (val === a || val.startsWith(a + "/") || val.startsWith(a + "#") || val.startsWith(a + "?")) ? b + val.slice(a.length) : typeof val === "string" && val.endsWith(mk.domain + a) ? val.slice(0, -a.length) + b : val])) }));
    if (JSON.stringify(next) !== JSON.stringify(v.components)) { await repo().saveComponents(p, next); n++; } }
  return n;
}

/* ---------------- users (/home/users/<id>) ---------------- */
const toUser = (n: RepoNode): User => ({ id: n.name, path: n.path, name: str(n.properties["ucp:name"], n.name), email: str(n.properties["profile/email"]), role: (str(n.properties["ucp:role"], "viewer") as Role), team: str(n.properties["ucp:team"]), perms: json<Perms>(n.properties["ucp:perms"], {}) });
export async function listUsers(): Promise<User[]> { const u = await kids(PATHS.users, 1); return u.length ? u.map(toUser) : SEED_USERS.map((x) => ({ ...x, path: `${PATHS.users}/${x.id}` })); }
export async function getUser(id: string): Promise<User | undefined> { return (await listUsers()).find((u) => u.id === id); }
/** A person's e-mail (people outside the seeded directory get the usual firstname.lastname@hsbc.com). */
export async function userEmail(id: string): Promise<string> { if (!id || id === "system") return ""; if (id.startsWith("guest:")) return id.slice(6); /* business reviewers without UCP (review link) */ return (await getUser(id))?.email || `${id}@hsbc.com`; }
export async function userName(id: string): Promise<string> { if (id === "system") return "System"; const u = await getUser(id); return u?.name ?? id.split(".").map((s) => s[0]?.toUpperCase() + s.slice(1)).join(" "); }
export async function me(): Promise<User> { const id = (await sessionUserId()) ?? (await repo().identity().catch(() => ({ id: ME }))).id; return (await getUser(id)) ?? { id, path: `${PATHS.users}/${id}`, name: await userName(id), email: "", role: "author", team: "", perms: { root: { read: true } } }; }

/* ---------------- models (/conf/hsbc/models/<id>) + block types from the registry ---------------- */
const toModel = (n: RepoNode): Model => { const fields = json<ModelField[]>(n.properties["ucp:fields"], []); const pub = n.properties["ucp:publishedFields"] !== undefined ? json<ModelField[]>(n.properties["ucp:publishedFields"], []) : undefined; const pv = num(n.properties["ucp:publishedVersion"]);
  return { id: n.name, path: n.path, name: str(n.properties["jcr:title"], n.name), displayName: str(n.properties["ucp:displayName"]) || undefined, description: str(n.properties["jcr:description"]) || undefined, icon: str(n.properties["ucp:icon"]) || undefined, group: str(n.properties["ucp:group"], "Core"), source: str(n.properties["ucp:source"], "Core"), status: (str(n.properties["ucp:status"]) as Model["status"]) || (pv ? "published" : "draft"), version: num(n.properties["ucp:version"]) ?? 1, publishedVersion: pv, fields, publishedFields: pub, lastModified: str(n.properties["cq:lastModified"]) || str(n.properties["jcr:created"]) || undefined, lastModifiedBy: str(n.properties["cq:lastModifiedBy"]) || undefined, order: num(n.properties["ucp:order"]) }; };
/** Content models: the few core models authors build content from. Page blocks are defined by the block registry, not listed here. */
export async function listModels(): Promise<Model[]> { const m = await kids(PATHS.models, 1); return m.map(toModel); }
export async function getModel(id: string): Promise<Model | undefined> { return (await listModels()).find((m) => m.id === id); }

/** Which pages use a model. Block types: pages whose components include that block. Core models: derived from the blocks that carry that content. */
export async function modelUsage(marketId: string, all?: PageSummary[]): Promise<Record<string, PageSummary[]>> {
  const pages = (all ?? await allPages(PATHS.content(marketId))).filter((p) => !p.isFolder); const out: Record<string, PageSummary[]> = {};
  const add = (id: string, p: PageSummary) => { (out[id] ??= []); if (!out[id].includes(p)) out[id].push(p); };
  for (const p of pages) {
    add("page", p); if (p.template === "campaign") add("campaign", p);
    const v = await repo().getPage(p.path).catch(() => undefined);
    for (const c of v?.components ?? []) { const t = c.resourceType.split("/").pop() ?? ""; add("block-" + t, p); if (t === "mastertiles" || t === "cards") add("product", p); if (t === "rates") add("rate", p); if (t === "faq") add("faq-item", p); }
  }
  return out;
}

/* ---------------- templates (/conf/hsbc/settings/wcm/templates/<id>) ---------------- */
const toTemplate = (n: RepoNode): Template => ({ id: n.name, path: n.path, name: str(n.properties["jcr:title"], n.name), desc: str(n.properties["jcr:description"]), blocks: str(n.properties["ucp:blocks"]).split(",").filter(Boolean), folder: str(n.properties["ucp:folder"], "Global (all markets)"), markets: json<string[]>(n.properties["ucp:markets"], []) });
/** All templates, or (with a market) only the ones that market may use. */
export async function listTemplates(marketId?: string): Promise<Template[]> { const t = (await kids(PATHS.templates, 1)).filter((x) => x.name !== "folder").map(toTemplate); return marketId ? t.filter((x) => !x.markets.length || x.markets.includes(marketId)) : t; }
/** Forms the page builder can embed: the Forms service registry plus forms published from the UCP Forms screen (a published UCP form wins on the same id). */
export async function listForms(): Promise<FormDef[]> {
  const out = new Map<string, FormDef>();
  for (const n of await kids(PATHS.forms, 1)) out.set(n.name, { id: n.name, name: str(n.properties["jcr:title"], n.name), version: num(n.properties["ucp:version"]) ?? 1 });
  for (const m of MARKETS) for (const p of await allPages(`${m.root}/${FORMS_FOLDER}`).catch(() => [])) if (!p.isFolder && p.status === "published" && isFormTemplate(p.template)) out.set(p.name, { id: p.name, name: p.title, version: 1 });
  return [...out.values()];
}

/* ---------------- audit (/var/audit/ucp/<market>/<id>, append-only) ---------------- */
const toEvent = (n: RepoNode): AuditEvent => ({ id: n.name, path: n.path, time: str(n.properties["ucp:time"], str(n.properties["jcr:created"])), type: (str(n.properties["ucp:type"], "content") as AuditType), who: str(n.properties["ucp:who"], "system"), text: str(n.properties["ucp:text"]), target: str(n.properties["ucp:target"]) || undefined, level: (str(n.properties["ucp:level"]) as AuditEvent["level"]) || "", requestId: str(n.properties["ucp:requestId"]) || undefined });
export async function readLog(marketId: string, limit = 500): Promise<AuditEvent[]> { const ev = await kids(PATHS.audit(marketId), 1); return ev.map(toEvent).sort((a, b) => b.time.localeCompare(a.time)).slice(0, limit); }
/** Audit log as the signed-in person may see it: site admins see everyone, everyone else only their own actions. */
export async function readLogFor(marketId: string, limit = 500): Promise<{ log: AuditEvent[]; own: boolean }> {
  const u = await me(); const admin = u.role === "admin" || !!u.perms.root?.manage; const all = await readLog(marketId, admin ? limit : 5000);
  return admin ? { log: all, own: false } : { log: all.filter((e) => e.who === u.id).slice(0, limit), own: true };
}
export async function logEvent(marketId: string, ev: { type: AuditType; who?: string; text: string; target?: string; level?: "crit" | ""; requestId?: string }): Promise<void> {
  const time = new Date().toISOString(); const id = `${time.replace(/[^0-9]/g, "").slice(0, 17)}-${Math.random().toString(36).slice(2, 6)}`;
  try { await repo().createNode(`${PATHS.audit(marketId)}/${id}`, "nt:unstructured", { "ucp:time": time, "ucp:type": ev.type, "ucp:who": ev.who ?? (await sessionUserId()) ?? (await repo().identity().catch(() => ({ id: ME }))).id, "ucp:text": ev.text, "ucp:target": ev.target, "ucp:level": ev.level, "ucp:requestId": ev.requestId }); } catch { /* backends without /var keep no audit trail; never fail the user's action over it */ }
}

/* ---------------- tasks: derived from page workflow state (status + ucp:sentBy/ucp:sentAt/ucp:due on jcr:content) ---------------- */
const hash = (s: string) => s.split("").reduce((a, c) => a + c.charCodeAt(0), 0);
export async function listTasks(marketId: string, all?: PageSummary[]): Promise<Task[]> {
  const pages = (all ?? await allPages(PATHS.content(marketId))).filter((p) => !p.isFolder); const user = await me(); const meId = user.id; const now = new Date();
  const admin = user.role === "admin" || !!user.perms.root?.manage; const root = marketOf(marketId).root;
  /* Visibility: admins see every task; everyone else only what they can act on or what they started. */
  // the Backlog (author's reviews nobody has taken) is visible to everyone; only reviewers can take one
  const mine = (p: PageSummary, kind: TaskKind) => admin || str(p.meta?.["ucp:sentBy"]) === meId || str(p.meta?.["ucp:requestedBy"]) === meId || (p.lastModifiedBy ?? ME) === meId || (kind === "Review" && (str(p.meta?.["ucp:assignee"]) ? str(p.meta?.["ucp:assignee"]) === meId : p.status === "review" || can(user, "review", p.path, root))) || (kind === "BizReview" && json<string[]>(p.meta?.["ucp:reviewGroups"], []).some((g) => REVIEW_GROUPS.find((x) => x.name === g)?.members.includes(meId))) /* a group they are in was given access */ || (kind === "BizReview" && (taskAssignee(p, kind) ? taskAssignee(p, kind) === meId : can(user, "review", p.path, root) && str(p.meta?.["ucp:authorReviewedBy"]) !== meId)) || ((kind === "Publish" || kind === "Fix" || kind === "Check") && (taskAssignee(p, kind) ? taskAssignee(p, kind) === meId : can(user, "publish", p.path, root)));
  const dueOf = (p: PageSummary) => { const d = p.meta?.["ucp:due"]; if (typeof d === "string" && d) return new Date(d); const off = (hash(p.path) % 9) - 2; const x = new Date(now); x.setDate(x.getDate() + off); return x; };
  const mk = async (p: PageSummary, kind: TaskKind, what: string, from: string): Promise<Task> => { const due = dueOf(p); const overdueDays = Math.floor((now.setHours(0, 0, 0, 0) - new Date(due).setHours(0, 0, 0, 0)) / 86400000); return { kind, what, from, author: str(p.meta?.["ucp:requestedBy"]) || str(p.meta?.["ucp:sentBy"]) || str(p.lastModifiedBy) || undefined, /* who sent it for review */ sentAt: str(p.meta?.["ucp:sentAt"]) || p.lastModified, due: due.toISOString(), overdueDays, page: { path: p.path, title: p.title, status: p.status, template: p.template } }; };
  // "sent by" = the author who sent it for review (ucp:sentBy changes with every status change)
  const sender = async (p: PageSummary, fallback: string) => { const s = str(p.meta?.["ucp:requestedBy"]) || str(p.meta?.["ucp:sentBy"]); return s ? await userName(s) : fallback; };
  /* Ready to publish means three people were involved: the author, the peer reviewer and the business reviewer. Older demo pages
     reached it without them, so they get filled in once (and stored), never shown as "nobody". */
  for (const p of pages) if (p.status === "approved" || p.status === "scheduled") {
    const m = p.meta ?? {}; const fix: NodeProps = {}; const author = str(m["ucp:requestedBy"]) || str(m["ucp:sentBy"]) || str(p.lastModifiedBy) || "content.author";
    if (!str(m["ucp:requestedBy"])) fix["ucp:requestedBy"] = author;
    const peer = str(m["ucp:authorReviewedBy"]) || ["rachel.hughes", "aisha.khan"].find((x) => x !== author)!; if (!str(m["ucp:authorReviewedBy"])) fix["ucp:authorReviewedBy"] = peer;
    if (!str(m["ucp:approvedBy"])) fix["ucp:approvedBy"] = ["david.clarke", "maria.santos"].find((x) => x !== peer && x !== author)!;
    if (Object.keys(fix).length) { await repo().setProps(`${p.path}/jcr:content`, fix).catch(() => {}); p.meta = { ...m, ...fix }; }
  }
  const out: Task[] = [];
  for (const p of pages) {
    if (p.status === "review" || p.status === "inreview") { const t = await mk(p, "Review", p.status === "review" ? "Waiting for a reviewer · start it" : "In author's review · finish and mark reviewed", await sender(p, await userName(p.lastModifiedBy ?? ME))); const a = str(p.meta?.["ucp:assignee"]); if (a) { t.assignee = a; t.assigneeName = await userName(a); } const rm = str(p.meta?.["ucp:remindedAt"]); if (rm) { t.remindedAt = rm; t.remindedBy = await userName(str(p.meta?.["ucp:remindedBy"])); } out.push(t); }
    else if (p.status === "reviewed") { const by = str(p.meta?.["ucp:authorReviewedBy"]); out.push(await mk(p, "SendBiz", "Author's review done · send to business review", `${by ? await userName(by) : await sender(p, "Rachel Hughes")} (reviewed)`)); }
    else if (p.status === "bizreview") { const by = str(p.meta?.["ucp:authorReviewedBy"]); const t = await mk(p, "BizReview", "Business review · sign off before publishing", `${by ? await userName(by) : await sender(p, "Rachel Hughes")} (author's review done)`); const rm = str(p.meta?.["ucp:remindedAt"]); if (rm) { t.remindedAt = rm; t.remindedBy = await userName(str(p.meta?.["ucp:remindedBy"])); } out.push(t); }
    else if (p.status === "approved") { const by = str(p.meta?.["ucp:approvedBy"]); const byName = by.startsWith("guest:") ? str(p.meta?.["ucp:approvedByName"]) || by.slice(6) : by ? await userName(by) : await sender(p, "Rachel Hughes"); out.push(await mk(p, "Publish", "Business review done · ready to publish", `${byName} (approved)`)); }
    else if (p.status === "failed") out.push(await mk(p, "Fix", "Fix failed publish", "System"));
    else if (p.status === "scheduled") out.push(await mk(p, "Check", "Check scheduled publish", await sender(p, "Michael Osei")));
    else if (p.status === "draft" && (p.lastModifiedBy ?? ME) === meId) out.push(await mk(p, "Finish", "Finish draft and send for review", "You"));
  }
  for (const t of out) if (t.author) t.authorName = await userName(t.author);
  for (const t of out) { const p = pages.find((x) => x.path === t.page.path); const co = pageAuthors(p?.meta).filter((x) => x.id !== t.author).map((x) => x.name); if (co.length) t.coAuthors = co; const j = p?.meta?.["ucp:jira"]; if (typeof j === "string" && j) t.jira = j; }
  for (const t of out) { // the three people of the review flow, for the My tasks columns
    const p = pages.find((x) => x.path === t.page.path)!; const st = p.status;
    const peer = st === "review" || st === "inreview" ? str(p.meta?.["ucp:assignee"]) : str(p.meta?.["ucp:authorReviewedBy"]);
    const biz = st === "bizreview" ? taskAssignee(p, "BizReview") : st === "approved" || st === "scheduled" ? str(p.meta?.["ucp:approvedBy"]) : "";
    if (t.author) t.authorEmail = await userEmail(t.author);
    if (peer) { t.peer = peer; t.peerName = await userName(peer); t.peerEmail = await userEmail(peer); }
    if (biz) { t.biz = biz; t.bizName = biz.startsWith("guest:") ? str(p.meta?.["ucp:approvedByName"]) || biz.slice(6) : await userName(biz); t.bizEmail = await userEmail(biz); }
    if (st === "bizreview") { const g = json<string[]>(p.meta?.["ucp:reviewGroups"], []); if (g.length) t.bizGroups = g; }
  }
  for (const t of out) { const a = taskAssignee(pages.find((p) => p.path === t.page.path)!, t.kind); if (a) { t.assignee = a; t.assigneeName = await userName(a); } }
  return out.filter((t) => mine(pages.find((p) => p.path === t.page.path)!, t.kind)).sort((a, b) => a.due.localeCompare(b.due));
}
export async function notifications(marketId: string): Promise<Notification[]> {
  const [all, log, meUser] = await Promise.all([listTasks(marketId), readLog(marketId, 20), me()]); const meId = meUser.id;
  const tasks = all.filter((x) => !(x.kind === "Publish" && x.from.startsWith(`${meUser.name} (`))); // no "you finished the review" for the reviewer
  const rel = (iso: string) => { const d = new Date(iso); const diff = Math.round((Date.now() - d.getTime()) / 60000); return diff < 60 ? `${Math.max(diff, 0)} min ago` : diff < 1440 ? `${Math.round(diff / 60)} h ago` : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" }); };
  const t = tasks.filter((x) => x.kind !== "Review" || !x.assignee || x.assignee === meId).sort((a, b) => Number(!!b.remindedAt) - Number(!!a.remindedAt) || Number(b.assignee === meId) - Number(a.assignee === meId) || (b.sentAt ?? "").localeCompare(a.sentAt ?? "")).slice(0, 4).map((x) => ({ text: x.remindedAt && (x.kind === "Review" || x.kind === "BizReview") ? `Reminder: ${x.remindedBy} is waiting for ${x.kind === "BizReview" ? "the business review" : x.assignee === meId ? "your review" : "a review"} of ${x.page.title}` : x.kind === "Finish" ? `Your draft of ${x.page.title} is waiting to be sent for review` : `${x.from.replace(/ \(.*\)$/, "")} ${x.kind === "Review" ? (x.assignee === meId ? "assigned you to review" : "asked for a review of") : x.kind === "SendBiz" ? "finished the author's review of" : x.kind === "BizReview" ? "sent to business review:" : x.kind === "Publish" ? "finished the business review of" : x.kind === "Fix" ? "reported a failed publish of" : "is waiting on"} ${x.page.title}${x.kind === "Publish" ? " · ready to publish" : x.kind === "SendBiz" ? " · send it to business review" : x.kind === "BizReview" ? " · business sign-off needed" : ""}`, when: x.overdueDays > 0 ? `${x.overdueDays} day${x.overdueDays === 1 ? "" : "s"} overdue` : x.overdueDays === 0 ? "Due today" : `Due ${new Date(x.due).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`, target: x.page.path, level: x.overdueDays > 0 ? "crit" : x.overdueDays === 0 || (x.remindedAt && (x.kind === "Review" || x.kind === "BizReview")) ? "warn" : "" }));
  const taskTargets = new Set(t.map((x) => x.target)); // a task already says it; skip the matching audit line
  const l: Notification[] = []; for (const e of log.filter((e) => e.who !== meId && !(e.target && taskTargets.has(e.target))).slice(0, 3)) l.push({ text: `${await userName(e.who)} ${e.text}`, when: rel(e.time), target: e.target, level: e.level });
  return [...t, ...l];
}

/* ---------------- delivery JSON (what the public API serves) ---------------- */
export async function pageDeliveryJson(marketId: string, path: string, host: string) {
  const v = await repo().getPage(path); if (!v) return undefined;
  const [assets, forms, templates] = await Promise.all([listAssets(marketId), listForms(), listTemplates()]);
  const route = path.replace(PATHS.content(marketId), "") || "/";
  const ents = await resolveBindings(bindingsOf(v.meta), true); const { resolveTokens } = await import("@/lib/ucp/tokens");
  v.components = v.components.map((c) => ({ ...c, props: Object.fromEntries(Object.entries(c.props).map(([k, val]) => [k, typeof val === "string" ? resolveTokens(val, ents) : val])) }));
  const blocks = v.components.map((c) => { const props: NodeProps = {}; for (const [k, val] of Object.entries(c.props)) { if (k === "ucp:id") continue; if (k === "image" && typeof val === "string") { const a = assets.find((x) => x.id === val); props[k] = a ? { id: a.id, name: a.name, url: `/v1/assets/${a.id}/original`, renditions: { hero: `/v1/assets/${a.id}/hero`, card: `/v1/assets/${a.id}/card` } } : null; } else if (k === "form" && typeof val === "string") { const f = forms.find((x) => x.id === val); props[k] = f ? { id: f.id, name: f.name, version: f.version, embed: `forms://${marketId}/${f.id}/v${f.version}` } : null; } else if (typeof val === "string" && val.includes("|") && val.includes("\n")) props[k] = val.split("\n").map((r) => r.split("|").map((x) => x.trim())); else props[k] = val; } return { id: c.props["ucp:id"] ?? c.name, type: c.resourceType.split("/").pop(), resourceType: c.resourceType, props }; });
  return { id: v.path, route, market: marketId.toUpperCase(), language: v.locale ?? "en-GB", title: v.title, status: v.status, template: v.template, templateName: templates.find((t) => t.id === v.template)?.name, updatedAt: v.lastModified, updatedBy: v.lastModifiedBy, blocks, meta: { canonical: `https://${host}${route}`, index: true, description: v.description ?? "" }, _links: { self: `/v1/pages${route}`, preview: `/v1/preview/pages${route}`, schema: "/v1/models/page", repository: v.path } };
}
export { modelSchema } from "@/lib/ucp/schema";

/* ---------------- versions: snapshots under <page>/jcr:content/ucp:versions/<id> (last 20) ---------------- */
export type PageVersion = { id: string; time: string; who: string; note: string; title: string; status: string; blocks: number };
const VER = (path: string) => `${path}/jcr:content/ucp:versions`;
/* ---------------- page comments: a thread on the page's history; pinned ones stay on top ---------------- */
export type PageComment = { id: string; who: string; whoName: string; time: string; text: string; pinned?: boolean; pinnedBy?: string; version?: { id: string; label: string }; stage?: string; guest?: boolean; /** the component (and the text or asset in it) the comment is about */ block?: { id: string; label: string; field?: string }; /** done: kept in Comments, no longer marked on the page */ resolved?: { by: string; name: string; at: string }; /** also posted to the page's Jira ticket */ jira?: { key: string; at: string } };
const readComments = async (path: string): Promise<PageComment[]> => { const pg = await repo().getPage(path); if (!pg) throw new RepoError(404, "Page not found", path); return json<PageComment[]>(pg.meta?.["ucp:comments"], []); };
const writeComments = (path: string, list: PageComment[]) => repo().setProps(`${path}/jcr:content`, { "ucp:comments": JSON.stringify(list) });
/** Pinned first (latest pin on top), then newest first. */
export const sortComments = (l: PageComment[]) => l.slice().sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.time.localeCompare(a.time));
export async function listComments(path: string): Promise<PageComment[]> { return sortComments(await readComments(path)); }
export async function addComment(path: string, u: Pick<User, "id" | "name">, text: string, version?: { id: string; label: string }, extra: { stage?: string; guest?: boolean; block?: { id?: unknown; label?: unknown; field?: unknown }; /** written in the Jira panel */ jira?: boolean } = {}): Promise<PageComment[]> {
  const t = text.trim(); if (!t) throw new RepoError(400, "Write a comment first"); if (t.length > 2000) throw new RepoError(400, "Keep comments under 2,000 characters");
  const pg = await repo().getPage(path); if (!pg) throw new RepoError(404, "Page not found", path); const list = json<PageComment[]>(pg.meta?.["ucp:comments"], []);
  list.push({ id: `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, who: u.id, whoName: u.name, time: new Date().toISOString(), text: t, version: version?.id ? { id: version.id, label: String(version.label ?? "").slice(0, 80) } : undefined, stage: extra.stage, guest: extra.guest, block: typeof extra.block?.id === "string" && /^[\w-]{1,60}$/.test(extra.block.id) ? { id: extra.block.id, label: String(extra.block.label ?? "Component").slice(0, 90), field: typeof extra.block.field === "string" && /^[\w|:.-]{1,80}$/.test(extra.block.field) ? extra.block.field : undefined } : undefined });
  /* Jira integration on: every new comment also goes to the ticket (a comment written in the Jira panel is already there) */
  const added = list[list.length - 1]; const j = jiraOf(pg.meta);
  if (extra.jira && j.ticket) added.jira = { key: jiraLabel(j.ticket), at: added.time };
  else if (j.ticket && j.integrate) { added.jira = { key: jiraLabel(j.ticket), at: added.time }; await writeJira(path, [toJira(added, "page"), ...j.entries]); }
  await writeComments(path, list); return sortComments(list);
}
/* ---------------- Jira: the page's ticket, its comments and syncs (prototype: kept on the page; the Jira API is not connected yet) ---------------- */
export type JiraEntry = { id: string; who: string; whoName: string; time: string; text: string; /** comment: written in the Jira panel · page: a page comment sent to Jira · sync: Sync with Jira */ kind: "comment" | "page" | "sync"; /** what the comment is about (component, text or picture) */ about?: string; /** where it came from, e.g. "Business feedback on the draft · guest" */ origin?: string; commentId?: string };
export type JiraState = { ticket: string; key: string; integrate: boolean; entries: JiraEntry[]; sync: { at: string; byName: string; step: string } | null };
const jiraOf = (meta?: Record<string, unknown>) => { const ticket = typeof meta?.["ucp:jira"] === "string" ? String(meta["ucp:jira"]) : ""; return { ticket, integrate: meta?.["ucp:jiraIntegrate"] === "true", entries: json<JiraEntry[]>(meta?.["ucp:jiraComments"], []), sync: json<JiraState["sync"]>(meta?.["ucp:jiraSync"], null) }; };
const writeJira = (path: string, entries: JiraEntry[], extra: NodeProps = {}) => repo().setProps(`${path}/jcr:content`, { "ucp:jiraComments": JSON.stringify(entries.slice(0, 80)), ...extra });
const ORIGIN: Record<string, string> = { draft: "Business feedback on the draft", review: "Author's review", bizreview: "Business review" };
const toJira = (c: PageComment, kind: JiraEntry["kind"]): JiraEntry => ({ id: `j${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, who: c.who, whoName: c.whoName, time: new Date().toISOString(), text: c.text, kind, commentId: c.id,
  about: c.block?.label, origin: [kind === "page" ? "Page comment" : "", c.stage ? ORIGIN[c.stage] : "", c.guest ? "guest" : "", c.version ? `about the version from ${c.version.label}` : ""].filter(Boolean).join(" · ") || undefined });
export async function jiraState(path: string): Promise<JiraState> {
  const pg = await repo().getPage(path); if (!pg) throw new RepoError(404, "Page not found", path); const j = jiraOf(pg.meta);
  return { ...j, key: j.ticket ? jiraLabel(j.ticket) : "" };
}
const needTicket = async (path: string) => { const pg = await repo().getPage(path); if (!pg) throw new RepoError(404, "Page not found", path); const j = jiraOf(pg.meta); if (!j.ticket) throw new RepoError(409, "Link a Jira ticket first"); return { pg, j }; };
/** Written in the Jira panel: goes to the ticket and also shows in the page's Comments. */
export async function jiraComment(path: string, u: Pick<User, "id" | "name">, text: string): Promise<JiraState> {
  const { j } = await needTicket(path); const list = await addComment(path, u, text, undefined, { jira: true });
  const c = list.filter((x) => x.who === u.id).sort((a, b) => b.time.localeCompare(a.time))[0];
  await writeJira(path, [toJira(c, "comment"), ...j.entries]); return jiraState(path);
}
/** Send one page comment to the ticket (Comments → Send to Jira). */
export async function sendCommentToJira(path: string, id: string): Promise<PageComment[]> {
  const { pg, j } = await needTicket(path); const list = json<PageComment[]>(pg.meta?.["ucp:comments"], []); const c = list.find((x) => x.id === id);
  if (!c) throw new RepoError(404, "Comment not found"); if (c.jira) throw new RepoError(409, `Already in ${c.jira.key}`);
  c.jira = { key: jiraLabel(j.ticket), at: new Date().toISOString() }; await writeJira(path, [toJira(c, "page"), ...j.entries]); await writeComments(path, list); return sortComments(list);
}
/** Remove one entry from the ticket's list. Same rule as a page comment: your own, or an admin.
 *  A `sync` marker is the record of a sync having happened, not something a person wrote, so it
 *  cannot be removed; and the page comment an entry came from is left alone. */
export async function deleteJiraEntry(path: string, u: Pick<User, "id">, id: string, admin: boolean): Promise<JiraState> {
  const { j } = await needTicket(path); const e = j.entries.find((x) => x.id === id);
  if (!e) throw new RepoError(404, "Comment not found");
  if (e.kind === "sync") throw new RepoError(409, "A sync cannot be removed");
  if (e.who !== u.id && !admin) throw new RepoError(403, "You can only delete your own comments");
  await writeJira(path, j.entries.filter((x) => x.id !== id));
  /* The page comment it came from keeps its own copy of "this is in <KEY>". Leaving that set after
     the entry is gone strands the two lists: Comments still shows the "In <KEY>" badge, and Sync
     skips the comment for ever because it only sends ones with no `jira` mark. Clearing it means a
     later Sync sends it again, which is what Sync is for. The comment itself is untouched —
     removing it from the ticket is not the same as retracting what somebody said about the page. */
  if (e.commentId) {
    const list = await readComments(path); const c = list.find((x) => x.id === e.commentId);
    if (c?.jira) { delete c.jira; await writeComments(path, list); }
  }
  return jiraState(path);
}
/** Integrate: from now on every new page comment also goes to the ticket. */
export async function setJiraIntegrate(path: string, on: boolean): Promise<JiraState> { await needTicket(path); await repo().setProps(`${path}/jcr:content`, { "ucp:jiraIntegrate": on ? "true" : null }); return jiraState(path); }
/** Sync with Jira: posts the page's step and sends every open comment that is not in the ticket yet. */
export async function syncJira(path: string, u: Pick<User, "id" | "name">, step: string, route: string): Promise<{ state: JiraState; sent: number }> {
  const { pg, j } = await needTicket(path); const list = json<PageComment[]>(pg.meta?.["ucp:comments"], []); const key = jiraLabel(j.ticket); const now = new Date().toISOString();
  const fresh = list.filter((c) => !c.resolved && !c.jira).sort((a, b) => a.time.localeCompare(b.time)); fresh.forEach((c) => { c.jira = { key, at: now }; });
  const open = list.filter((c) => !c.resolved).length; const sync = { at: now, byName: u.name, step };
  const note: JiraEntry = { id: `j${Date.now().toString(36)}s`, who: u.id, whoName: u.name, time: now, kind: "sync", text: `“${pg.title}” is at ${step} in UCP. ${open} open comment${open === 1 ? "" : "s"}${fresh.length ? `, ${fresh.length} sent now` : ", all already in the ticket"}. ${route}` };
  await writeJira(path, [note, ...fresh.map((c) => toJira(c, "page")).reverse(), ...j.entries], { "ucp:jiraSync": JSON.stringify(sync) });
  if (fresh.length) await writeComments(path, list);
  return { state: await jiraState(path), sent: fresh.length };
}
export async function setCommentPin(path: string, u: User, id: string, pinned: boolean): Promise<PageComment[]> {
  const list = await readComments(path); const c = list.find((x) => x.id === id); if (!c) throw new RepoError(404, "Comment not found");
  c.pinned = pinned || undefined; c.pinnedBy = pinned ? u.id : undefined; await writeComments(path, list); return sortComments(list);
}
/** Resolve (or reopen) a comment: it stays in the list, but the page no longer shows it. Resolving also unpins it. */
export async function setCommentResolved(path: string, u: User, id: string, resolved: boolean): Promise<PageComment[]> {
  const list = await readComments(path); const c = list.find((x) => x.id === id); if (!c) throw new RepoError(404, "Comment not found");
  c.resolved = resolved ? { by: u.id, name: u.name, at: new Date().toISOString() } : undefined; if (resolved) { c.pinned = undefined; c.pinnedBy = undefined; }
  await writeComments(path, list); return sortComments(list);
}
export async function deleteComment(path: string, u: User, id: string, admin: boolean): Promise<PageComment[]> {
  const list = await readComments(path); const c = list.find((x) => x.id === id); if (!c) throw new RepoError(404, "Comment not found");
  if (c.who !== u.id && !admin) throw new RepoError(403, "You can only delete your own comments");
  const next = list.filter((x) => x.id !== id); await writeComments(path, next); return sortComments(next);
}
/* ---------------- review links: send a page in review to someone by link or e-mail ---------------- */
export type ReviewLink = { token: string; /** draft = the business looks at an early draft and comments (no decision) */ stage: "draft" | "review" | "bizreview"; email?: string; /** a whole team got access with this link */ group?: string; by: string; at: string };
export type ReviewGroup = { team: string; members: { id: string; name: string; email: string; canSignOff: boolean }[]; shared: boolean };
/** Teams that can be given access to a page's business review (from the people directory); `shared` = already has access. */
export async function reviewGroups(marketId: string, path: string): Promise<ReviewGroup[]> {
  const pg = await repo().getPage(path); if (!pg) throw new RepoError(404, "Page not found", path);
  const have = json<string[]>(pg.meta?.[pg.status === "draft" ? "ucp:draftGroups" : "ucp:reviewGroups"], []); const root = marketOf(marketId).root; const by = new Map<string, ReviewGroup>();
  const people = await listUsers();
  for (const grp of REVIEW_GROUPS) by.set(grp.name, { team: grp.name, shared: have.includes(grp.name), members: grp.members.map((id) => people.find((x) => x.id === id)).filter((x): x is User => !!x).map((x) => ({ id: x.id, name: x.name, email: x.email, canSignOff: can(x, "review", path, root) })) });
  return [...by.values()].sort((a, b) => Number(b.shared) - Number(a.shared) || a.team.localeCompare(b.team));
}
/** Give a whole team access to the business review: one link for the team, and the page shows up in every member's My tasks. */
export async function shareWithGroup(marketId: string, path: string, u: User, team: string): Promise<{ token: string; stage: ReviewLink["stage"]; members: ReviewGroup["members"]; created: boolean }> {
  const pg = await repo().getPage(path); if (!pg) throw new RepoError(404, "Page not found", path);
  if (pg.status !== "bizreview" && pg.status !== "draft") throw new RepoError(409, "Groups are for the draft and the business review", "Send the page to the business review first");
  /* a draft shared with a group only gives them the link (comments); the business review also puts it in their My tasks */
  const stage = pg.status === "draft" ? "draft" : "bizreview"; const key = stage === "draft" ? "ucp:draftGroups" : "ucp:reviewGroups";
  const g = (await reviewGroups(marketId, path)).find((x) => x.team === team); if (!g?.members.length) throw new RepoError(400, "That group has nobody in it");
  const links = json<ReviewLink[]>(pg.meta?.["ucp:reviewLinks"], []); const reuse = links.find((l) => l.stage === stage && l.group === team);
  const link: ReviewLink = reuse ?? { token: crypto.randomUUID().replace(/-/g, ""), stage, group: team, by: u.id, at: new Date().toISOString() };
  const groups = json<string[]>(pg.meta?.[key], []);
  await repo().setProps(`${path}/jcr:content`, { "ucp:reviewLinks": JSON.stringify(reuse ? links : [...links, link]), [key]: JSON.stringify(groups.includes(team) ? groups : [...groups, team]), ...(stage === "draft" ? draftShared(pg.meta) : {}) });
  return { token: link.token, stage, members: g.members, created: !reuse };
}
/** Draft pages go Build the draft → Share with the business → Build the page. Sharing moves a draft that is still at the first step on. */
export type DraftPhase = "draft" | "shared" | "build";
export const draftPhaseOf = (meta?: Record<string, unknown>): DraftPhase => { const v = meta?.["ucp:draftPhase"]; return v === "shared" || v === "build" ? v : "draft"; };
const draftShared = (meta?: Record<string, unknown>): NodeProps => (draftPhaseOf(meta) === "draft" ? { "ucp:draftPhase": "shared" } : {});
export const STAGE_LABEL: Record<string, string> = { draft: "Draft feedback", review: "Author's review", bizreview: "Business review" };
/**
 * A link for the current review stage. The link opens a review screen (preview + comments) and stops working when the stage is over.
 * With an e-mail of a UCP user who may review the page, that person is also assigned, so the task shows up in their My tasks.
 */
export async function createReviewLink(marketId: string, path: string, u: User, email?: string): Promise<{ token: string; stage: string; assigned?: string; created: boolean }> {
  const pg = await repo().getPage(path); if (!pg) throw new RepoError(404, "Page not found", path);
  if (pg.status !== "draft" && pg.status !== "review" && pg.status !== "inreview" && pg.status !== "bizreview") throw new RepoError(409, "Send the page for review first");
  const stage: ReviewLink["stage"] = pg.status === "draft" ? "draft" : pg.status === "bizreview" ? "bizreview" : "review";
  const mail = email?.trim().toLowerCase() || undefined; if (mail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) throw new RepoError(400, "That e-mail address does not look right");
  const links = json<ReviewLink[]>(pg.meta?.["ucp:reviewLinks"], []);
  const reuse = links.find((l) => l.stage === stage && (l.email ?? "") === (mail ?? ""));
  const link: ReviewLink = reuse ?? { token: crypto.randomUUID().replace(/-/g, ""), stage, email: mail, by: u.id, at: new Date().toISOString() };
  const props: NodeProps = { "ucp:reviewLinks": JSON.stringify(reuse ? links : [...links, link]) }; let assigned: string | undefined;
  const person = mail ? (await listUsers()).find((x) => x.email.toLowerCase() === mail) : undefined;
  if (stage === "draft") Object.assign(props, draftShared(pg.meta)); // a draft link is for comments: nobody is assigned
  else if (person && can(person, "review", path, marketOf(marketId).root)) {
    if (stage === "review") props["ucp:assignee"] = person.id; else { props["ucp:taskAssignee"] = person.id; props["ucp:taskKind"] = "BizReview"; }
    props["ucp:assignedBy"] = u.id; assigned = person.name;
  }
  await repo().setProps(`${path}/jcr:content`, props);
  return { token: link.token, stage: link.stage, assigned, created: !reuse };
}
/**
 * Who may sign off or reauthor through a business review link. Everyone with the link may comment; deciding is for the people it
 * was sent to: the address of an e-mailed link, or the members of a group link. A plain copied link only lets people comment.
 * When one business reviewer is assigned, only they decide. (Signed-in UCP users are checked separately.)
 */
export async function guestMayDecide(link: ReviewLink, meta: Record<string, unknown>, email: string): Promise<{ ok: boolean; why?: string }> {
  const mail = email.trim().toLowerCase(); if (!mail) return { ok: false, why: "Add your e-mail first" };
  const people = await listUsers();
  const invited = link.email ? [link.email.toLowerCase()] : link.group ? (REVIEW_GROUPS.find((g) => g.name === link.group)?.members ?? []).map((id) => people.find((u) => u.id === id)?.email.toLowerCase() ?? "") : [];
  if (!invited.length) return { ok: false, why: "This link is for comments. Signing off is for the people the review was sent to." };
  if (!invited.includes(mail)) return { ok: false, why: link.email ? `This link was sent to ${link.email}. Use that e-mail to decide.` : `This link was sent to the ${link.group} group. Use your e-mail from that group to decide.` };
  const assigned = meta["ucp:taskKind"] === "BizReview" && typeof meta["ucp:taskAssignee"] === "string" ? String(meta["ucp:taskAssignee"]) : "";
  if (assigned) { const a = people.find((u) => u.id === assigned); const aMail = (a?.email ?? (assigned.startsWith("guest:") ? assigned.slice(6) : "")).toLowerCase(); if (aMail !== mail) return { ok: false, why: `${a?.name ?? "The assigned business reviewer"} decides on this page.` }; }
  return { ok: true };
}
/** Find the page a review link belongs to (any market). `open` is false once the page left that review stage. */
export async function reviewByToken(token: string) {
  if (!/^[a-f0-9]{32}$/.test(token)) return undefined;
  for (const m of MARKETS) for (const p of await allPages(m.root)) {
    const l = json<ReviewLink[]>(p.meta?.["ucp:reviewLinks"], []).find((x) => x.token === token);
    if (l) { const page = await repo().getPage(p.path); if (!page) return undefined; return { marketId: m.id, market: m, page, link: l, open: (page.status === "inreview" ? "review" : page.status) === l.stage }; }
  }
  return undefined;
}
export async function listVersions(path: string): Promise<PageVersion[]> { const v = await kids(VER(path), 1); return v.map((n) => ({ id: n.name, time: str(n.properties["ucp:time"]), who: str(n.properties["ucp:who"]), note: str(n.properties["ucp:note"]), title: str(n.properties["ucp:title"]), status: str(n.properties["ucp:status"]), blocks: json<unknown[]>(n.properties["ucp:components"], []).length })).sort((a, b) => b.time.localeCompare(a.time)); }
export async function snapshotVersion(path: string, note: string, who: string): Promise<void> {
  const v = await repo().getPage(path); if (!v) return; const time = new Date().toISOString(); const id = `v${time.replace(/[^0-9]/g, "").slice(0, 17)}`;
  try { await repo().createNode(`${VER(path)}/${id}`, "nt:unstructured", { "ucp:time": time, "ucp:who": who, "ucp:note": note, "ucp:title": v.title, "ucp:status": v.status, "ucp:components": JSON.stringify(v.components) });
    const all = await listVersions(path); for (const old of all.slice(20)) await repo().deleteNode(`${VER(path)}/${old.id}`).catch(() => {}); } catch { /* backends without version nodes keep no history */ }
}
/** What customers see: a copy of the page taken when it goes live, so later edits can be compared with it. */
export async function keepLive(path: string): Promise<void> {
  const p = await repo().getPage(path); if (!p) return;
  await repo().setProps(`${path}/jcr:content`, { "ucp:liveComponents": JSON.stringify(p.components ?? []), "ucp:liveTitle": p.title, "ucp:liveAt": new Date().toISOString(), "ucp:changedSincePublish": null });
}
export type CompareSide = { label: string; title: string; components: unknown[]; time?: string; who?: string };
/** Authoring (the current draft or a saved version) next to the live page. No live page (never published) → live is null. */
export async function compareSides(path: string, versionId?: string): Promise<{ live: CompareSide | null; authoring: CompareSide; versions: PageVersion[] }> {
  const p = await repo().getPage(path); if (!p) throw new RepoError(404, "Page not found", path);
  const m = p.meta ?? {}; const raw = typeof m["ucp:liveComponents"] === "string" ? String(m["ucp:liveComponents"]) : "";
  const publishedAt = str(m["ucp:publishedAt"]) || str(m["ucp:liveAt"]) || undefined; const by = str(m["ucp:publishedBy"]);
  const live: CompareSide | null = raw ? { label: "Live", title: str(m["ucp:liveTitle"]) || p.title, components: json(raw, []), time: publishedAt, who: by ? await userName(by) : undefined }
    : p.status === "published" ? { label: "Live", title: p.title, components: p.components ?? [], time: publishedAt, who: by ? await userName(by) : undefined } : null;
  const versions = await listVersions(path);
  let authoring: CompareSide = { label: "Current draft", title: p.title, components: p.components ?? [], time: p.lastModified, who: p.lastModifiedBy ? await userName(p.lastModifiedBy) : undefined };
  if (versionId && versionId !== "current") { const n = await repo().getNode(`${VER(path)}/${versionId}`, 0); if (!n) throw new RepoError(404, "Version not found"); authoring = { label: "Saved version", title: str(n.properties["ucp:title"]) || p.title, components: json(n.properties["ucp:components"], []), time: str(n.properties["ucp:time"]), who: await userName(str(n.properties["ucp:who"])) }; }
  return { live, authoring, versions };
}
export async function restoreVersion(path: string, id: string): Promise<void> {
  const n = await repo().getNode(`${VER(path)}/${id}`, 0); if (!n) throw new Error("Version not found");
  await repo().saveComponents(path, json(n.properties["ucp:components"], [])); const title = str(n.properties["ucp:title"]); if (title) await repo().updateContent(path, { title });
}

/* ---------------- content model lifecycle: draft → publish, versions under <model>/ucp:versions ---------------- */
const MVER = (id: string) => `${PATHS.models}/${id}/ucp:versions`;
export async function listModelVersions(id: string): Promise<ModelVersion[]> { const v = await kids(MVER(id), 1); return v.map((n) => ({ id: n.name, version: num(n.properties["ucp:version"]) ?? 0, time: str(n.properties["ucp:time"]), who: str(n.properties["ucp:who"]), note: str(n.properties["ucp:note"]), published: n.properties["ucp:published"] === true || n.properties["ucp:published"] === "true", fields: json<ModelField[]>(n.properties["ucp:fields"], []) })).sort((a, b) => b.version - a.version || b.time.localeCompare(a.time)); }
async function snapshotModel(id: string, m: Model, note: string, who: string, published: boolean) {
  const time = new Date().toISOString(); const vid = `v${m.version}-${time.replace(/[^0-9]/g, "").slice(8, 14)}`;
  await repo().createNode(`${MVER(id)}/${vid}`, "nt:unstructured", { "ucp:version": m.version, "ucp:time": time, "ucp:who": who, "ucp:note": note, "ucp:published": published, "ucp:fields": JSON.stringify(m.fields) }).catch(() => {});
}
/** Save the draft: fields and/or metadata. Bumps the draft version and marks a published model as "modified". */
export async function saveModelDraft(id: string, patch: { name?: string; displayName?: string; description?: string; icon?: string; group?: string; fields?: ModelField[] }, who: string): Promise<Model> {
  const cur = (await listModels()).find((m) => m.id === id); if (!cur || cur.locked) throw new RepoError(cur ? 403 : 404, cur ? "Block-type models are read-only" : "Model not found", id);
  if (patch.fields) { const all = await listModels(); const own = { fields: patch.fields };
    for (const f of patch.fields) { const to = f.validation?.referenceModel; if (!to || cur.fields.some((o) => o.k === f.k && o.validation?.referenceModel === to)) continue;
      const target = to === id ? own : all.find((m) => m.id === to); if (!target) throw new RepoError(400, "The connected model does not exist", to);
      if (to !== id && !sharedFields(own, target).length) throw new RepoError(400, `${cur.name} and ${all.find((m) => m.id === to)?.name ?? to} have no fields in common`, "Models can only be connected when they share at least one field (same key and type)."); } }
  const props: NodeProps = { "cq:lastModified": new Date().toISOString(), "cq:lastModifiedBy": who };
  if (patch.name !== undefined) props["jcr:title"] = patch.name; if (patch.displayName !== undefined) props["ucp:displayName"] = patch.displayName; if (patch.description !== undefined) props["jcr:description"] = patch.description; if (patch.icon !== undefined) props["ucp:icon"] = patch.icon; if (patch.group !== undefined) props["ucp:group"] = patch.group;
  if (patch.fields) { props["ucp:fields"] = JSON.stringify(patch.fields); props["ucp:version"] = cur.publishedVersion && cur.version === cur.publishedVersion ? cur.version + 1 : cur.version; }
  props["ucp:status"] = cur.publishedVersion ? "modified" : "draft";
  await repo().setProps(`${PATHS.models}/${id}`, props);
  const next = (await listModels()).find((m) => m.id === id)!; if (patch.fields) await snapshotModel(id, next, "draft saved", who, false); return next;
}
/** Publish the draft: the published schema becomes the current fields; a published version snapshot is kept. */
export async function publishModel(id: string, who: string): Promise<Model> {
  const cur = (await listModels()).find((m) => m.id === id); if (!cur || cur.locked) throw new RepoError(cur ? 403 : 404, cur ? "Block-type models are read-only" : "Model not found", id);
  await repo().setProps(`${PATHS.models}/${id}`, { "ucp:publishedFields": JSON.stringify(cur.fields), "ucp:publishedVersion": cur.version, "ucp:status": "published", "cq:lastModified": new Date().toISOString(), "cq:lastModifiedBy": who });
  const next = (await listModels()).find((m) => m.id === id)!; await snapshotModel(id, next, `published v${next.version}`, who, true); return next;
}
/** Restore a version into the draft (never touches the published schema). */
export async function restoreModelVersion(id: string, versionId: string, who: string): Promise<Model> {
  const v = (await listModelVersions(id)).find((x) => x.id === versionId); if (!v) throw new RepoError(404, "Version not found", versionId);
  const cur = (await listModels()).find((m) => m.id === id)!;
  return saveModelDraft(id, { fields: v.fields }, who).then(async () => { await repo().setProps(`${PATHS.models}/${id}`, { "ucp:version": cur.version + 1 }); return (await listModels()).find((m) => m.id === id)!; });
}
export async function createModel(input: { id: string; name: string; displayName?: string; description?: string; icon?: string; group?: string; fields?: ModelField[] }, who: string): Promise<Model> {
  const id = slug(input.id || input.name); if (!id) throw new RepoError(400, "A model needs a name"); if (await repo().getNode(`${PATHS.models}/${id}`, 0)) throw new RepoError(409, "A model with this ID already exists", id);
  const n = await repo().createNode(`${PATHS.models}/${id}`, "nt:unstructured", { "jcr:title": input.name, "ucp:displayName": input.displayName, "jcr:description": input.description, "ucp:icon": input.icon, "ucp:group": input.group || "Core", "ucp:source": "Custom", "ucp:status": "draft", "ucp:version": 1, "ucp:fields": JSON.stringify(input.fields ?? []), "cq:lastModified": new Date().toISOString(), "cq:lastModifiedBy": who });
  return toModel({ ...n, properties: n.properties });
}
export async function duplicateModel(id: string, who: string): Promise<Model> {
  const cur = (await listModels()).find((m) => m.id === id); if (!cur) throw new RepoError(404, "Model not found", id);
  let nid = `${id}-copy`; let i = 2; while (await repo().getNode(`${PATHS.models}/${nid}`, 0)) nid = `${id}-copy-${i++}`;
  return createModel({ id: nid, name: `${cur.name} (copy)`, displayName: cur.displayName, description: cur.description, icon: cur.icon, group: cur.locked ? "Core" : cur.group, fields: cur.fields }, who);
}
export async function deleteModel(id: string): Promise<void> { const cur = (await listModels()).find((m) => m.id === id); if (!cur || cur.locked) throw new RepoError(cur ? 403 : 404, cur ? "Block-type models cannot be deleted" : "Model not found", id); await repo().deleteNode(`${PATHS.models}/${id}`); }

/** Renumber a folder so `id` lands before `before` (or last). Returns the new id order. */
function placeIn(ids: string[], id: string, before?: string): string[] { const r = ids.filter((x) => x !== id); const at = before ? r.indexOf(before) : -1; r.splice(at < 0 ? r.length : at, 0, id); return r; }
/** Move a model to another category and/or position. Organising only: the schema, version and status stay as they are. */
export async function moveModel(id: string, to: { group?: string; before?: string }, who: string): Promise<Model> {
  const all = await listModels(); const cur = all.find((m) => m.id === id); if (!cur || cur.locked) throw new RepoError(cur ? 403 : 404, cur ? "Block-type models cannot be moved" : "Model not found", id);
  const group = (to.group ?? cur.group).trim() || cur.group; if (group === "Block types") throw new RepoError(400, "“Block types” is reserved for page blocks");
  const siblings = all.filter((m) => !m.locked && m.group === group && m.id !== id).sort(byOrder).map((m) => m.id);
  const order = placeIn(siblings, id, to.before && siblings.includes(to.before) ? to.before : undefined);
  for (const [i, mid] of order.entries()) await repo().setProps(`${PATHS.models}/${mid}`, mid === id ? { "ucp:group": group, "ucp:order": i, "cq:lastModified": new Date().toISOString(), "cq:lastModifiedBy": who } : { "ucp:order": i });
  return (await listModels()).find((m) => m.id === id)!;
}

/* ---------------- content entities: /content/entities/<market>/<model>/<entity> ---------------- */
const toEntity = (n: RepoNode): Entity => { const pub = n.properties["ucp:publishedValues"]; return { id: n.name, path: n.path, model: n.path.split("/").slice(-2, -1)[0], title: str(n.properties["jcr:title"], n.name), status: (str(n.properties["ucp:status"]) as Entity["status"]) || "draft", values: json<EntityValues>(n.properties["ucp:values"], {}), publishedValues: pub !== undefined ? json<EntityValues>(pub, {}) : undefined, lastModified: str(n.properties["cq:lastModified"]) || str(n.properties["jcr:created"]) || undefined, lastModifiedBy: str(n.properties["cq:lastModifiedBy"]) || undefined, order: num(n.properties["ucp:order"]), folder: str(n.properties["ucp:folder"]) || undefined }; };
export async function listEntities(marketId: string, model?: string): Promise<Entity[]> {
  const models = model ? [model] : (await kids(PATHS.entities(marketId), 1)).map((n) => n.name);
  const out: Entity[] = []; for (const m of models) out.push(...(await kids(`${PATHS.entities(marketId)}/${m}`, 1)).map(toEntity)); return out.sort(byOrder);
}
export async function getEntity(path: string): Promise<Entity | undefined> { const n = await repo().getNode(path, 0).catch(() => undefined); return n ? toEntity(n) : undefined; }
export async function createEntity(marketId: string, model: string, title: string, values: EntityValues, who: string, folder = ""): Promise<Entity> {
  const base = `${PATHS.entities(marketId)}/${model}`; if (!(await repo().getNode(base, 0))) await repo().createNode(base, "sling:Folder", { "jcr:title": model });
  let id = slug(title) || "item"; let i = 2; while (await repo().getNode(`${base}/${id}`, 0)) id = `${slug(title)}-${i++}`;
  const n = await repo().createNode(`${base}/${id}`, "nt:unstructured", { "jcr:title": title, "ucp:model": model, "ucp:status": "draft", "ucp:values": JSON.stringify(values), "ucp:folder": folder, "cq:lastModified": new Date().toISOString(), "cq:lastModifiedBy": who });
  return toEntity(n);
}
export async function saveEntity(path: string, patch: { title?: string; values?: EntityValues }, who: string): Promise<Entity> {
  const cur = await getEntity(path); if (!cur) throw new RepoError(404, "Entity not found", path);
  const props: NodeProps = { "cq:lastModified": new Date().toISOString(), "cq:lastModifiedBy": who, "ucp:status": cur.publishedValues ? "modified" : "draft" };
  if (patch.title !== undefined) props["jcr:title"] = patch.title; if (patch.values) props["ucp:values"] = JSON.stringify(patch.values);
  await repo().setProps(path, props); return (await getEntity(path))!;
}
export async function publishEntity(path: string, who: string): Promise<Entity> { const cur = await getEntity(path); if (!cur) throw new RepoError(404, "Entity not found", path); await repo().setProps(path, { "ucp:publishedValues": JSON.stringify(cur.values), "ucp:status": "published", "cq:lastModified": new Date().toISOString(), "cq:lastModifiedBy": who }); return (await getEntity(path))!; }
/** Move an entity to another model folder and/or position. Pages that bind it are re-pointed to the new path; values are kept as they are. */
export async function moveEntity(marketId: string, path: string, to: { model?: string; before?: string; folder?: string }, who: string): Promise<{ entity: Entity; rebound: number; missing: string[] }> {
  const cur = await getEntity(path); if (!cur) throw new RepoError(404, "Entity not found", path);
  const model = to.model || cur.model; let dest = path; let rebound = 0; let missing: string[] = [];
  if (model !== cur.model) {
    const md = await getModel(model); if (!md || md.locked) throw new RepoError(400, "Pick a content model to move it to", model);
    missing = Object.keys(cur.values).filter((k) => !md.fields.some((f) => f.k === k));
    const base = `${PATHS.entities(marketId)}/${model}`; if (!(await repo().getNode(base, 0))) await repo().createNode(base, "sling:Folder", { "jcr:title": model });
    let id = cur.id; let i = 2; while (await repo().getNode(`${base}/${id}`, 0)) id = `${cur.id}-${i++}`;
    dest = `${base}/${id}`; await repo().moveNode(path, dest);
    await repo().setProps(dest, { "ucp:model": model, "cq:lastModified": new Date().toISOString(), "cq:lastModifiedBy": who });
    for (const p of (await entityUsage(marketId))[path] ?? []) { const b = bindingsOf(p.meta); for (const k of Object.keys(b)) if (b[k] === path) b[k] = dest; await repo().setProps(`${p.path}/jcr:content`, { "ucp:bindings": JSON.stringify(b) }); rebound++; }
  }
  const folder = to.folder !== undefined ? to.folder : model !== cur.model ? "" : cur.folder ?? "";
  if (folder && !(await listEntityFolders(marketId))[model]?.includes(folder)) throw new RepoError(400, "That folder does not exist", folder);
  await repo().setProps(dest, { "ucp:folder": folder });
  const siblings = (await listEntities(marketId, model)).filter((e) => e.path !== dest && (e.folder ?? "") === folder).map((e) => e.path);
  const order = placeIn(siblings, dest, to.before && siblings.includes(to.before) ? to.before : undefined);
  for (const [i, ep] of order.entries()) await repo().setProps(ep, { "ucp:order": i });
  return { entity: (await getEntity(dest))!, rebound, missing };
}
/* ---------------- folders: content-model categories and entity folders (stored as JSON lists on the parent node) ---------------- */
const clean = (n: string) => n.replace(/\s+/g, " ").trim().slice(0, 60);
const readList = async (path: string): Promise<string[]> => { const n = await repo().getNode(path, 0).catch(() => undefined); return n ? json<string[]>(n.properties["ucp:folders"], []) : []; };
/** Model folders: saved folders plus every category a model already uses. */
export async function listModelFolders(): Promise<string[]> { const saved = await readList(PATHS.models); const used = (await listModels()).map((m) => m.group); return [...new Set(["Core", ...saved, ...used])]; }
export async function createModelFolder(name: string): Promise<string[]> {
  const n = clean(name); if (!n) throw new RepoError(400, "Give the folder a name"); const all = await listModelFolders(); if (all.some((x) => x.toLowerCase() === n.toLowerCase())) throw new RepoError(409, "A folder with this name already exists", n);
  await repo().setProps(PATHS.models, { "ucp:folders": JSON.stringify([...(await readList(PATHS.models)), n]) }); return listModelFolders();
}
export async function renameModelFolder(from: string, to: string, who: string): Promise<string[]> {
  const n = clean(to); if (!n) throw new RepoError(400, "Give the folder a name"); if (n !== from && (await listModelFolders()).some((x) => x.toLowerCase() === n.toLowerCase())) throw new RepoError(409, "A folder with this name already exists", n);
  await repo().setProps(PATHS.models, { "ucp:folders": JSON.stringify([...new Set((await readList(PATHS.models)).map((x) => (x === from ? n : x)).concat(n))]) });
  for (const m of (await listModels()).filter((m) => m.group === from)) await repo().setProps(`${PATHS.models}/${m.id}`, { "ucp:group": n, "cq:lastModified": new Date().toISOString(), "cq:lastModifiedBy": who });
  return listModelFolders();
}
export async function deleteModelFolder(name: string): Promise<string[]> {
  const inside = (await listModels()).filter((m) => m.group === name).length; if (inside) throw new RepoError(409, `The folder still has ${inside} model${inside === 1 ? "" : "s"}`, "Move them to another folder first");
  await repo().setProps(PATHS.models, { "ucp:folders": JSON.stringify((await readList(PATHS.models)).filter((x) => x !== name)) }); return listModelFolders();
}
/** Entity folders per model: { product: ["Savings", "Cards"] }. */
export async function listEntityFolders(marketId: string): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {}; for (const n of await kids(PATHS.entities(marketId), 1)) { const l = json<string[]>(n.properties["ucp:folders"], []); if (l.length) out[n.name] = l; } return out;
}
async function entityModelNode(marketId: string, model: string) { const base = `${PATHS.entities(marketId)}/${model}`; if (!(await repo().getNode(base, 0))) await repo().createNode(base, "sling:Folder", { "jcr:title": model }); return base; }
export async function createEntityFolder(marketId: string, model: string, name: string): Promise<string[]> {
  if (!(await getModel(model))) throw new RepoError(404, "Model not found", model);
  const n = clean(name); if (!n) throw new RepoError(400, "Give the folder a name"); const base = await entityModelNode(marketId, model); const cur = await readList(base);
  if (cur.some((x) => x.toLowerCase() === n.toLowerCase())) throw new RepoError(409, "A folder with this name already exists", n);
  await repo().setProps(base, { "ucp:folders": JSON.stringify([...cur, n]) }); return [...cur, n];
}
export async function renameEntityFolder(marketId: string, model: string, from: string, to: string): Promise<string[]> {
  const n = clean(to); if (!n) throw new RepoError(400, "Give the folder a name"); const base = await entityModelNode(marketId, model); const cur = await readList(base);
  if (n !== from && cur.some((x) => x.toLowerCase() === n.toLowerCase())) throw new RepoError(409, "A folder with this name already exists", n);
  const next = cur.map((x) => (x === from ? n : x)); await repo().setProps(base, { "ucp:folders": JSON.stringify(next) });
  for (const e of (await listEntities(marketId, model)).filter((e) => e.folder === from)) await repo().setProps(e.path, { "ucp:folder": n }); return next;
}
export async function deleteEntityFolder(marketId: string, model: string, name: string): Promise<string[]> {
  const inside = (await listEntities(marketId, model)).filter((e) => e.folder === name).length; if (inside) throw new RepoError(409, `The folder still has ${inside} entit${inside === 1 ? "y" : "ies"}`, "Move them out first");
  const base = await entityModelNode(marketId, model); const next = (await readList(base)).filter((x) => x !== name); await repo().setProps(base, { "ucp:folders": JSON.stringify(next) }); return next;
}
export async function deleteEntity(path: string): Promise<void> { await repo().deleteNode(path); }
/** Which pages bind which entity (via ucp:bindings on jcr:content). */
export async function entityUsage(marketId: string, all?: PageSummary[]): Promise<Record<string, PageSummary[]>> {
  const pages = (all ?? await allPages(PATHS.content(marketId))).filter((p) => !p.isFolder); const out: Record<string, PageSummary[]> = {};
  for (const p of pages) for (const path of Object.values(bindingsOf(p.meta))) (out[path] ??= []).push(p); return out;
}
/** Resolve a page's bindings to entity values. `published` = what visitors see (published values), otherwise the latest draft. */
export async function resolveBindings(b: Bindings, published = false): Promise<ResolvedEntities> {
  const out: ResolvedEntities = {}; for (const [alias, path] of Object.entries(b)) { const e = await getEntity(path); if (e) out[alias] = { title: e.title, path, values: published ? (e.publishedValues ?? e.values) : e.values }; } return out;
}

/* ---------------- review assignment ---------------- */
export async function reviewerOptions(marketId: string, pagePath: string, perm: "review" | "publish" = "review"): Promise<ReviewerOption[]> {
  const [users, pages] = await Promise.all([listUsers(), allPages(PATHS.content(marketId))]); const root = marketOf(marketId).root;
  const active = (id: string) => pages.filter((p) => ((p.status === "review" || p.status === "inreview") && str(p.meta?.["ucp:assignee"]) === id) || (p.status !== "review" && p.status !== "inreview" && str(p.meta?.["ucp:taskAssignee"]) === id && str(p.meta?.["ucp:taskKind"]) === KIND_OF_STATUS[p.status])).length;
  return users.filter((u) => can(u, perm, pagePath, root)).map((u) => ({ id: u.id, name: u.name, team: u.team, activeReviews: active(u.id) })).sort((a, b) => a.activeReviews - b.activeReviews || a.name.localeCompare(b.name));
}
/** Which task a page status stands for (tasks other than Review keep their assignee in ucp:taskAssignee + ucp:taskKind). */
export const KIND_OF_STATUS: Record<string, TaskKind> = { review: "Review", inreview: "Review", bizreview: "BizReview", approved: "Publish", failed: "Fix", scheduled: "Check" };
/** The permission someone needs to take a task of this kind. */
export const permOfKind = (k: TaskKind): "review" | "publish" => (k === "Review" || k === "BizReview" ? "review" : "publish");
/** Assignee of a non-review task, only while the page is still in the state that created it. */
const taskAssignee = (p: PageSummary, kind: TaskKind) => (kind !== "Review" && str(p.meta?.["ucp:taskKind"]) === kind ? str(p.meta?.["ucp:taskAssignee"]) : "");
/** Pick the reviewer with the fewest active reviews (never the sender when someone else is available). */
export async function autoAssignee(marketId: string, pagePath: string, senderId: string): Promise<ReviewerOption | undefined> { const opts = await reviewerOptions(marketId, pagePath); return opts.find((o) => o.id !== senderId) ?? opts[0]; }

/* ---------------- publishing: now or at a date, one page or many ---------------- */
export type PublishResult = { path: string; title: string; ok: boolean; status?: string; reason?: string };
const PUBLISHABLE = ["approved", "scheduled"];
/**
 * Publish pages now (`at` empty or in the past) or schedule them for `at`. Only approved or already scheduled pages
 * can go live, and the person needs Publish on each page. Every page is handled on its own; the result says why one was skipped.
 */
export async function publishPages(marketId: string, paths: string[], opts: { at?: string; cancel?: boolean; assets?: string[] }, u: User): Promise<PublishResult[]> {
  if (opts.assets?.length && !opts.cancel) await publishAssets(marketId, opts.assets, u); // the files go live with the pages
  const allAssets = await listAssets(marketId); const drafts = new Set(allAssets.filter((a) => a.status === "draft").map((a) => a.id));
  const mk = marketOf(marketId); const now = new Date(); const at = opts.at ? new Date(opts.at) : undefined;
  if (at && isNaN(at.getTime())) throw new RepoError(400, "That date is not valid", opts.at);
  const schedule = !!at && at.getTime() > now.getTime() + 60_000; const out: PublishResult[] = [];
  for (const path of [...new Set(paths)]) {
    const pg = await repo().getPage(path).catch(() => undefined);
    if (!pg) { out.push({ path, title: path, ok: false, reason: "Page not found" }); continue; }
    const r = { path, title: pg.title };
    if (!can(u, "publish", path, mk.root)) { out.push({ ...r, ok: false, reason: "You don't have Publish on this page" }); continue; }
    const unpublished = opts.cancel ? [] : filesIn(pg.components ?? [], allAssets).filter((id) => drafts.has(id)); if (unpublished.length) { out.push({ ...r, ok: false, reason: `Uses ${unpublished.length} file${unpublished.length === 1 ? "" : "s"} that ${unpublished.length === 1 ? "is" : "are"} not published yet` }); continue; }
    if (opts.cancel) {
      if (pg.status !== "scheduled") { out.push({ ...r, ok: false, reason: "Not scheduled" }); continue; }
      await repo().updateContent(path, { status: "approved" }); await repo().setProps(`${path}/jcr:content`, { "ucp:publishAt": null });
      await logEvent(marketId, { type: "publishing", who: u.id, text: `cancelled the scheduled publish of ${pg.title}`, target: path }); out.push({ ...r, ok: true, status: "approved" }); continue;
    }
    if (!PUBLISHABLE.includes(pg.status)) { out.push({ ...r, ok: false, reason: pg.status === "published" ? "Already live" : pg.status === "review" || pg.status === "inreview" ? "Still in author's review" : pg.status === "reviewed" ? "Business review comes next" : pg.status === "bizreview" ? "Still in business review" : "Needs approval first" }); continue; }
    const stamp = new Date().toISOString();
    if (schedule) {
      await snapshotVersion(path, "before: scheduled for publishing", u.id);
      await repo().updateContent(path, { status: "scheduled" }); await repo().setProps(`${path}/jcr:content`, { "ucp:publishAt": at!.toISOString(), "ucp:sentBy": u.id, "ucp:sentAt": stamp, "ucp:due": null });
      await logEvent(marketId, { type: "publishing", who: u.id, text: `scheduled ${pg.title} for ${at!.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" })}`, target: path });
      out.push({ ...r, ok: true, status: "scheduled" });
    } else {
      await snapshotVersion(path, "before: published", u.id);
      await repo().updateContent(path, { status: "published" }); await repo().setProps(`${path}/jcr:content`, { "ucp:publishAt": null, "ucp:changedSincePublish": null, "ucp:publishedAt": stamp, "ucp:publishedBy": u.id, "ucp:sentBy": u.id, "ucp:sentAt": stamp, "ucp:due": null }); await keepLive(path);
      await logEvent(marketId, { type: "publishing", who: u.id, text: `published ${pg.title}`, target: path });
      out.push({ ...r, ok: true, status: "published" });
    }
  }
  return out;
}
/** Scheduled pages whose time has come go live. Called when CMS screens load (a real backend would run this as a job). */
export async function publishDue(marketId: string): Promise<number> {
  const mk = marketOf(marketId); const now = Date.now(); let n = 0;
  for (const p of await allPages(mk.root).catch(() => [])) {
    const at = typeof p.meta?.["ucp:publishAt"] === "string" ? Date.parse(String(p.meta["ucp:publishAt"])) : NaN;
    if (p.status !== "scheduled" || isNaN(at) || at > now) continue;
    await repo().updateContent(p.path, { status: "published" }); await repo().setProps(`${p.path}/jcr:content`, { "ucp:publishAt": null, "ucp:changedSincePublish": null, "ucp:publishedAt": new Date().toISOString(), "ucp:publishedBy": "system" }); await keepLive(p.path);
    await logEvent(marketId, { type: "publishing", who: "system", text: `published ${p.title} (scheduled)`, target: p.path }); n++;
  }
  return n;
}

/* ---------------- review chain: the business review as ordered steps ----------------
   The author lists who reviews it, in order: groups (anyone in the group, or chosen people) and
   single people. The page waits for one step at a time; Approve moves it to the next, the last
   Approve makes it Ready to publish. Request changes sends it back to the author, and when it is
   sent again the chain starts from step 1. Nothing is saved per market: each page has its own. */
import { type ChainStep, type ReviewChain, chainOf, stepDeciders } from "@/lib/ucp/types";
const stepProps = (c: ReviewChain): NodeProps => { const s = c.steps[c.step];
  return s.kind === "group" ? { "ucp:reviewGroups": JSON.stringify([s.name]), "ucp:taskAssignee": null, "ucp:taskKind": null } : { "ucp:reviewGroups": "[]", "ucp:taskAssignee": s.id ?? null, "ucp:taskKind": "BizReview" }; };
export async function startReviewChain(marketId: string, path: string, steps: ChainStep[], note: string, u: User): Promise<ReviewChain> {
  const pg = await repo().getPage(path); if (!pg) throw new RepoError(404, "Page not found", path);
  if (pg.status !== "bizreview") throw new RepoError(409, "Send the page for review first", path);
  const clean = steps.filter((s) => s && (s.kind === "person" ? !!s.id : s.members?.length)).slice(0, 10);
  if (!clean.length) throw new RepoError(400, "Add at least one reviewer");
  const c: ReviewChain = { steps: clean, step: 0, note: note.trim() || undefined, by: u.id, at: new Date().toISOString(), history: [] };
  await repo().setProps(`${path}/jcr:content`, { "ucp:chain": JSON.stringify(c), ...stepProps(c) });
  await logEvent(marketId, { type: "content", who: u.id, text: `sent ${pg.title} for review: ${clean.map((s) => s.name).join(" → ")}`, target: path });
  return c;
}
export async function decideReviewChain(marketId: string, path: string, decision: "approve" | "changes", note: string, u: User): Promise<{ status: string; chain: ReviewChain }> {
  const pg = await repo().getPage(path); if (!pg) throw new RepoError(404, "Page not found", path);
  const c = chainOf(pg.meta); if (!c || pg.status !== "bizreview") throw new RepoError(409, "This page is not waiting for a review step", path);
  const s = c.steps[c.step]; if (!(u.role === "admin" || stepDeciders(s).includes(u.id))) throw new RepoError(403, `It is ${s.name}'s turn`, path);
  if (decision === "changes" && !note.trim()) throw new RepoError(400, "Say what needs to change");
  const at = new Date().toISOString(); c.history = [...c.history, { step: c.step, who: u.id, decision, note: note.trim() || undefined, at }];
  if (decision === "changes") {
    c.step = 0; // sent again → the chain starts over from step 1
    await repo().updateContent(path, { status: "draft" });
    await repo().setProps(`${path}/jcr:content`, { "ucp:chain": JSON.stringify(c), "ucp:reviewGroups": "[]", "ucp:taskAssignee": null, "ucp:taskKind": null, "ucp:draftPhase": "build", "ucp:assignee": null, "ucp:authorReviewedBy": null, "ucp:changesRequested": JSON.stringify({ who: u.id, note: note.trim(), at, step: s.name }) });
    await addComment(path, u, `Changes requested (${s.name}): ${note.trim()}`, undefined, { stage: "bizreview" }).catch(() => {}); // the author reads it in Comments
    await logEvent(marketId, { type: "content", who: u.id, text: `asked for changes on ${pg.title} (${s.name}): ${note.trim()}`, target: path });
    return { status: "draft", chain: c };
  }
  if (c.step + 1 >= c.steps.length) {
    await repo().updateContent(path, { status: "approved" });
    await repo().setProps(`${path}/jcr:content`, { "ucp:chain": JSON.stringify(c), "ucp:reviewGroups": "[]", "ucp:taskAssignee": null, "ucp:taskKind": null, "ucp:approvedBy": u.id });
    await logEvent(marketId, { type: "content", who: u.id, text: `approved ${pg.title} (${s.name}, last step) · ready to publish`, target: path });
    return { status: "approved", chain: c };
  }
  c.step += 1; await repo().setProps(`${path}/jcr:content`, { "ucp:chain": JSON.stringify(c), ...stepProps(c) });
  await logEvent(marketId, { type: "content", who: u.id, text: `approved ${pg.title} (${s.name}) · now with ${c.steps[c.step].name}`, target: path });
  return { status: "bizreview", chain: c };
}

/* ---------------- quick publish: a publisher skips the review for a small fix ----------------
   Goes live now from Draft. "What changed" is required; the Audit log marks it "workflow skipped"
   and names the people who were told. Must-fix problems are checked in the editor before this runs. */
export async function quickPublish(marketId: string, path: string, opts: { note?: string; notify?: string[] }, u: User): Promise<PublishResult> {
  const mk = marketOf(marketId); const pg = await repo().getPage(path); if (!pg) throw new RepoError(404, "Page not found", path);
  if (!can(u, "publish", path, mk.root)) throw new RepoError(403, "Quick publish is for publishers", path);
  const note = (opts.note ?? "").trim(); if (!note) throw new RepoError(400, "Say what changed");
  if (!["draft", "failed", "approved"].includes(pg.status)) throw new RepoError(409, pg.status === "published" ? "Already live" : "The page is in review: finish or withdraw the review first", path);
  const prev = pg.status; await repo().updateContent(path, { status: "approved" });
  const [r] = await publishPages(marketId, [path], {}, u);
  if (!r?.ok) { await repo().updateContent(path, { status: prev }); throw new RepoError(409, r?.reason ?? "Could not publish", path); }
  const names = await Promise.all((opts.notify ?? []).map((id) => userName(id)));
  await repo().setProps(`${path}/jcr:content`, { "ucp:quickPublish": JSON.stringify({ note, by: u.id, at: new Date().toISOString(), notify: opts.notify ?? [] }) });
  await logEvent(marketId, { type: "publishing", who: u.id, text: `quick published ${pg.title} · workflow skipped · ${note}${names.length ? ` · told ${names.join(", ")}` : ""}`, target: path });
  return r;
}

/* ---------------- unpublishing: take a live page offline now or at a date ----------------
   The draft is kept (status goes back to Draft, the live copy is dropped), so the page can be
   published again through the normal workflow. A reason is required and goes to the Audit log. */
export type UnpublishResult = { path: string; title: string; ok: boolean; status?: string; reason?: string; at?: string };
export async function unpublishPages(marketId: string, paths: string[], opts: { at?: string; cancel?: boolean; reason?: string }, u: User): Promise<UnpublishResult[]> {
  const mk = marketOf(marketId); const at = opts.at ? new Date(opts.at) : undefined; const why = (opts.reason ?? "").trim();
  if (at && isNaN(at.getTime())) throw new RepoError(400, "That date is not valid", opts.at);
  if (!opts.cancel && !why) throw new RepoError(400, "Say why the page goes offline");
  const schedule = !!at && at.getTime() > Date.now() + 60_000; const out: UnpublishResult[] = [];
  for (const path of [...new Set(paths)]) {
    const pg = await repo().getPage(path).catch(() => undefined);
    if (!pg) { out.push({ path, title: path, ok: false, reason: "Page not found" }); continue; }
    const r = { path, title: pg.title };
    if (!can(u, "publish", path, mk.root)) { out.push({ ...r, ok: false, reason: "You don't have Publish on this page" }); continue; }
    if (opts.cancel) {
      if (!str(pg.meta?.["ucp:unpublishAt"])) { out.push({ ...r, ok: false, reason: "No unpublish is scheduled" }); continue; }
      await repo().setProps(`${path}/jcr:content`, { "ucp:unpublishAt": null, "ucp:unpublishReason": null });
      await logEvent(marketId, { type: "publishing", who: u.id, text: `cancelled the scheduled unpublish of ${pg.title}`, target: path }); out.push({ ...r, ok: true, status: pg.status }); continue;
    }
    if (pg.status !== "published") { out.push({ ...r, ok: false, reason: "Not live" }); continue; }
    if (schedule) {
      await repo().setProps(`${path}/jcr:content`, { "ucp:unpublishAt": at!.toISOString(), "ucp:unpublishReason": why, "ucp:unpublishBy": u.id });
      await logEvent(marketId, { type: "publishing", who: u.id, text: `scheduled ${pg.title} to go offline on ${at!.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" })} · ${why}`, target: path });
      out.push({ ...r, ok: true, status: "published", at: at!.toISOString() });
    } else { await takeOffline(marketId, path, pg.title, `${why} · approval skipped`, u.id); out.push({ ...r, ok: true, status: "draft" }); }
  }
  return out;
}
/* Unpublish with approval: the request sits on the page until one of the approvers decides. Approve takes
   it offline now (or schedules it for the date asked); Not approved needs a reason and leaves it live. */
export async function requestUnpublish(marketId: string, paths: string[], approver: UnpublishRequest["approver"], reason: string, when: string | undefined, u: User): Promise<UnpublishResult[]> {
  const mk = marketOf(marketId); if (!approver?.name || !approver.members?.length) throw new RepoError(400, "Choose who approves it"); if (!reason.trim()) throw new RepoError(400, "Say why the page goes offline");
  const at = when ? new Date(when) : undefined; if (at && isNaN(at.getTime())) throw new RepoError(400, "That date is not valid", when);
  const out: UnpublishResult[] = [];
  for (const path of [...new Set(paths)]) {
    const pg = await repo().getPage(path).catch(() => undefined); if (!pg) { out.push({ path, title: path, ok: false, reason: "Page not found" }); continue; }
    const r = { path, title: pg.title };
    if (!can(u, "edit", path, mk.root)) { out.push({ ...r, ok: false, reason: "You can't edit this page" }); continue; }
    if (pg.status !== "published") { out.push({ ...r, ok: false, reason: "Not live" }); continue; }
    const req: UnpublishRequest = { approver: { kind: approver.kind === "group" ? "group" : "person", name: approver.name, id: approver.id, members: approver.members }, by: u.id, at: new Date().toISOString(), reason: reason.trim(), when: at?.toISOString() };
    await repo().setProps(`${path}/jcr:content`, { "ucp:unpublishRequest": JSON.stringify(req) });
    await logEvent(marketId, { type: "publishing", who: u.id, text: `asked ${req.approver.name} to approve taking ${pg.title} offline · ${req.reason}`, target: path });
    out.push({ ...r, ok: true, status: "published" });
  }
  return out;
}
export const unpublishRequestOf = (meta: Record<string, unknown> | undefined) => json<UnpublishRequest | undefined>(meta?.["ucp:unpublishRequest"], undefined);
export async function decideUnpublish(marketId: string, path: string, decision: "approve" | "reject" | "withdraw", note: string, u: User): Promise<{ status: string; at?: string }> {
  const pg = await repo().getPage(path).catch(() => undefined); if (!pg) throw new RepoError(404, "Page not found", path);
  const req = unpublishRequestOf(pg.meta); if (!req) throw new RepoError(409, "Nothing is waiting for approval", path);
  const clear = () => repo().setProps(`${path}/jcr:content`, { "ucp:unpublishRequest": null });
  if (decision === "withdraw") { if (req.by !== u.id && u.role !== "admin") throw new RepoError(403, "Only the person who asked can withdraw it"); await clear(); await logEvent(marketId, { type: "publishing", who: u.id, text: `withdrew the request to take ${pg.title} offline`, target: path }); return { status: pg.status }; }
  if (!(u.role === "admin" || req.approver.members.includes(u.id))) throw new RepoError(403, `Waiting for ${req.approver.name}`);
  if (decision === "reject") { if (!note.trim()) throw new RepoError(400, "Say why"); await clear(); await addComment(path, u, `Not approved to take offline: ${note.trim()}`); await logEvent(marketId, { type: "publishing", who: u.id, text: `did not approve taking ${pg.title} offline: ${note.trim()}`, target: path }); return { status: pg.status }; }
  await clear(); const why = `${req.reason} · approved by ${u.name}`;
  if (req.when && Date.parse(req.when) > Date.now() + 60_000) {
    await repo().setProps(`${path}/jcr:content`, { "ucp:unpublishAt": req.when, "ucp:unpublishReason": why, "ucp:unpublishBy": req.by });
    await logEvent(marketId, { type: "publishing", who: u.id, text: `approved taking ${pg.title} offline on ${new Date(req.when).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" })}`, target: path });
    return { status: "published", at: req.when };
  }
  await takeOffline(marketId, path, pg.title, why, u.id); return { status: "draft" };
}
/** Pages waiting for an unpublish approval that concern this person (approver, the one who asked, or admin). */
export async function unpublishApprovalTasks(marketId: string, u: User): Promise<{ path: string; title: string; req: UnpublishRequest; byName: string }[]> {
  const mk = marketOf(marketId); const out: { path: string; title: string; req: UnpublishRequest; byName: string }[] = [];
  for (const p of await allPages(mk.root).catch(() => [])) { const req = unpublishRequestOf(p.meta); if (!req || p.status !== "published") continue;
    if (u.role === "admin" || req.approver.members.includes(u.id) || req.by === u.id) out.push({ path: p.path, title: p.title, req, byName: await userName(req.by) }); }
  return out;
}
async function takeOffline(marketId: string, path: string, title: string, why: string, who: string) {
  await snapshotVersion(path, "before: unpublished", who);
  await repo().updateContent(path, { status: "draft" });
  await repo().setProps(`${path}/jcr:content`, { "ucp:unpublishAt": null, "ucp:unpublishReason": null, "ucp:unpublishBy": null, "ucp:liveComponents": null, "ucp:liveTitle": null, "ucp:liveAt": null, "ucp:changedSincePublish": null, "ucp:unpublishedAt": new Date().toISOString(), "ucp:unpublishedBy": who, "ucp:unpublishedReason": why });
  await logEvent(marketId, { type: "publishing", who, text: `unpublished ${title} · ${why}`, target: path });
}
/** Scheduled unpublishes whose time has come go offline. Runs with publishDue when CMS screens load. */
export async function unpublishDue(marketId: string): Promise<number> {
  const mk = marketOf(marketId); const now = Date.now(); let n = 0;
  for (const p of await allPages(mk.root).catch(() => [])) {
    const at = Date.parse(str(p.meta?.["ucp:unpublishAt"])); if (p.status !== "published" || isNaN(at) || at > now) continue;
    await takeOffline(marketId, p.path, p.title, str(p.meta?.["ucp:unpublishReason"]) || "scheduled", "system"); n++;
  }
  return n;
}
/** Pages that link to any of `paths` (they would show "page not found" once those go offline). */
export async function linksTo(marketId: string, paths: string[]): Promise<{ path: string; title: string; count: number }[]> {
  const mk = marketOf(marketId); const rels = paths.map((p) => p.replace(mk.root, "")).filter(Boolean);
  const needles = rels.flatMap((r) => { const parts = r.split("/").filter(Boolean); return [r, parts.length > 1 ? "/" + parts.slice(1).join("/") : r]; }); // links may leave out the top section
  const out: { path: string; title: string; count: number }[] = [];
  for (const s of await allPages(mk.root).catch(() => [])) {
    if (s.isFolder || paths.includes(s.path)) continue; const pg = await repo().getPage(s.path).catch(() => undefined); if (!pg) continue;
    const body = JSON.stringify(pg.components ?? []); let count = 0;
    for (const n of new Set(needles)) { const esc = n.replace(/[.*+?^$|()[\]{}\\]/g, "\\$&"); count += (body.match(new RegExp(esc + "(?![\\w-])", "g")) ?? []).length; }
    if (count) out.push({ path: s.path, title: s.title, count });
  }
  return out;
}

/* ---- design patterns: built-in ones from code, saved ones as nodes under /conf/hsbc/patterns.
   A built-in one a site admin archived, deleted or limited to some markets gets an override node with the same id ("ucp:builtin"). ---- */
const toPattern = (n: RepoNode): DesignPattern => { const a = json<DesignPattern["archived"] | null>(n.properties["ucp:archived"], null); return { id: n.name, name: str(n.properties["jcr:title"], n.name), desc: str(n.properties["jcr:description"]), parts: json<PatternPart[]>(n.properties["ucp:parts"], []), by: str(n.properties["ucp:by"]), byName: str(n.properties["ucp:byName"]), created: str(n.properties["jcr:created"]), markets: json<string[]>(n.properties["ucp:markets"], []), ...(a ? { archived: a } : {}) }; };
const isOverride = (n: RepoNode) => n.properties["ucp:builtin"] === true || n.properties["ucp:builtin"] === "true";
/** Every pattern (saved + built-in with its overrides), deleted built-ins left out. */
async function allPatterns(): Promise<DesignPattern[]> {
  const nodes = await kids(PATHS.patterns, 1); const over = new Map(nodes.filter(isOverride).map((n) => [n.name, n]));
  const saved = nodes.filter((n) => !isOverride(n)).map(toPattern).sort((a, b) => (b.created ?? "").localeCompare(a.created ?? ""));
  const builtIn = BUILT_IN_PATTERNS.flatMap((p) => { const o = over.get(p.id); if (!o) return [p]; if (o.properties["ucp:deleted"] === true || o.properties["ucp:deleted"] === "true") return [];
    const a = json<DesignPattern["archived"] | null>(o.properties["ucp:archived"], null); const m = o.properties["ucp:markets"] !== undefined ? json<string[]>(o.properties["ucp:markets"], []) : p.markets; return [{ ...p, markets: m, ...(a ? { archived: a } : {}) }]; });
  return [...saved, ...builtIn];
}
const forMarket = (p: DesignPattern, marketId: string) => !p.markets?.length || p.markets.includes(marketId);
/** Patterns this market sees (archived ones included, flagged, so they can be restored). */
export async function listPatterns(marketId: string): Promise<DesignPattern[]> { return (await allPatterns()).filter((p) => forMarket(p, marketId)); }
const cleanMarkets = (m: unknown) => (Array.isArray(m) ? m.filter((x): x is string => typeof x === "string" && MARKETS.some((k) => k.id === x)) : []);
const ensureFolder = async () => { if (!(await repo().getNode(PATHS.patterns, 0).catch(() => undefined))) await repo().createNode(PATHS.patterns, "sling:Folder", { "jcr:title": "Design patterns" }); };
export async function savePattern(input: { name: string; desc?: string; parts: PatternPart[]; markets?: string[] }, u: User): Promise<DesignPattern> {
  const name = String(input.name ?? "").trim().slice(0, 80); if (!name) throw new RepoError(400, "Give the pattern a name");
  const parts = (input.parts ?? []).filter((x) => x && typeof x.type === "string" && BLOCK_BY_TYPE[x.type]).map((x) => ({ type: x.type, props: x.props && typeof x.props === "object" ? x.props : {} }));
  if (parts.length < 2) throw new RepoError(400, "A pattern needs at least two components");
  const all = await allPatterns();
  if (all.some((p) => p.name.toLowerCase() === name.toLowerCase())) throw new RepoError(409, "A pattern with this name already exists");
  await ensureFolder(); const taken = new Set([...all.map((p) => p.id), ...BUILT_IN_PATTERNS.map((p) => p.id)]);
  let id = slug(name) || "pattern"; let i = 2; while (taken.has(id)) id = `${slug(name) || "pattern"}-${i++}`;
  const n = await repo().createNode(`${PATHS.patterns}/${id}`, "nt:unstructured", { "jcr:title": name, "jcr:description": String(input.desc ?? "").trim().slice(0, 200), "ucp:parts": JSON.stringify(parts), "ucp:markets": JSON.stringify(cleanMarkets(input.markets)), "ucp:by": u.id, "ucp:byName": u.name, "jcr:created": new Date().toISOString() });
  return toPattern(n);
}
/** The node to change: a saved pattern (its author or a site admin), or a built-in one's override node (site admins only). */
async function ownPattern(id: string, u: User): Promise<{ node: RepoNode; builtIn: boolean }> {
  const admin = u.role === "admin" || !!u.perms.root?.manage; const path = `${PATHS.patterns}/${id}`;
  if (BUILT_IN_PATTERNS.some((p) => p.id === id)) {
    if (!admin) throw new RepoError(403, "Only a site admin can change design-system patterns");
    await ensureFolder(); const n = (await repo().getNode(path, 0).catch(() => undefined)) ?? (await repo().createNode(path, "nt:unstructured", { "ucp:builtin": true }));
    return { node: n, builtIn: true };
  }
  const n = await repo().getNode(path, 0).catch(() => undefined); if (!n) throw new RepoError(404, "Pattern not found");
  if (!admin && str(n.properties["ucp:by"]) !== u.id) throw new RepoError(403, "Only the person who saved it (or a site admin) can change it");
  return { node: n, builtIn: false };
}
const findPattern = async (id: string) => (await allPatterns()).find((p) => p.id === id)!;
/** Archive keeps the pattern (restorable); delete removes it for good and is only allowed once it is archived. */
export async function archivePattern(id: string, u: User, archived: boolean): Promise<DesignPattern> {
  const { node } = await ownPattern(id, u); await repo().setProps(node.path, { "ucp:archived": archived ? JSON.stringify({ by: u.id, name: u.name, at: new Date().toISOString() }) : null });
  return findPattern(id);
}
export async function setPatternMarkets(id: string, u: User, markets: string[]): Promise<DesignPattern> {
  const { node } = await ownPattern(id, u); await repo().setProps(node.path, { "ucp:markets": JSON.stringify(cleanMarkets(markets)) }); return findPattern(id);
}
export async function deletePattern(id: string, u: User): Promise<void> {
  const { node, builtIn } = await ownPattern(id, u); if (!str(node.properties["ucp:archived"])) throw new RepoError(409, "Archive the pattern first; only archived patterns can be deleted");
  if (builtIn) await repo().setProps(node.path, { "ucp:deleted": true }); // code-defined: remembered as deleted
  else await repo().deleteNode(node.path);
}

/** People assigned to build a page together (first stage); [{ id, name, at }] in jcr:content ucp:authors. */
export type PageAuthor = { id: string; name: string; at: string };
export const pageAuthors = (meta?: NodeProps): PageAuthor[] => json<PageAuthor[]>(meta?.["ucp:authors"], []).filter((a) => a && typeof a.id === "string");

