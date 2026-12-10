"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BLOCKS, COLUMN_TYPES, MAX_COLUMNS } from "@/lib/blocks/registry";

/**
 * "Add here": the picker that opens from the line between two components, or from an empty column.
 * On top, how the new section sits: 1, 2 or 3 columns (nothing else — no tabs, no accordion).
 * Below, a search and the components that fit that choice. Picking one inserts it; with 2 or 3
 * columns it goes into the first column and the other columns wait with their own "+ Add".
 * From an empty column the layout is already decided, so only the search and the list show.
 */
export type AddHereTarget = { at: number; rect: DOMRect } | { col: { id: string; k: number; label: string }; rect: DOMRect };

/** Components that make no sense mid-page from this picker: the masthead opens a page, the footnotes close it. */
const NOT_HERE = ["mast", "footnotes", "columns"];

export function AddHere({ target, groups, allow, onPick, onClose }: { target: AddHereTarget; groups: string[]; /** section policy of the page's template */ allow?: (type: string, section: "main" | "column") => boolean; onPick: (type: string, n: number) => void; onClose: () => void }) {
  const inCol = "col" in target;
  const [n, setN] = useState(1);
  const [q, setQ] = useState("");
  const [hot, setHot] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const one = n === 1 && !inCol;
  const list = useMemo(() => BLOCKS.filter((b) => groups.includes(b.group) && !NOT_HERE.includes(b.type) && (one || COLUMN_TYPES.includes(b.type)) && (!allow || (one ? allow(b.type, "main") : allow(b.type, "column") && allow("columns", "main"))) && (!q.trim() || `${b.name} ${b.desc} ${b.group}`.toLowerCase().includes(q.trim().toLowerCase()))), [groups, one, q, allow]);
  const byGroup = useMemo(() => { const m = new Map<string, typeof list>(); for (const b of list) m.set(b.group, [...(m.get(b.group) ?? []), b]); return [...m]; }, [list]);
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
  const pick = (type: string) => onPick(type, inCol ? 1 : n);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setHot((h) => Math.min(list.length - 1, h + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setHot((h) => Math.max(0, h - 1)); }
    else if (e.key === "Enter" && list[hot]) { e.preventDefault(); pick(list[hot].type); }
  };

  return createPortal(
    <div ref={box} data-ui role="dialog" aria-label={inCol ? `Add to ${target.col.label}` : "Add here"} className="z-50 bg-popover text-popover-foreground shadow-xl ring-1 ring-foreground/10 flex flex-col overflow-hidden" style={{ position: "fixed", left, width: W, ...pos }} onKeyDown={onKey}>
      <div className="px-4 pt-3.5 pb-3 border-b border-line">
        <b className="block text-sm mb-3">{inCol ? `Add to ${target.col.label}` : "Add here"}</b>
        {!inCol && <div className="grid grid-cols-3 gap-2 mb-3" role="radiogroup" aria-label="Columns">
          {Array.from({ length: MAX_COLUMNS }, (_, i) => i + 1).map((k) => { const on = k === n; return (
            <button key={k} type="button" role="radio" aria-checked={on} onClick={() => { setN(k); setHot(0); }} className={`flex flex-col items-center gap-1.5 pt-2.5 pb-2 px-1 ${on ? "border-2 border-brand bg-surface-2" : "border border-line-2 bg-surface hover:border-ink-3"}`}>
              <span aria-hidden className={`flex w-16 h-[34px] p-[3px] gap-[3px] bg-white border-[1.5px] ${on ? "border-brand" : "border-ink-3"}`}>{Array.from({ length: k }, (_, j) => <span key={j} className={`flex-1 ${on ? "bg-brand/85" : "bg-line-2"}`} />)}</span>
              <span className={`text-[12.5px] text-ink ${on ? "font-semibold" : ""}`}>{k === 1 ? "1 column" : `${k} columns`}</span>
            </button>); })}
        </div>}
        <div className="relative">
          <svg aria-hidden viewBox="0 0 24 24" className="absolute left-2.5 top-1/2 -translate-y-1/2 size-3.5 fill-none stroke-ink-3" strokeWidth={2}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input ref={search} className="bdl-field" style={{ paddingInlineStart: 30 }} placeholder="Find a component…" value={q} onChange={(e) => { setQ(e.target.value); setHot(0); }} aria-label="Find a component" />
        </div>
      </div>
      <div className="overflow-auto py-1.5" role="listbox" aria-label="Components">
        {byGroup.length ? byGroup.map(([g, xs]) => <div key={g}>
          <div className="px-4 pt-2 pb-1 text-[11px] font-medium uppercase tracking-[.1em] text-ink-3">{g}</div>
          {xs.map((b) => { const idx = list.indexOf(b); return (
            <button key={b.type} type="button" role="option" aria-selected={idx === hot} title={b.desc} onMouseEnter={() => setHot(idx)} onClick={() => pick(b.type)} className={`w-full text-left flex flex-col px-4 py-1.5 ${idx === hot ? "bg-surface-2" : ""}`}>
              <span className="text-sm text-ink">{b.name}</span>
            </button>); })}
        </div>) : <div className="px-4 py-3 text-sm text-ink-3">No component matches “{q}”.</div>}
      </div>
    </div>,
    document.body,
  );
}
