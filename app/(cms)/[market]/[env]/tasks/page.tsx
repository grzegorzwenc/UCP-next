import { MARKETS } from "@/lib/markets";
import { listTasks, userName, assetApprovalTasks, unpublishApprovalTasks, me } from "@/lib/server/ucp";
import { allPages } from "@/lib/server/pages";
import { Tasks, type PublishedItem, type AssetTask, type UnpublishTask } from "@/components/tasks/Tasks";

/** My tasks: pages by stage of the review flow across every market, derived from page workflow state in the repository. */
export const metadata = { title: "My tasks" };

export default async function Page({ params, searchParams }: PageProps<"/[market]/[env]/tasks">) {
  const { market: mid, env: eid } = await params; const sp = await searchParams;
  const tasks = (await Promise.all(MARKETS.map((m) => listTasks(m.id)))).flat();
  /* Published: the most recent live pages (30), newest first */
  const live = (await Promise.all(MARKETS.map((m) => allPages(m.root)))).flat().filter((p) => !p.isFolder && p.status === "published").sort((a, b) => (b.lastModified ?? "").localeCompare(a.lastModified ?? "")).slice(0, 30);
  const published: PublishedItem[] = await Promise.all(live.map(async (p) => ({ path: p.path, title: p.title, when: p.lastModified, whoId: p.lastModifiedBy, who: p.lastModifiedBy ? await userName(p.lastModifiedBy) : undefined })));
  /* files waiting for approval (asked by me, or for me to approve), across markets */
  const u = await me(); const files: AssetTask[] = (await Promise.all(MARKETS.map(async (m) => (await assetApprovalTasks(m.id, u).catch(() => [])).map((a) => ({ id: a.id, name: a.name, type: a.type, thumb: a.type === "image" ? a.data : undefined, market: m.id, kind: a.approval!.kind ?? "publish", by: a.approval!.by, byName: a.byName, approver: a.approval!.approver.name, deciders: a.approval!.approver.members, note: a.approval!.note, at: a.approval!.at }))))).flat();
  const offline: UnpublishTask[] = (await Promise.all(MARKETS.map(async (m) => (await unpublishApprovalTasks(m.id, u).catch(() => [])).map((x) => ({ path: x.path, title: x.title, market: m.id, by: x.req.by, byName: x.byName, approver: x.req.approver.name, deciders: x.req.approver.members, reason: x.req.reason, when: x.req.when }))))).flat();
  return <Tasks marketId={mid} envId={eid} tasks={tasks} published={published} files={files} offline={offline} view={typeof sp.view === "string" ? sp.view : ""} />;
}
