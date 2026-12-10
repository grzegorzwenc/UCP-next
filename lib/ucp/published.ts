import type { PageSummary } from "@/lib/repo/types";

/**
 * When a page (form, message) last went live and who did it. Null while customers see
 * nothing. A page edited after publishing keeps its live copy, so it still counts.
 * Seed pages that were live before publishing was recorded fall back to their last change.
 */
export function pagePublished(p: Pick<PageSummary, "status" | "meta" | "lastModified" | "lastModifiedBy">): { at?: string; by?: string } | null {
  const m = p.meta ?? {}; const s = (k: string) => (typeof m[k] === "string" && m[k] ? String(m[k]) : undefined);
  const live = p.status === "published" || !!s("ucp:liveComponents");
  if (!live) return null;
  return { at: s("ucp:publishedAt") ?? s("ucp:liveAt") ?? (p.status === "published" ? p.lastModified : undefined), by: s("ucp:publishedBy") ?? (p.status === "published" && !s("ucp:liveAt") ? p.lastModifiedBy : undefined) };
}

/** Saved changes customers don't see yet: there is a live version, and the page was changed after it went live. */
export function hasUnpublishedChanges(p: Pick<PageSummary, "status" | "meta" | "lastModified" | "lastModifiedBy">): boolean {
  const pub = pagePublished(p); if (!pub?.at) return false;
  if (p.status !== "published") return true;
  const m = p.meta ?? {}; if (m["ucp:changedSincePublish"] === true || m["ucp:changedSincePublish"] === "true") return true;
  return !!p.lastModified && Date.parse(p.lastModified) - Date.parse(pub.at) > 60_000;
}
