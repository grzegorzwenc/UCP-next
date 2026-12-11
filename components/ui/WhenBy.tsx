import { ukDateTime } from "@/lib/dates";
import { PersonLink } from "@/components/ui/PersonLink";

/** A date with "by …" under it — the same cell in Pages, Forms, Messaging and Assets. With an id the name opens the person card. */
export function WhenBy({ at, by, byId, pending }: { at?: string; by?: string; byId?: string; /** changes saved after the last publish, not yet live */ pending?: boolean }) {
  if (!at) return <span className="text-ink-4">—</span>;
  return <>
    <span className="block whitespace-nowrap text-ink-2">{ukDateTime(at)}</span>
    {byId ? <span className="flex min-w-0 items-start gap-1 text-xs text-ink-3"><span className="shrink-0">by</span><PersonLink id={byId} name={by} /></span>
      : by && <span className="block break-words text-xs text-ink-3">by {by}</span>}
    {pending && <span className="mt-1 inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium text-warn" title="Saved after the last publish — customers still see the published version"><i className="h-1.5 w-1.5 rounded-full bg-warn" />Not live yet</span>}
  </>;
}
