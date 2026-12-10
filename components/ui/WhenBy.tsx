import { ukDateTime } from "@/lib/dates";

/** A date with "by …" under it — the same cell in Pages, Forms, Messaging and Assets. */
export function WhenBy({ at, by }: { at?: string; by?: string }) {
  return at
    ? <><span className="block whitespace-nowrap text-ink-2">{ukDateTime(at)}</span>{by && <span className="block truncate text-xs text-ink-3">by {by}</span>}</>
    : <span className="text-ink-4">—</span>;
}
