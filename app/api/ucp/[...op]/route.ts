import { NextRequest, NextResponse } from "next/server";
import { repo, RepoError } from "@/lib/repo";
import { allPages } from "@/lib/server/pages";
import { jiraState, jiraComment, sendCommentToJira, setJiraIntegrate, syncJira, deleteJiraEntry, pageAuthors, listPatterns, savePattern, deletePattern, archivePattern, setPatternMarkets, compareSides, filesForPublish, publishAssets, pageReferences, relinkPages, guestMayDecide, createReviewLink, reviewGroups, shareWithGroup, reviewByToken, STAGE_LABEL, listComments, addComment, setCommentPin, setCommentResolved, deleteComment, KIND_OF_STATUS, permOfKind, listTasks, notifications, listAssets, listUsers, createAsset, logEvent, me, listTemplates, listModels, listVersions, restoreVersion, snapshotVersion, listModelVersions, readLogFor, publishPages, quickPublish, requestAssetApproval, decideAssetApproval, requestUnpublish, decideUnpublish, quickPublishAsset, unpublishAsset, archiveAsset, assetApprovalTasks, assetApprovers, mayPublishAsset, clearAssetApproval, startReviewChain, decideReviewChain, unpublishPages, linksTo, moveModel, moveEntity, createModelFolder, renameModelFolder, deleteModelFolder, listEntityFolders, createEntityFolder, renameEntityFolder, deleteEntityFolder, saveModelDraft, publishModel, restoreModelVersion, createModel, duplicateModel, deleteModel, listEntities, getEntity, createEntity, saveEntity, publishEntity, deleteEntity, entityUsage, resolveBindings, reviewerOptions, autoAssignee, userName } from "@/lib/server/ucp";
import { can } from "@/lib/ucp/perms";
import { jiraUrl, jiraLabel } from "@/lib/ucp/jira";
import { SESSION_COOKIE, sessionUserId } from "@/lib/server/session";
import { PATHS } from "@/lib/ucp/paths";
import { CY } from "@/lib/ucp/seed";
import { market } from "@/lib/markets";
import type { TaskKind } from "@/lib/ucp/types";

/**
 * Derived, market-scoped reads and a few multi-step actions the UI needs. Everything persists through the repo port.
 *   GET  /api/ucp/tasks?market=            Task[]
 *   GET  /api/ucp/me                       User (signed-in user, resolved from repo identity)
 *   GET  /api/ucp/assets?market=           Asset[]
 *   GET  /api/ucp/notifications?market=    Notification[]
 *   GET  /api/ucp/search?market=&q=        { pages, assets, users, templates, models }
 *   GET  /api/ucp/log?market=              AuditEvent[]
 *   POST /api/ucp/log?market=              { type, text, target, level }   explicit audit line
 *   POST /api/ucp/upload?market=&folder=   multipart files → Asset[] (data URL kept for images ≤ 1.5 MB)
 *   POST /api/ucp/translate?market=        { pages: string[], langs: string[], review: boolean, dest?: string } → created paths
 */
const problem = (e: unknown) => { const err = e instanceof RepoError ? e : new RepoError(500, e instanceof Error ? e.message : "Unexpected error"); return NextResponse.json({ type: "about:blank", title: err.message, status: err.status, detail: err.detail }, { status: err.status, headers: { "Content-Type": "application/problem+json" } }); };

