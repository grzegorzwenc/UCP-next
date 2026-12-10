"use client";
import { useState } from "react";
import { ModalShell } from "@/components/models/ModalShell";
import { BLOCKS, COLUMN_TYPES, PAGE_EXCLUDED } from "@/lib/blocks/registry";
import { type SectionPolicy, isEmptyPolicy } from "@/lib/blocks/policies";

const PAGE_BLOCKS = BLOCKS.filter((b) => !PAGE_EXCLUDED.includes(b.group));
const nameOf = (t: string) => BLOCKS.find((b) => b.type === t)?.name ?? t;

/** The summary card in Template settings, with "Edit policies". */
export function SectionPoliciesCard({ policy, readOnly, onEdit }: { policy: SectionPolicy; readOnly: boolean; onEdit: () => void }) {
  const mainOk = PAGE_BLOCKS.filter((b) => !policy.blockedMain.includes(b.type)).length;
  const colOk = COLUMN_TYPES.filter((t) => !policy.blockedColumn.includes(t));
  const maxes = Object.entries(policy.max).filter(([, m]) => m > 0);
  const rows: [string, string][] = [
    ["Main content", isEmptyPolicy(policy) ? "Every page component" : `${mainOk} of ${PAGE_BLOCKS.length} components${maxes.length ? ` · ${maxes.map(([t, m]) => `${nameOf(t)} max ${m}`).join(", ")}` : ""}`],
    ["In a column", colOk.length === COLUMN_TYPES.length ? "Every component that fits a column" : colOk.map(nameOf).join(", ") || "Nothing"],
    ["Required", policy.required.length ? policy.required.map(nameOf).join(", ") : "Nothing"],
  ];
  return <div className="border border-line rounded-lg p-3">
    <div className="text-xs text-ink-2 font-medium">Section policies</div>
    <p className="text-xs text-ink-3 mt-1 mb-2">Which components may go in each section of pages made from this template.</p>
    {rows.map(([a, b]) => <div key={a} className="flex items-start justify-between gap-3 border-t border-line py-1.5 text-xs"><b className="font-medium text-ink whitespace-nowrap">{a}</b><span className="text-right text-ink-3">{b}</span></div>)}
    {!readOnly && <button type="button" className="btn btn-sm btn-secondary mt-2" onClick={onEdit}>Edit policies</button>}
  </div>;
}

/**
 * Edit the policy: one row per page component; allow it in the main content and/or in a column,
 * set a maximum, make it required. Components that do not fit a column cannot be allowed there.
 */
export function SectionPoliciesDialog({ templateName, used, policy, onClose, onSave }: { templateName: string; used: number; policy: SectionPolicy; onClose: () => void; onSave: (p: SectionPolicy) => void }) {
  const [p, setP] = useState<SectionPolicy>(policy);
  const flip = (list: string[], t: string) => (list.includes(t) ? list.filter((x) => x !== t) : [...list, t]);
  const box = "size-4 accent-[var(--brand)] cursor-pointer";
  return <ModalShell title={`Section policies · ${templateName}`} subtitle={`Applies to the ${used} page${used === 1 ? "" : "s"} made from this template`} width={760} onClose={onClose}
    footer={<><button type="button" className="btn btn-sm btn-secondary me-auto" onClick={() => setP({ blockedMain: [], blockedColumn: [], max: {}, required: [] })}>Allow everything</button><button type="button" className="btn btn-sm btn-secondary" onClick={onClose}>Cancel</button><button type="button" className="btn btn-sm btn-primary" onClick={() => onSave(p)}>Save policies</button></>}>
    <p className="mb-3 rounded-md bg-warn-soft px-3 py-2 text-xs text-ink">Site admins and template owners only. New edits follow the policy straight away; pages that already break it get a <b>must fix</b> in Page insights before review.</p>
    <table className="w-full text-sm">
      <thead><tr className="text-xs text-ink-3"><th className="py-2 text-left font-medium">Component</th><th className="w-28 font-medium">Main content</th><th className="w-28 font-medium">In a column</th><th className="w-24 font-medium">Max on page</th><th className="w-20 font-medium">Required</th></tr></thead>
      <tbody>{PAGE_BLOCKS.map((b) => { const fits = COLUMN_TYPES.includes(b.type); return <tr key={b.type} className="border-t border-line">
        <td className="py-2"><span className="text-ink">{b.name}</span><span className="block text-xs text-ink-3">{b.group}</span></td>
        <td className="text-center"><input type="checkbox" className={box} aria-label={`${b.name} in the main content`} checked={!p.blockedMain.includes(b.type)} onChange={() => setP({ ...p, blockedMain: flip(p.blockedMain, b.type) })} /></td>
        <td className="text-center">{fits ? <input type="checkbox" className={box} aria-label={`${b.name} in a column`} checked={!p.blockedColumn.includes(b.type)} onChange={() => setP({ ...p, blockedColumn: flip(p.blockedColumn, b.type) })} /> : <span className="text-ink-4" title="Too wide for a column">—</span>}</td>
        <td className="text-center"><input type="number" min={0} max={20} className="bdl-field !h-7 !w-16 !px-2 text-center" aria-label={`Most ${b.name} on a page`} placeholder="—" value={p.max[b.type] ?? ""} onChange={(e) => { const n = Number(e.target.value); const max = { ...p.max }; if (n > 0) max[b.type] = n; else delete max[b.type]; setP({ ...p, max }); }} /></td>
        <td className="text-center"><input type="checkbox" className={box} aria-label={`${b.name} required`} checked={p.required.includes(b.type)} onChange={() => setP({ ...p, required: flip(p.required, b.type) })} /></td>
      </tr>; })}</tbody>
    </table>
    <p className="mt-3 text-xs text-ink-3">Columns hold 1–3 components side by side; nothing nests deeper than one level.</p>
  </ModalShell>;
}
