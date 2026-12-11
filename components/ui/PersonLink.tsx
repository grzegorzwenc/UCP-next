"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Copy, History, UserRound } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/shadcn/popover";
import { Avatar } from "@/components/ui/Avatar";
import { ucpApi } from "@/lib/api";

type Person = { id: string; name: string; email: string; role: string; team: string };
type Directory = { me: string; canManage: boolean; people: Person[] };

/* One fetch per page load, shared by every card on screen. */
let dir: Promise<Directory> | null = null;
const directory = () => (dir ??= ucpApi.people().catch((e) => { dir = null; throw e; }));

const ROLE: Record<string, string> = { author: "Author", reviewer: "Reviewer", publisher: "Publisher", admin: "Site admin", viewer: "Viewer" };
const fallbackName = (id: string) => id.split(".").map((s) => (s[0]?.toUpperCase() ?? "") + s.slice(1)).join(" ");

/**
 * A person's name with their initials; hover or click shows who they are — role, team,
 * e-mail — with links to their profile in Users & roles and their changes in the Audit log.
 * The same card wherever a name sits next to a date (Pages, Forms, Messaging, Assets).
 */
export function PersonLink({ id, name, avatar = true, className = "" }: { id: string; name?: string; avatar?: boolean; className?: string }) {
  const label = name || fallbackName(id);
  const seg = usePathname().split("/").filter(Boolean); const base = seg.length >= 2 ? `/${seg[0]}/${seg[1]}` : "";
  const [d, setD] = useState<Directory | null>(null); const [open, setOpen] = useState(false); const [copied, setCopied] = useState(false);
  useEffect(() => { if (open && !d) directory().then(setD).catch(() => {}); }, [open, d]);
  if (id === "system") return <span className={className}>System</span>;
  const p = d?.people.find((x) => x.id === id);
  const profile = p && d && (d.canManage || d.me === id);
  const copy = async () => { if (!p?.email) return; await navigator.clipboard.writeText(p.email).catch(() => {}); setCopied(true); setTimeout(() => setCopied(false), 1500); };
  return (
    <Popover open={open} onOpenChange={(o, ev) => { if (!o && ev?.reason === "trigger-press") return; /* a click on a card opened by hover keeps it open */ setOpen(o); }}>
      <PopoverTrigger openOnHover delay={350}
        render={<button type="button" onClick={(e) => e.stopPropagation()} className={`inline-flex max-w-full min-w-0 cursor-pointer items-start gap-1.5 text-start hover:underline focus-visible:underline focus-visible:outline-none ${className}`} aria-label={`About ${label}`} />}>
        {avatar && <span className="shrink-0 leading-none"><Avatar name={label} size={16} /></span>}<span className="min-w-0 break-words">{label}</span>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 gap-0 rounded-none p-0" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-3 border-b border-line px-4 py-3">
          <Avatar name={label} size={40} />
          <div className="min-w-0">
            <b className="block truncate text-sm font-medium text-ink">{p?.name ?? label}</b>
            <span className="block truncate text-xs text-ink-3">{p ? [ROLE[p.role] ?? p.role, p.team].filter(Boolean).join(" · ") : d ? "No UCP account" : "Loading…"}</span>
          </div>
        </div>
        {p?.email && (
          <div className="flex items-center gap-2 border-b border-line px-4 py-2.5 text-xs">
            <a href={`mailto:${p.email}`} className="min-w-0 flex-1 truncate text-ink-2 hover:underline">{p.email}</a>
            <button type="button" onClick={copy} className="inline-flex shrink-0 items-center gap-1 text-ink-3 hover:text-ink" aria-label="Copy e-mail"><Copy className="size-3.5" />{copied ? "Copied" : "Copy"}</button>
          </div>
        )}
        <div className="flex flex-col py-1 text-sm">
          {profile && <Link href={`${base}/users?user=${encodeURIComponent(id)}`} className="flex items-center gap-2 px-4 py-2 text-ink-2 no-underline hover:bg-surface-2 hover:text-ink"><UserRound className="size-4 text-ink-3" />View in Users &amp; roles</Link>}
          <Link href={`${base}/audit?who=${encodeURIComponent(id)}`} className="flex items-center gap-2 px-4 py-2 text-ink-2 no-underline hover:bg-surface-2 hover:text-ink"><History className="size-4 text-ink-3" />{d?.me === id ? "Your changes" : "Their changes"} in the Audit log</Link>
        </div>
      </PopoverContent>
    </Popover>
  );
}