async function handle(req: NextRequest, ctx: { params: Promise<{ op: string[] }> }) {
  const { op } = await ctx.params; const o = op.join("/"); const q = req.nextUrl.searchParams; const mid = q.get("market") ?? "uk"; const rid = crypto.randomUUID();
  const ok = (b: unknown, status = 200) => NextResponse.json(b, { status, headers: { "X-Request-Id": rid } });
  try {
    if (o === "tasks") return ok(await listTasks(mid));
    /* ---- design patterns: groups of components saved together ---- */
    if (o === "patterns" && req.method === "GET") return ok(await listPatterns(mid));
    if (o === "patterns/archive" && req.method === "POST") { const u = await me(); const { id, archived } = await req.json() as { id: string; archived: boolean }; const p = await archivePattern(id, u, archived); await logEvent(mid, { type: "content", text: `${archived ? "archived" : "restored"} the design pattern ${p.name}`, requestId: rid }); return ok(p); }
    if (o === "patterns/markets" && req.method === "POST") { const u = await me(); const { id, markets } = await req.json() as { id: string; markets: string[] }; const p = await setPatternMarkets(id, u, markets); await logEvent(mid, { type: "content", text: `set where the design pattern ${p.name} is available: ${p.markets?.length ? p.markets.join(", ") : "all markets"}`, requestId: rid }); return ok(p); }
    if (o === "patterns" && req.method === "POST") { const u = await me(); const body = await req.json() as { name: string; desc?: string; parts: { type: string; props: Record<string, unknown> }[]; markets?: string[] }; const p = await savePattern(body, u); await logEvent(mid, { type: "content", text: `saved the design pattern ${p.name} (${p.parts.length} components)`, requestId: rid }); return ok(p, 201); }
    if (o === "patterns" && req.method === "DELETE") { const u = await me(); const id = q.get("id") ?? ""; await deletePattern(id, u); await logEvent(mid, { type: "content", text: `permanently deleted the design pattern ${id}`, requestId: rid }); return ok({ ok: true }); }
    /* ---- content entities: reading is open; writing needs Edit on the market (authors create content, admins define models) ---- */
    if (o.startsWith("entities")) {
      const u = await me(); const mk = market(mid); const path = q.get("path") ?? "";
      if (o === "entities" && req.method === "GET") return ok(await listEntities(mid, q.get("model") ?? undefined));
      if (o === "entities/get" && req.method === "GET") { const e = await getEntity(path); return e ? ok({ ...e, usedOn: ((await entityUsage(mid))[path] ?? []).map((p) => p.path) }) : problem(new RepoError(404, "Entity not found", path)); }
      if (o === "entities/resolve" && req.method === "POST") return ok(await resolveBindings(await req.json(), q.get("published") === "true"));
      if (req.method !== "GET" && !can(u, "edit", mk.root, mk.root)) return problem(new RepoError(403, "You don't have Edit on this market", `Signed in as ${u.name}`));
      if (o === "entities/create" && req.method === "POST") { const b = await req.json(); const e = await createEntity(mid, b.model, b.title, b.values ?? {}, u.id, typeof b.folder === "string" ? b.folder : ""); await logEvent(mid, { type: "content", text: `created ${b.model} entity “${e.title}”`, target: e.path, requestId: rid }); return ok(e, 201); }
      if (o === "entities/save" && req.method === "POST") { const e = await saveEntity(path, await req.json(), u.id); await logEvent(mid, { type: "content", text: `saved ${e.model} entity “${e.title}”`, target: e.path, requestId: rid }); return ok(e); }
      if (o === "entities/publish" && req.method === "POST") { const e = await publishEntity(path, u.id); const n = ((await entityUsage(mid))[path] ?? []).length; await logEvent(mid, { type: "publishing", text: `published ${e.model} entity “${e.title}”${n ? ` (updates ${n} page${n === 1 ? "" : "s"})` : ""}`, target: e.path, requestId: rid }); return ok(e); }
      if (o === "entities/folders" && req.method === "GET") return ok(await listEntityFolders(mid));
      if (o.startsWith("entities/folders/") && req.method === "POST") { const b = await req.json(); const act = o.slice(17);
        const r = act === "create" ? await createEntityFolder(mid, b.model, b.name) : act === "rename" ? await renameEntityFolder(mid, b.model, b.from, b.to) : act === "delete" ? await deleteEntityFolder(mid, b.model, b.name) : null;
        if (!r) return problem(new RepoError(404, "Unknown operation", o)); await logEvent(mid, { type: "content", text: act === "rename" ? `renamed entity folder “${b.from}” to “${b.to}” in ${b.model}` : `${act === "create" ? "created" : "deleted"} entity folder “${b.name}” in ${b.model}`, target: "entities", requestId: rid }); return ok(r); }
      if (o === "entities/move" && req.method === "POST") { const r = await moveEntity(mid, path, await req.json(), u.id); await logEvent(mid, { type: "content", text: `moved entity “${r.entity.title}” to ${r.entity.model}${r.rebound ? ` (re-linked ${r.rebound} page${r.rebound === 1 ? "" : "s"})` : ""}`, target: r.entity.path, requestId: rid }); return ok(r); }
      if (o === "entities/delete" && req.method === "POST") { const used = (await entityUsage(mid))[path] ?? []; if (used.length) return problem(new RepoError(409, `Used on ${used.length} page${used.length === 1 ? "" : "s"}`, "Remove it from those pages first")); await deleteEntity(path); await logEvent(mid, { type: "content", text: `deleted entity ${path.split("/").pop()}`, target: "models", requestId: rid }); return ok({ ok: true }); }
    }
    /* ---- page bindings ({{alias.field}}) ---- */
    if (o === "bindings" && req.method === "POST") { const u = await me(); const mk = market(mid); const path = q.get("path") ?? ""; if (!can(u, "edit", path, mk.root)) return problem(new RepoError(403, "You don't have Edit on this page", `Signed in as ${u.name}`)); const b = await req.json(); await repo().setProps(`${path}/jcr:content`, { "ucp:bindings": JSON.stringify(b) }); await logEvent(mid, { type: "content", text: `linked ${Object.keys(b).length} content entit${Object.keys(b).length === 1 ? "y" : "ies"} to ${path.split("/").pop()}`, target: path, requestId: rid }); return ok(b); }
    /* ---- review assignment ---- */
    if (o === "reviewers" && req.method === "GET") return ok(await reviewerOptions(mid, q.get("path") ?? ""));
    if (o === "review/send" && req.method === "POST") {
      const u = await me(); const mk = market(mid); const path = q.get("path") ?? ""; const { note } = await req.json() as { note?: string };
      if (!can(u, "edit", path, mk.root)) return problem(new RepoError(403, "You don't have Edit on this page", `Signed in as ${u.name}`));
      // the page goes to the Backlog: nobody is assigned, any reviewer takes it (My tasks → Backlog → Assign to me)
      const pick = (await reviewerOptions(mid, path)).length > 0;
      if (!pick) return problem(new RepoError(400, "Nobody can review this page", "Ask a site admin to grant Review & approve on this folder"));
      const r = repo(); const before = await r.getPage(path); if (!before) return problem(new RepoError(404, "Page not found", path));
      const due = new Date(); due.setDate(due.getDate() + 3);
      await r.updateContent(path, { status: "review" }); await r.setProps(`${path}/jcr:content`, { "ucp:sentBy": u.id, "ucp:requestedBy": u.id, "ucp:sentAt": new Date().toISOString(), "ucp:due": due.toISOString(), "ucp:assignee": null, "ucp:assignedBy": null, "ucp:reviewNote": note || null });
      await logEvent(mid, { type: "content", text: `sent ${before.title} for review · open to all reviewers in the Backlog`, target: path, requestId: rid });
      return ok({ assignee: "", assigneeName: "" });
    }
    /* ---- review links: a link (or e-mail) that opens the review screen for the current stage ---- */
    if (o === "review/link" && req.method === "POST") {
      const u = await me(); const path = q.get("path") ?? ""; const root = market(mid).root; const admin = u.role === "admin" || !!u.perms.root?.manage;
      if (!(admin || can(u, "edit", path, root) || can(u, "review", path, root))) return problem(new RepoError(403, "Only people working on this page can share it for review"));
      const { email } = await req.json() as { email?: string }; const r = await createReviewLink(mid, path, u, email); const pg = await repo().getPage(path);
      if (r.created || r.assigned) await logEvent(mid, { type: "content", text: `shared ${pg?.title ?? path} for ${STAGE_LABEL[r.stage].toLowerCase()}${email ? ` with ${email}` : " by link"}${r.assigned ? ` (assigned to ${r.assigned})` : ""}`, target: path, requestId: rid });
      return ok({ ...r, url: `/review/${r.token}` });
    }
    /* ---- business review for a whole team: list the teams, give one access ---- */
    if (o === "review/groups" && req.method === "GET") return ok(await reviewGroups(mid, q.get("path") ?? ""));
    if (o === "review/group" && req.method === "POST") {
      const u = await me(); const path = q.get("path") ?? ""; const root = market(mid).root; const admin = u.role === "admin" || !!u.perms.root?.manage;
      if (!(admin || can(u, "edit", path, root) || can(u, "review", path, root))) return problem(new RepoError(403, "Only people working on this page can share it for review"));
      const { team } = await req.json() as { team?: string }; const r = await shareWithGroup(mid, path, u, String(team ?? "")); const pg = await repo().getPage(path);
      if (r.created) await logEvent(mid, { type: "content", text: `gave the ${team} group (${r.members.length} ${r.members.length === 1 ? "person" : "people"}) access to the ${r.stage === "draft" ? "draft" : "business review"} of ${pg?.title ?? path}`, target: path, requestId: rid });
      return ok({ ...r, url: `/review/${r.token}` });
    }
    /* ---- the business decides through the link (no UCP account needed): sign off, or back to the author ---- */
    if (o === "review/decide" && req.method === "POST") {
      const token = q.get("token") ?? ""; const hit = await reviewByToken(token); if (!hit) return problem(new RepoError(404, "This review link does not exist"));
      if (!hit.open || hit.link.stage !== "bizreview" || hit.page.status !== "bizreview") return problem(new RepoError(409, "This business review is finished", "The page has moved on"));
      const b = await req.json() as { decision?: string; name?: string; email?: string; note?: string }; const signed = await sessionUserId();
      const name = (b.name ?? "").trim().slice(0, 80); const mail = (b.email ?? "").trim().slice(0, 120);
      if (!signed && (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail))) return problem(new RepoError(400, "Add your name and e-mail so the team knows who decided"));
      const who = signed ? await me() : { id: `guest:${mail.toLowerCase()}`, name };
      /* only the people the review was sent to decide (a plain link is for comments); signed-in users need Review, or site admin */
      if (signed) { const u = who as Awaited<ReturnType<typeof me>>; const admin = u.role === "admin" || !!u.perms.root?.manage; const meta = hit.page.meta ?? {}; const assigned = meta["ucp:taskKind"] === "BizReview" && typeof meta["ucp:taskAssignee"] === "string" ? String(meta["ucp:taskAssignee"]) : "";
        if (!admin && (!can(u, "review", hit.page.path, hit.market.root) || (assigned ? assigned !== u.id : meta["ucp:authorReviewedBy"] === u.id))) return problem(new RepoError(403, "You can comment, but someone else signs this page off")); }
      else { const g = await guestMayDecide(hit.link, hit.page.meta ?? {}, mail); if (!g.ok) return problem(new RepoError(403, "Only the people this review was sent to can decide", g.why)); }
      const path = hit.page.path; const signoff = b.decision === "signoff"; if (!signoff && b.decision !== "reauthor") return problem(new RepoError(400, "Sign off or reauthor"));
      await snapshotVersion(path, signoff ? "before: signed off" : "before: sent back to the author", who.id);
      await repo().updateContent(path, { status: signoff ? "approved" : "draft" });
      const now = new Date().toISOString();
      await repo().setProps(`${path}/jcr:content`, signoff
        ? { "ucp:approvedBy": who.id, "ucp:approvedByName": who.name, "ucp:sentBy": who.id, "ucp:sentAt": now, "ucp:due": null }
        : { "ucp:draftPhase": "build", "ucp:reauthorBy": who.id, "ucp:reauthorAt": now, "ucp:sentBy": who.id, "ucp:sentAt": now, "ucp:assignee": null, "ucp:authorReviewedBy": null, "ucp:taskAssignee": null, "ucp:taskKind": null, "ucp:reviewGroups": null, "ucp:remindedAt": null, "ucp:due": null });
      if (b.note?.trim()) await addComment(path, who, b.note, undefined, { stage: "bizreview", guest: !signed });
      await logEvent(hit.marketId, { type: signoff ? "publishing" : "content", who: signed ? undefined : "system", text: `${signed ? "" : `${name} (${mail}) `}${signoff ? "signed off" : "sent back to the author"} ${hit.page.title} through the business review link`, target: path, requestId: rid });
      return ok({ decision: signoff ? "signoff" : "reauthor", by: who.name, at: now });
    }
    if (o === "review/comment" && req.method === "POST") {
      const token = q.get("token") ?? ""; const hit = await reviewByToken(token); if (!hit) return problem(new RepoError(404, "This review link does not exist"));
      if (!hit.open) return problem(new RepoError(409, "This review is finished", "The page has moved on; ask the author for a new link"));
      const b = await req.json() as { text?: string; name?: string; email?: string; block?: { id: string; label: string; field?: string } }; const signed = await sessionUserId();
      const name = (b.name ?? "").trim().slice(0, 80); const mail = (b.email ?? "").trim().slice(0, 120);
      if (!signed && (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail))) return problem(new RepoError(400, "Add your name and e-mail so the team knows who commented"));
      const who = signed ? await me() : { id: `guest:${mail.toLowerCase()}`, name };
      const r = await addComment(hit.page.path, who, b.text ?? "", undefined, { stage: hit.link.stage, guest: !signed, block: b.block });
      await logEvent(hit.marketId, { type: "content", who: signed ? undefined : "system", text: `${signed ? "" : `${name} (${mail}) `}commented during ${STAGE_LABEL[hit.link.stage].toLowerCase()} of ${hit.page.title}: “${String(b.text ?? "").trim().slice(0, 60)}”`, target: hit.page.path, requestId: rid });
      return ok(r);
    }
    /* ---- take a waiting author's review: anyone with Review assigns it to themselves (a page nobody has taken yet) ---- */
    if (o === "review/claim" && req.method === "POST") {
      const u = await me(); const path = q.get("path") ?? ""; const pg = await repo().getPage(path);
      if (!pg) return problem(new RepoError(404, "Page not found", path));
      if (pg.status !== "review") return problem(new RepoError(409, "The page is not waiting for a reviewer any more"));
      if (!can(u, "review", path, market(mid).root)) return problem(new RepoError(403, "You don't have Review & approve on this page"));
      const cur = typeof pg.meta?.["ucp:assignee"] === "string" ? String(pg.meta["ucp:assignee"]) : "";
      if (cur && cur !== u.id) return problem(new RepoError(409, `Already assigned to ${await userName(cur)}`));
      if (String(pg.meta?.["ucp:requestedBy"] || pg.meta?.["ucp:sentBy"] || "") === u.id && !(u.role === "admin" || u.perms.root?.manage)) return problem(new RepoError(403, "You wrote this page, so someone else reviews it", "Another reviewer takes it from the Backlog"));
      await repo().setProps(`${path}/jcr:content`, { "ucp:assignee": u.id, "ucp:assignedBy": u.id });
      await logEvent(mid, { type: "content", text: `took the author's review of ${pg.title}`, target: path, requestId: rid });
      return ok({ assignee: u.id, assigneeName: u.name });
    }
    /* ---- give an author's review back: the reviewer (or a site admin) returns a page not started yet to the Backlog ---- */
    if (o === "review/release" && req.method === "POST") {
      const u = await me(); const path = q.get("path") ?? ""; const pg = await repo().getPage(path);
      if (!pg) return problem(new RepoError(404, "Page not found", path));
      if (pg.status !== "review") return problem(new RepoError(409, "The review has already started", "Only a review that is not started yet can go back to the Backlog"));
      const cur = typeof pg.meta?.["ucp:assignee"] === "string" ? String(pg.meta["ucp:assignee"]) : "";
      if (!cur) return problem(new RepoError(409, "The page is already in the Backlog"));
      const admin = u.role === "admin" || !!u.perms.root?.manage;
      if (cur !== u.id && !admin) return problem(new RepoError(403, "Only the assigned reviewer or a site admin can put it back in the Backlog"));
      await repo().setProps(`${path}/jcr:content`, { "ucp:assignee": null, "ucp:assignedBy": null });
      await logEvent(mid, { type: "content", text: `put ${pg.title} back in the Backlog${cur !== u.id ? ` (was assigned to ${await userName(cur)})` : ""}`, target: path, requestId: rid });
      return ok({ ok: true });
    }
    /* ---- take a business review that nobody has taken yet (Waiting for business review assignment → In business review) ---- */
    if (o === "bizreview/claim" && req.method === "POST") {
      const u = await me(); const path = q.get("path") ?? ""; const pg = await repo().getPage(path); const admin = u.role === "admin" || !!u.perms.root?.manage;
      if (!pg) return problem(new RepoError(404, "Page not found", path));
      if (pg.status !== "bizreview") return problem(new RepoError(409, "The page is not waiting for a business reviewer"));
      if (!can(u, "review", path, market(mid).root)) return problem(new RepoError(403, "You don't have Review & approve on this page"));
      const cur = pg.meta?.["ucp:taskKind"] === "BizReview" && typeof pg.meta?.["ucp:taskAssignee"] === "string" ? String(pg.meta["ucp:taskAssignee"]) : "";
      if (cur && cur !== u.id) return problem(new RepoError(409, `Already taken by ${await userName(cur)}`));
      if (!admin && pg.meta?.["ucp:authorReviewedBy"] === u.id) return problem(new RepoError(403, "You did the author's review · someone else does the business review"));
      await repo().setProps(`${path}/jcr:content`, { "ucp:taskAssignee": u.id, "ucp:taskKind": "BizReview", "ucp:assignedBy": u.id });
      await logEvent(mid, { type: "content", text: `took the business review of ${pg.title}`, target: path, requestId: rid });
      return ok({ assignee: u.id, assigneeName: u.name });
    }
    /* ---- Pages → Lock / Unlock: nobody else can change, move or delete a locked page (site admins can) ---- */
    /* ---- Draft steps: Build the draft → Share with the business → Build the page ---- */
    if (o === "pages/draft-phase" && req.method === "POST") {
      const u = await me(); const path = q.get("path") ?? ""; const pg = await repo().getPage(path); if (!pg) return problem(new RepoError(404, "Page not found"));
      if (!can(u, "edit", path, market(mid).root)) return problem(new RepoError(403, "You don't have Edit on this page", `Signed in as ${u.name}`));
      if (pg.status !== "draft" && pg.status !== "failed") return problem(new RepoError(409, "The page is already in review", "Draft steps only change while the page is a draft"));
      const { phase } = await req.json() as { phase?: string }; if (phase !== "draft" && phase !== "shared" && phase !== "build") return problem(new RepoError(400, "Unknown step"));
      await repo().setProps(`${path}/jcr:content`, { "ucp:draftPhase": phase });
      await logEvent(mid, { type: "content", text: phase === "build" ? `moved ${pg.title} on to Build the page` : phase === "shared" ? `shared the draft of ${pg.title} with the business` : `took ${pg.title} back to Build the draft`, target: path, requestId: rid });
      return ok({ phase });
    }
    /* ---- Right rail → Jira: the ticket's comments and syncs, page comments sent to it, "Integrate" (prototype: kept on the page, nothing reaches Jira yet) ---- */
    if (o.startsWith("pages/jira-") || (o === "pages/jira" && req.method === "GET")) {
      const u = await me(); const admin = u.role === "admin" || !!u.perms.root?.manage; const path = q.get("path") ?? ""; const root = market(mid).root;
      if (!admin && !can(u, "edit", path, root) && !can(u, "review", path, root)) return problem(new RepoError(403, "Only people working on this page can use its Jira ticket"));
      if (o === "pages/jira") return ok(await jiraState(path));
      if (req.method !== "POST") return problem(new RepoError(405, "Method not allowed"));
      const b = await req.json() as { text?: string; step?: string; id?: string; on?: boolean }; const pg = await repo().getPage(path); const title = pg?.title ?? path;
      if (o === "pages/jira-comment") { const st = await jiraComment(path, u, String(b.text ?? "")); await logEvent(mid, { type: "content", text: `commented on Jira ${st.key} from ${title}: “${String(b.text ?? "").trim().slice(0, 60)}”`, target: path, requestId: rid }); return ok(st); }
      if (o === "pages/jira-send") { const list = await sendCommentToJira(path, String(b.id ?? "")); const st = await jiraState(path); await logEvent(mid, { type: "content", text: `sent a comment on ${title} to Jira ${st.key}`, target: path, requestId: rid }); return ok(list); }
      if (o === "pages/jira-delete") { const st = await deleteJiraEntry(path, u, String(b.id ?? ""), admin); await logEvent(mid, { type: "content", text: `removed a comment from Jira ${st.key} on ${title}`, target: path, requestId: rid }); return ok(st); }
      if (o === "pages/jira-integrate") { const st = await setJiraIntegrate(path, !!b.on); await logEvent(mid, { type: "content", text: `${b.on ? "turned on" : "turned off"} Jira integration for ${title} (${st.key})`, target: path, requestId: rid }); return ok(st); }
      if (o === "pages/jira-sync") { const r = await syncJira(path, u, String(b.step ?? "").trim().slice(0, 80) || (pg?.status ?? ""), path.replace(root, "") || "/"); await logEvent(mid, { type: "content", text: `synced ${title} with Jira ${r.state.key}${r.sent ? ` (${r.sent} comment${r.sent === 1 ? "" : "s"} sent)` : ""}`, target: path, requestId: rid }); return ok(r); }
      return problem(new RepoError(404, "Unknown Jira action"));
    }
    /* ---- Jira ticket linked to a page (ucp:jira): a link or a ticket key ---- */
    if (o === "pages/jira" && req.method === "POST") {
      const u = await me(); const admin = u.role === "admin" || !!u.perms.root?.manage; const path = q.get("path") ?? ""; const root = market(mid).root;
      const pg = await repo().getPage(path); if (!pg) return problem(new RepoError(404, "Page not found"));
      if (!admin && !can(u, "edit", path, root) && !can(u, "review", path, root)) return problem(new RepoError(403, "Only people working on this page can link a Jira ticket"));
      const { value } = await req.json() as { value?: string }; const url = value?.trim() ? jiraUrl(value) : null;
      if (value?.trim() && !url) return problem(new RepoError(400, "Paste a Jira link (https://…) or a ticket key like UCP-123"));
      await repo().setProps(`${path}/jcr:content`, { "ucp:jira": url });
      await logEvent(mid, { type: "content", text: url ? `linked ${pg.title} to Jira ${jiraLabel(url)}` : `removed the Jira link from ${pg.title}`, target: path, requestId: rid });
      return ok({ jira: url ?? "" });
    }
    /* ---- authors: several people can be assigned to build a page together (first stage only) ---- */
    if (o === "pages/authors" && req.method === "POST") {
      const u = await me(); const admin = u.role === "admin" || !!u.perms.root?.manage; const path = q.get("path") ?? ""; const root = market(mid).root;
      const { action, id } = await req.json() as { action: "join" | "leave" | "add" | "remove"; id?: string };
      const pg = await repo().getPage(path); if (!pg) return problem(new RepoError(404, "Page not found"));
      if (pg.status !== "draft" && pg.status !== "failed") return problem(new RepoError(409, "Authors can only change while the page is at Build the page"));
      const who = action === "join" || action === "leave" ? u.id : String(id ?? "");
      if ((action === "add" || action === "remove") && !admin && who !== u.id) return problem(new RepoError(403, "Only a site admin can assign other people"));
      const target = who === u.id ? u : (await listUsers()).find((x) => x.id === who); if (!target) return problem(new RepoError(404, "No such person"));
      if ((action === "join" || action === "add") && !can(target, "edit", path, root) && !(target.role === "admin" || target.perms.root?.manage)) return problem(new RepoError(403, `${target.name} doesn't have Edit on this page`));
      const list = pageAuthors(pg.meta); const has = list.some((a) => a.id === who);
      const next = action === "join" || action === "add" ? (has ? list : [...list, { id: who, name: target.name, at: new Date().toISOString() }]) : list.filter((a) => a.id !== who);
      await repo().setProps(`${path}/jcr:content`, { "ucp:authors": JSON.stringify(next) });
      if (next.length !== list.length) await logEvent(mid, { type: "content", text: action === "join" ? `joined ${pg.title} as an author` : action === "leave" ? `left ${pg.title} (no longer an author)` : action === "add" ? `assigned ${target.name} as an author of ${pg.title}` : `removed ${target.name} from the authors of ${pg.title}`, target: path, requestId: rid });
      return ok({ authors: next });
    }
    /* ---- archive: pages leave every list and go offline, but can be restored (delete cannot) ---- */
    if (o === "pages/archive" && req.method === "POST") {
      const u = await me(); const admin = u.role === "admin" || !!u.perms.root?.manage; const { paths, archived } = await req.json() as { paths?: string[]; archived?: boolean };
      let n = 0; let offline = 0;
      for (const path of (paths ?? []).slice(0, 200)) {
        const pg = await repo().getPage(path); if (!pg) continue;
        if (!admin && !can(u, "edit", path, market(mid).root)) return problem(new RepoError(403, `You don't have Edit on ${pg.title}`));
        const lock = typeof pg.meta?.["ucp:pageLock"] === "string" ? (JSON.parse(String(pg.meta["ucp:pageLock"])) as { by?: string; name?: string }) : null;
        if (lock && lock.by !== u.id && !admin) return problem(new RepoError(423, `${pg.title} is locked by ${lock.name}`));
        if (archived) {
          const live = pg.status === "published" || pg.status === "scheduled"; if (live) offline++;
          await repo().setProps(`${path}/jcr:content`, { "ucp:archived": JSON.stringify({ by: u.id, name: u.name, at: new Date().toISOString(), from: pg.status }), "ucp:publishAt": null });
          if (pg.status && pg.status !== "draft") await repo().updateContent(path, { status: "draft" }); // archived pages are never live and leave the workflow
        } else await repo().setProps(`${path}/jcr:content`, { "ucp:archived": null });
        await logEvent(mid, { type: "content", text: `${archived ? "archived" : "restored from the archive"} ${pg.title}${archived && (pg.status === "published") ? " · taken offline" : ""}`, target: path, requestId: rid }); n++;
      }
      return ok({ count: n, offline });
    }
    if (o === "pages/lock" && req.method === "POST") {
      const u = await me(); const admin = u.role === "admin" || !!u.perms.root?.manage; const { paths, locked } = await req.json() as { paths?: string[]; locked?: boolean };
      let n = 0;
      for (const path of (paths ?? []).slice(0, 200)) {
        const pg = await repo().getPage(path); if (!pg) continue;
        if (!admin && !can(u, "edit", path, market(mid).root)) return problem(new RepoError(403, `You don't have Edit on ${pg.title}`));
        const cur = typeof pg.meta?.["ucp:pageLock"] === "string" ? (JSON.parse(String(pg.meta["ucp:pageLock"])) as { by?: string; name?: string }) : null;
        if (!locked && cur && cur.by !== u.id && !admin) return problem(new RepoError(403, `${pg.title} is locked by ${cur.name}`, "Only they or a site admin can unlock it"));
        await repo().setProps(`${path}/jcr:content`, { "ucp:pageLock": locked ? JSON.stringify({ by: u.id, name: u.name, at: new Date().toISOString() }) : null }); n++;
        await logEvent(mid, { type: "content", text: `${locked ? "locked" : "unlocked"} ${pg.title}`, target: path, requestId: rid });
      }
      return ok({ changed: n });
    }
    if (o === "review/remind" && req.method === "POST") {
      const u = await me(); const path = q.get("path") ?? ""; const pg = await repo().getPage(path);
      if (!pg) return problem(new RepoError(404, "Page not found", path));
      if (pg.status !== "review" && pg.status !== "inreview" && pg.status !== "bizreview") return problem(new RepoError(409, "The page is not in review any more"));
      if (!can(u, "edit", path, market(mid).root)) return problem(new RepoError(403, "Only people who edit this page can send reminders", `Signed in as ${u.name}`));
      const last = typeof pg.meta?.["ucp:remindedAt"] === "string" ? Date.parse(String(pg.meta["ucp:remindedAt"])) : 0;
      if (last && Date.now() - last < 15 * 60_000) return problem(new RepoError(429, "A reminder was sent a few minutes ago", "Give the reviewer a moment before sending another"));
      const rid2 = pg.status === "bizreview" ? (pg.meta?.["ucp:taskKind"] === "BizReview" && typeof pg.meta?.["ucp:taskAssignee"] === "string" ? String(pg.meta["ucp:taskAssignee"]) : "") : typeof pg.meta?.["ucp:assignee"] === "string" ? String(pg.meta["ucp:assignee"]) : ""; const reviewer = rid2 ? await userName(rid2) : pg.status === "bizreview" ? "the business reviewers" : "the reviewers";
      const at = new Date().toISOString(); await repo().setProps(`${path}/jcr:content`, { "ucp:remindedAt": at, "ucp:remindedBy": u.id });
      await logEvent(mid, { type: "content", text: `reminded ${reviewer} that ${pg.title} is waiting for review`, target: path, requestId: rid });
      return ok({ remindedAt: at, reviewer });
    }
    if (o === "review/assign" && req.method === "POST") {
      const u = await me(); if (!(u.role === "admin" || u.perms.root?.manage)) return problem(new RepoError(403, "Only site admins can change the reviewer", `Signed in as ${u.name}`));
      const path = q.get("path") ?? ""; const { assignee, auto } = await req.json() as { assignee?: string; auto?: boolean };
      const pick = auto || !assignee ? await autoAssignee(mid, path, u.id) : (await reviewerOptions(mid, path)).find((o) => o.id === assignee);
      if (!pick) return problem(new RepoError(400, "That person cannot review this page"));
      const pg = await repo().getPage(path); if (!pg || (pg.status !== "review" && pg.status !== "inreview")) return problem(new RepoError(409, "The page is not in review"));
      const prev = typeof pg.meta?.["ucp:assignee"] === "string" ? await userName(String(pg.meta["ucp:assignee"])) : "nobody";
      await repo().setProps(`${path}/jcr:content`, { "ucp:assignee": pick.id, "ucp:assignedBy": u.id, "ucp:sentAt": new Date().toISOString() });
      await logEvent(mid, { type: "content", text: `reassigned the review of ${pg.title} from ${prev} to ${pick.name}`, target: path, requestId: rid });
      return ok({ assignee: pick.id, assigneeName: pick.name });
    }
    /* ---- task assignment (site admins): who should pick up a Review, Publish, Fix or Check task ---- */
    if (o === "task/people" && req.method === "GET") { const k = (q.get("kind") ?? "Review") as TaskKind; return ok(await reviewerOptions(mid, q.get("path") ?? "", permOfKind(k))); }
    if (o === "task/assign" && req.method === "POST") {
      const u = await me(); if (!(u.role === "admin" || u.perms.root?.manage)) return problem(new RepoError(403, "Only site admins can assign tasks", `Signed in as ${u.name}`));
      const path = q.get("path") ?? ""; const { kind, assignee } = await req.json() as { kind: TaskKind; assignee?: string | null };
      const pg = await repo().getPage(path); if (!pg) return problem(new RepoError(404, "Page not found", path));
      if (KIND_OF_STATUS[pg.status] !== kind) return problem(new RepoError(409, "This task is already done", `The page is now ${pg.status}`));
      if (kind === "BizReview") return problem(new RepoError(409, "The business review is run by the business", "People are not changed during the business review"));
      const pick = assignee ? (await reviewerOptions(mid, path, permOfKind(kind))).find((x) => x.id === assignee) : undefined;
      if (assignee && !pick) return problem(new RepoError(400, `That person doesn't have ${kind === "Review" ? "Review & approve" : "Publish"} on this page`));
      const key = kind === "Review" ? "ucp:assignee" : "ucp:taskAssignee"; const prevId = kind === "Review" ? pg.meta?.["ucp:assignee"] : pg.meta?.["ucp:taskKind"] === kind ? pg.meta?.["ucp:taskAssignee"] : undefined;
      const prev = typeof prevId === "string" && prevId ? await userName(prevId) : "nobody";
      await repo().setProps(`${path}/jcr:content`, { [key]: pick?.id ?? null, ...(kind === "Review" ? {} : { "ucp:taskKind": pick ? kind : null }), "ucp:assignedBy": u.id });
      await logEvent(mid, { type: "content", text: pick ? `assigned the ${kind.toLowerCase()} task on ${pg.title} to ${pick.name}${prev !== "nobody" ? ` (was ${prev})` : ""}` : `removed ${prev} from the ${kind.toLowerCase()} task on ${pg.title}`, target: path, requestId: rid });
      return ok({ assignee: pick?.id ?? null, assigneeName: pick?.name ?? null });
    }
    /* ---- content models: every mutation needs a site admin (checked here, not only hidden in the UI) ---- */
    if (o.startsWith("models")) {
      const u = await me(); const admin = u.role === "admin" || !!u.perms.root?.manage; const id = q.get("id") ?? "";
      if (o === "models/versions" && req.method === "GET") return ok(await listModelVersions(id));
      if (!admin && req.method !== "GET") return problem(new RepoError(403, "Only site admins can change content models", `Signed in as ${u.name}`));
      if (o === "models/save" && req.method === "POST") { const m = await saveModelDraft(id, await req.json(), u.id); await logEvent(mid, { type: "content", text: `saved draft v${m.version} of model ${m.name}`, target: "models", requestId: rid }); return ok(m); }
      if (o === "models/publish" && req.method === "POST") { const m = await publishModel(id, u.id); await logEvent(mid, { type: "publishing", text: `published model ${m.name} v${m.version}`, target: "models", requestId: rid }); return ok(m); }
      if (o === "models/restore" && req.method === "POST") { const { versionId } = await req.json(); const m = await restoreModelVersion(id, versionId, u.id); await logEvent(mid, { type: "content", text: `restored version ${versionId} into the draft of model ${m.name}`, target: "models", requestId: rid }); return ok(m); }
      if (o === "models/create" && req.method === "POST") { const m = await createModel(await req.json(), u.id); await logEvent(mid, { type: "content", text: `created model ${m.name}`, target: "models", requestId: rid }); return ok(m, 201); }
      if (o === "models/duplicate" && req.method === "POST") { const m = await duplicateModel(id, u.id); await logEvent(mid, { type: "content", text: `duplicated model ${id} as ${m.id}`, target: "models", requestId: rid }); return ok(m, 201); }
      if (o.startsWith("models/folders/") && req.method === "POST") { const b = await req.json(); const act = o.slice(15);
        const r = act === "create" ? await createModelFolder(b.name) : act === "rename" ? await renameModelFolder(b.from, b.to, u.id) : act === "delete" ? await deleteModelFolder(b.name) : null;
        if (!r) return problem(new RepoError(404, "Unknown operation", o)); await logEvent(mid, { type: "content", text: act === "rename" ? `renamed model folder “${b.from}” to “${b.to}”` : `${act === "create" ? "created" : "deleted"} model folder “${b.name}”`, target: "models", requestId: rid }); return ok(r); }
      if (o === "models/move" && req.method === "POST") { const b = await req.json(); const m = await moveModel(id, b, u.id); await logEvent(mid, { type: "content", text: `moved model ${m.name} to ${m.group}`, target: "models", requestId: rid }); return ok(m); }
      if (o === "models/delete" && req.method === "POST") { await deleteModel(id); await logEvent(mid, { type: "content", text: `deleted model ${id}`, target: "models", requestId: rid }); return ok({ ok: true }); }
    }
    if (o === "login" && req.method === "POST") { const { id } = await req.json(); const u = (await listUsers()).find((x) => x.id === id); if (!u) return problem(new RepoError(401, "Unknown user", id)); const res = ok({ ok: true, user: u }); res.cookies.set(SESSION_COOKIE, u.id, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 12 }); await logEvent(mid, { type: "system", who: u.id, text: "signed in (SSO stand-in)", target: `user:${u.id}`, requestId: rid }); return res; }
    if (o === "logout" && req.method === "POST") { const res = ok({ ok: true }); res.cookies.set(SESSION_COOKIE, "", { httpOnly: true, path: "/", maxAge: 0 }); return res; }
    /* ---- page comments (Version history panel): reading needs Read; writing needs Edit or Review on the page ---- */
    if (o.startsWith("comments")) {
      const u = await me(); const path = q.get("path") ?? ""; const root = market(mid).root; const admin = u.role === "admin" || !!u.perms.root?.manage;
      if (!can(u, "read", path, root)) return problem(new RepoError(403, "You can't see this page", `Signed in as ${u.name}`));
      if (o === "comments" && req.method === "GET") return ok(await listComments(path));
      if (!(admin || can(u, "edit", path, root) || can(u, "review", path, root))) return problem(new RepoError(403, "Only people who edit or review this page can comment"));
      const b = await req.json() as { text?: string; version?: { id: string; label: string }; block?: { id: string; label: string; field?: string }; id?: string; pinned?: boolean; resolved?: boolean };
      if (o === "comments/add") { const st = (await repo().getPage(path))?.status; const r = await addComment(path, u, b.text ?? "", b.version, { block: b.block, stage: st === "inreview" || st === "review" ? "review" : st === "bizreview" ? "bizreview" : undefined }); const pg = await repo().getPage(path); await logEvent(mid, { type: "content", text: `commented on ${pg?.title ?? path}: “${String(b.text ?? "").trim().slice(0, 60)}”`, target: path, requestId: rid }); return ok(r); }
      if (o === "comments/pin") return ok(await setCommentPin(path, u, b.id ?? "", !!b.pinned));
      if (o === "comments/resolve") { const r = await setCommentResolved(path, u, b.id ?? "", !!b.resolved); const pg = await repo().getPage(path); await logEvent(mid, { type: "content", text: `${b.resolved ? "resolved" : "reopened"} a comment on ${pg?.title ?? path}`, target: path, requestId: rid }); return ok(r); }
      if (o === "comments/delete") return ok(await deleteComment(path, u, b.id ?? "", admin));
      return problem(new RepoError(404, "Unknown operation", o));
    }
    if (o === "versions" && req.method === "GET") return ok(await listVersions(q.get("path") ?? ""));
    if (o === "compare" && req.method === "GET") return ok(await compareSides(q.get("path") ?? "", q.get("version") ?? undefined));
    if (o === "versions/restore" && req.method === "POST") { const { id } = await req.json(); const path = q.get("path") ?? ""; const u = await me(); await snapshotVersion(path, "before restore", u.id); await restoreVersion(path, id); await logEvent(mid, { type: "content", text: `restored version ${id} of ${path.split("/").pop()}`, target: path, requestId: rid }); return ok({ ok: true }); }
    if (o === "me") return ok(await me());
    if (o === "assets") return ok(await listAssets(mid));
    if (o === "notifications") return ok(await notifications(mid));
    /* ---- publish now / schedule / cancel a schedule, for one page or a batch (permission checked per page) ---- */
    if (o === "publish" && req.method === "POST") { const b = await req.json(); const paths: string[] = Array.isArray(b.paths) ? b.paths.filter((x: unknown) => typeof x === "string") : [];
      if (!paths.length) return problem(new RepoError(400, "Choose at least one page")); return ok(await publishPages(mid, paths, { at: typeof b.at === "string" ? b.at : undefined, cancel: !!b.cancel, assets: Array.isArray(b.assets) ? b.assets.filter((x: unknown) => typeof x === "string") : [] }, await me())); }
    if (o === "review/chain" && req.method === "POST") { const b = await req.json(); return ok(await startReviewChain(mid, q.get("path") ?? "", Array.isArray(b.steps) ? b.steps : [], typeof b.note === "string" ? b.note : "", await me())); }
    if (o === "review/chain/decide" && req.method === "POST") { const b = await req.json(); return ok(await decideReviewChain(mid, q.get("path") ?? "", b.decision === "changes" ? "changes" : "approve", typeof b.note === "string" ? b.note : "", await me())); }
    if (o === "quick-publish" && req.method === "POST") { const b = await req.json(); return ok(await quickPublish(mid, q.get("path") ?? "", { note: typeof b.note === "string" ? b.note : "", notify: Array.isArray(b.notify) ? b.notify.filter((x: unknown) => typeof x === "string") : [] }, await me())); }
    /* ---- unpublish now / at a date / cancel, with a reason for the Audit log ---- */
    if (o === "unpublish" && req.method === "POST") { const b = await req.json(); const paths: string[] = Array.isArray(b.paths) ? b.paths.filter((x: unknown) => typeof x === "string") : [];
      if (!paths.length) return problem(new RepoError(400, "Choose at least one page")); return ok(await unpublishPages(mid, paths, { at: typeof b.at === "string" ? b.at : undefined, cancel: !!b.cancel, reason: typeof b.reason === "string" ? b.reason : "" }, await me())); }
    if (o === "links-to" && req.method === "GET") return ok(await linksTo(mid, q.getAll("path")));
    if (o === "publish/files" && req.method === "GET") return ok(await filesForPublish(mid, q.getAll("path")));
    if (o === "assets/publish" && req.method === "POST") { const u = await me(); const b = await req.json() as { ids?: string[] }; const root = market(mid).root; const all = await listAssets(mid);
      const ids = (b.ids ?? []).filter((id) => { const a = all.find((x) => x.id === id); return !!a && (u.role === "admin" || !!u.perms.root?.publish || !!u.perms.root?.manage || mayPublishAsset(a, u, root)); });
      if (!ids.length) return problem(new RepoError(403, "You don't have Publish")); const out = await publishAssets(mid, ids, u); for (const a of all.filter((x) => ids.includes(x.id))) await clearAssetApproval(a.path); return ok(out); }
    if (o === "assets/approval" && req.method === "POST") { const b = await req.json(); const u = await me(); const id = q.get("id") ?? "";
      if (b.action === "request") return ok(await requestAssetApproval(mid, id, b.approver, typeof b.note === "string" ? b.note : "", u, b.kind === "unpublish" ? "unpublish" : "publish"));
      return ok(await decideAssetApproval(mid, id, b.action === "reject" ? "reject" : b.action === "withdraw" ? "withdraw" : "approve", typeof b.reason === "string" ? b.reason : "", u)); }
    if (o === "unpublish/request" && req.method === "POST") { const b = await req.json(); const paths: string[] = Array.isArray(b.paths) ? b.paths.filter((x: unknown) => typeof x === "string") : []; return ok(await requestUnpublish(mid, paths, b.approver, typeof b.reason === "string" ? b.reason : "", typeof b.at === "string" ? b.at : undefined, await me())); }
    if (o === "unpublish/decide" && req.method === "POST") { const b = await req.json(); return ok(await decideUnpublish(mid, String(b.path ?? ""), b.action === "reject" ? "reject" : b.action === "withdraw" ? "withdraw" : "approve", typeof b.note === "string" ? b.note : "", await me())); }
    if (o === "assets/quick-publish" && req.method === "POST") { const b = await req.json(); return ok(await quickPublishAsset(mid, q.get("id") ?? "", typeof b.note === "string" ? b.note : "", await me())); }
    if (o === "assets/unpublish" && req.method === "POST") { const b = await req.json(); return ok(await unpublishAsset(mid, q.get("id") ?? "", typeof b.reason === "string" ? b.reason : "", await me())); }
    if (o === "assets/archive" && req.method === "POST") { const b = await req.json(); await archiveAsset(mid, q.get("id") ?? "", b.archived !== false, await me()); return ok({ ok: true }); }
    if (o === "assets/approvers" && req.method === "GET") return ok(await assetApprovers(mid));
    if (o === "assets/approvals" && req.method === "GET") return ok(await assetApprovalTasks(mid, await me()));
    if (o === "pages/references" && req.method === "GET") return ok(await pageReferences(mid, q.getAll("path")));
    if (o === "pages/relink" && req.method === "POST") { const u = await me(); const b = await req.json() as { from?: string; to?: string; pages?: string[] }; const pages = (b.pages ?? []).filter((p) => can(u, "edit", p, market(mid).root)); const n = await relinkPages(mid, String(b.from ?? ""), String(b.to ?? ""), pages); if (n) await logEvent(mid, { type: "content", text: `updated links on ${n} page${n === 1 ? "" : "s"} after moving ${b.from}`, target: String(b.to ?? ""), requestId: rid }); return ok({ updated: n }); }
    if (o === "log" && req.method === "GET") return ok((await readLogFor(mid)).log);
    if (o === "log" && req.method === "POST") { const b = await req.json(); await logEvent(mid, { ...b, requestId: rid }); return ok({ ok: true }, 201); }
    /* who's who for person cards: names, roles, teams and e-mail only — never grants */
    if (o === "people") { const [users, u] = await Promise.all([listUsers(), me()]); return ok({ me: u.id, canManage: u.role === "admin" || !!u.perms.root?.manage, people: users.map(({ id, name, email, role, team }) => ({ id, name, email, role, team })) }); }
    if (o === "search") {
      const s = (q.get("q") ?? "").toLowerCase().trim(); const root = PATHS.content(mid);
      const [pages, assets, users, templates, models] = await Promise.all([allPages(root), listAssets(mid), listUsers(), listTemplates(mid), listModels()]);
      const hit = (x: string) => !!s && x.toLowerCase().includes(s);
      return ok({ pages: pages.filter((p) => !p.isFolder && (hit(p.title) || hit(p.path.replace(root, "")))).slice(0, 8), assets: assets.filter((a) => hit(a.name)).slice(0, 5), users: users.filter((u) => hit(u.name) || hit(u.team)).slice(0, 4), templates: templates.filter((t) => hit(t.name)).slice(0, 3), models: models.filter((m) => hit(m.name)).slice(0, 3) });
    }
    if (o === "upload" && req.method === "POST") {
      const form = await req.formData(); const folder = q.get("folder") || "Uploads"; const by = (await me()).id; const out = [];
      for (const f of form.getAll("files")) { if (!(f instanceof File)) continue; const type = f.type.startsWith("image/") ? (f.type === "image/svg+xml" ? "svg" : "image") : f.type === "application/pdf" ? "pdf" : "file"; const size = f.size > 1048576 ? (f.size / 1048576).toFixed(1) + " MB" : Math.round(f.size / 1024) + " KB"; let data: string | undefined; if ((type === "image" || type === "svg") && f.size < 1500000) data = `data:${f.type};base64,${Buffer.from(await f.arrayBuffer()).toString("base64")}`; out.push(await createAsset(mid, { name: f.name, type, size, folder, data, by })); }
      await logEvent(mid, { type: "content", text: out.length === 1 ? `uploaded ${out[0].name}` : `uploaded ${out.length} files`, target: "assets", requestId: rid });
      return ok(out, 201);
    }
    if (o === "translate" && req.method === "POST") {
      const b = await req.json() as { pages: string[]; langs: string[]; review?: boolean; dest?: string; mode?: "ai" | "vendor" }; const r = repo(); const created: string[] = []; const mk = market(mid);
      const tr = (t: string, lang: string) => CY[t] && lang === "cy-GB" ? CY[t] : `${t} (${lang})`;
      for (const lang of b.langs) for (const src of b.pages) {
        const v = await r.getPage(src); if (!v) continue; const parent = b.dest || src.replace(/\/[^/]+$/, ""); const name = `${lang.split("-")[0]}-${v.name}`; const path = `${parent}/${name}`;
        if (await r.getPage(path)) { created.push(path + " (exists)"); continue; }
        const p = await r.createPage({ parentPath: parent, name, template: v.template ?? "blank", title: tr(v.title, lang) });
        await r.setProps(`${p.path}/jcr:content`, { "jcr:language": lang, "ucp:sourcePath": src, "ucp:status": "review", "ucp:translationMode": b.mode ?? "ai", "ucp:sentBy": (await me()).id, "ucp:requestedBy": (await me()).id, "ucp:sentAt": new Date().toISOString(), "ucp:due": new Date(Date.now() + 3 * 86400000).toISOString() }).catch(() => {}); // a translation always goes through the review flow (Backlog → author's review → business review) before it can be published
        await r.saveComponents(p.path, v.components.map((c) => ({ ...c, props: Object.fromEntries(Object.entries(c.props).map(([k, val]) => [k, ["heading", "intro", "body", "text", "cta", "note"].includes(k) && typeof val === "string" && val && b.mode !== "vendor" ? tr(val, lang) : val])) })));
        created.push(p.path);
      }
      await logEvent(mid, { type: "content", text: `translated ${b.pages.length} page${b.pages.length === 1 ? "" : "s"} to ${b.langs.join(", ")}${b.mode === "vendor" ? " (sent to vendor)" : " (AI draft)"}`, target: PATHS.content(mid), requestId: rid });
      return ok({ created, locales: mk.locales }, 201);
    }
    return problem(new RepoError(404, "Unknown operation", o));
  } catch (e) { return problem(e); }
}
export { handle as GET, handle as POST, handle as DELETE };
