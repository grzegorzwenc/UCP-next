"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BLOCKS, COLUMN_TYPES } from "@/lib/blocks/registry";

/**
 * "Add here": the picker that opens from the line between two components, or from a column's "+ Add".
 * Every component is added full width. For columns, add a Column control first (it leads the list),
 * choose its layout in Configure, then add components into each column from the column's own "+ Add".
 * Inside a column only the components that fit a column are offered, and no Column control.
 */
export type AddHereTarget = { at: number; rect: DOMRect } | { col: { id: string; k: number; label: string }; rect: DOMRect };

/** Components that make no sense mid-page from this picker: the masthead opens a page, the footnotes close it. */
const NOT_HERE = ["mast", "footnotes"];
const COLUMN_CONTROL = "columns";

export function AddHere({ target, groups, onPick, onClose }: { target: AddHereTarget; groups: string[]; onPick: (type: string) => void; onClose: () => void }) {
  const inCol = "col" in target;
  const [q, setQ] = useState("");
  const [hot, setHot] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const list = useMemo(() => { const hit = (b: (typeof BLOCKS)[number]) => !q.trim() || `${b.name} ${b.desc} ${b.group} columns`.toLowerCase().includes(q.trim().toLowerCase());
    const xs = BLOCKS.filter((b) => groups.includes(b.group) && !NOT_HERE.includes(b.type) && (inCol ? COLUMN_TYPES.includes(b.type) : b.type !== COLUMN_CONTROL) && hit(b));
    const cc = BLOCKS.find((b) => b.type === COLUMN_CONTROL);
    return !inCol && cc && groups.includes(cc.group) && hit(cc) ? [cc, ...xs] : xs; }, [groups, inCol, q]);
  const byGroup = useMemo(() => { const m = new Map<string, typeof list>(); for (const b of list) { const g = b.type === COLUMN_CONTROL ? "Columns" : b.group; m.set(g, [...(m.get(g) ?? []), b]); } return [...m]; }, [list]);
  useEffect(() => { search.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    const down = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("mousedown", down); document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key); };
  }, [onClose]);

  const W = 440;
  const r = target.rect;
  const left = Math.max(12, Math.min(window.innerWidth - W - 12, r.left + r.width / 2 - W / 2));
  const spaceBelow = window.innerHeight - r.bottom - 24; const above = spaceBelow < 360 && r.top > spaceBelow; // open upwards near the bottom of the screen
  const pos = above ? { bottom: window.innerHeight - r.top + 8, maxHeight: Math.min(560, r.top - 20) } : { top: r.bottom + 8, maxHeight: Math.min(560, spaceBelow) };
  const pick = (type: string) => onPick(type);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setHot((h) => Math.min(list.length - 1, h + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setHot((h) => Math.max(0, h - 1)); }
    else if (e.key === "Enter" && list[hot]) { e.preventDefault(); pick(list[hot].type); }
  };

  return createPortal(
    <div ref={box} data-ui role="dialog" aria-label={inCol ? `Add to ${target.col.label}` : "Add here"} className="z-50 bg-popover text-popover-foreground shadow-xl ring-1 ring-foreground/10 flex flex-col overflow-hidden" style={{ position: "fixed", left, width: W, ...pos }} onKeyDown={onKey}>
      <div className="px-4 pt-3.5 pb-3 border-b border-line">
        <b className="block text-sm mb-1">{inCol ? `Add to the ${target.col.label.toLowerCase()}` : "Add here"}</b>
        <p className="mb-3 text-xs text-ink-3">{inCol ? "Components that fit a column." : "Components take the full width. For columns, add a Column control and put components into it."}</p>
        <div className="relative">
          <svg aria-hidden viewBox="0 0 24 24" className="absolute left-2.5 top-1/2 -translate-y-1/2 size-3.5 fill-none stroke-ink-3" strokeWidth={2}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input ref={search} className="bdl-field" style={{ paddingInlineStart: 30 }} placeholder="Find a component…" value={q} onChange={(e) => { setQ(e.target.value); setHot(0); }} aria-label="Find a component" />
        </div>
      </div>
      <div className="overflow-auto py-1.5" role="listbox" aria-label="Components">
        {byGroup.length ? byGroup.map(([g, xs]) => <div key={g}>
          <div className="px-4 pt-2 pb-1 text-[11px] font-medium uppercase tracking-[.1em] text-ink-3">{g}</div>
          {xs.map((b) => { const idx = list.indexOf(b); return (
            b.type === COLUMN_CONTROL
              ? <button key={b.type} type="button" role="option" aria-selected={idx === hot} title={b.desc} onMouseEnter={() => setHot(idx)} onClick={() => pick(b.type)} className={`w-full text-left flex items-center gap-3 px-4 py-2 ${idx === hot ? "bg-surface-2" : ""}`}>
                  <span aria-hidden className="flex h-[30px] w-14 shrink-0 gap-[3px] border-[1.5px] border-ink-3 bg-white p-[3px]"><span className="flex-1 bg-line-2" /><span className="flex-1 bg-line-2" /><span className="flex-1 bg-line-2" /></span>
                  <span className="min-w-0"><span className="block text-sm font-medium text-ink">{b.name}</span><span className="block text-xs text-ink-3">2, 3 or 4 columns · then add components into each</span></span>
                </button>
              : <button key={b.type} type="button" role="option" aria-selected={idx === hot} title={b.desc} onMouseEnter={() => setHot(idx)} onClick={() => pick(b.type)} className={`w-full text-left flex flex-col px-4 py-1.5 ${idx === hot ? "bg-surface-2" : ""}`}>
                  <span className="text-sm text-ink">{b.name}</span>
                </button>); })}
        </div>) : <div className="px-4 py-3 text-sm text-ink-3">No component matches “{q}”.</div>}
      </div>
    </div>,
    document.body,
  );
}
