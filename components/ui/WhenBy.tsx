import { ukDateTime } from "@/lib/dates";
import { PersonLink } from "@/components/ui/PersonLink";

/** A date with "by …" under it — the same cell in Pages, Forms, Messaging and Assets. With an id the name opens the person card. */
export function WhenBy({ at, by, byId }: { at?: string; by?: string; byId?: string }) {
  if (!at) return <span className="text-ink-4">—</span>;
  return <>
    <span className="block whitespace-nowrap text-ink-2">{ukDateTime(at)}</span>
    {byId ? <span className="flex min-w-0 items-center gap-1 text-xs text-ink-3"><span className="shrink-0">by</span><PersonLink id={byId} name={by} /></span>
      : by && <span className="block truncate text-xs text-ink-3">by {by}</span>}
  </>;
}
