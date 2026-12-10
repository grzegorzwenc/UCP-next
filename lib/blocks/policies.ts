import type { Block } from "@/lib/api/types";
import { BLOCK_BY_TYPE, COLUMN_TYPES, columnsOf } from "./registry";

/**
 * Section policies, set per template: which components may go in each section of pages made from it.
 * Two sections: the main content (the page itself) and a column (inside a 1–3 column container).
 * A policy only narrows what the platform allows — a column never takes a component that does not
 * fit one. Per component: allowed in main / in a column, an optional maximum, required or not.
 * Edits follow it straight away (the picker hides what is blocked); pages that already break it get a
 * must-fix in Page insights before review.
 */
export type SectionId = "main" | "column";
export type SectionPolicy = { blockedMain: string[]; blockedColumn: string[]; max: Record<string, number>; required: string[] };
export const EMPTY_POLICY: SectionPolicy = { blockedMain: [], blockedColumn: [], max: {}, required: [] };
export const parsePolicy = (v: unknown): SectionPolicy => { try { const p = typeof v === "string" ? JSON.parse(v) : v; if (!p || typeof p !== "object") return EMPTY_POLICY;
  const o = p as Partial<SectionPolicy>; return { blockedMain: Array.isArray(o.blockedMain) ? o.blockedMain : [], blockedColumn: Array.isArray(o.blockedColumn) ? o.blockedColumn : [], max: o.max && typeof o.max === "object" ? o.max : {}, required: Array.isArray(o.required) ? o.required : [] }; } catch { return EMPTY_POLICY; } };
export const isEmptyPolicy = (p: SectionPolicy) => !p.blockedMain.length && !p.blockedColumn.length && !Object.keys(p.max).length && !p.required.length;
/** May this component go in this section? (`columns` itself counts as main content.) */
export const allowedIn = (p: SectionPolicy | undefined, section: SectionId, type: string) =>
  section === "column" ? COLUMN_TYPES.includes(type) && !(p?.blockedColumn ?? []).includes(type) : !(p?.blockedMain ?? []).includes(type);
/** How many of this component the page has (top level and inside columns). */
const countOf = (blocks: Block[], type: string) => blocks.reduce((n, b) => n + (b.type === type ? 1 : 0) + (b.type === "columns" ? columnsOf(b).flat().filter((c) => c.type === type).length : 0), 0);
/** Is there room for one more of this component? */
export const underMax = (p: SectionPolicy | undefined, blocks: Block[], type: string) => { const m = p?.max[type]; return !m || countOf(blocks, type) < m; };
export type PolicyIssue = { id: string; blockId?: string; title: string; detail: string };
/** Where the page breaks its template's policy. */
export function policyIssues(p: SectionPolicy | undefined, blocks: Block[], templateName = "the template"): PolicyIssue[] {
  if (!p || isEmptyPolicy(p)) return []; const out: PolicyIssue[] = []; const nm = (t: string) => BLOCK_BY_TYPE[t]?.name ?? t;
  const Tpl = templateName.charAt(0).toUpperCase() + templateName.slice(1); // at the start of a sentence
  for (const b of blocks) {
    if (!allowedIn(p, "main", b.type)) out.push({ id: `pol-main-${b.id}`, blockId: b.id, title: `${nm(b.type)} is not allowed on this page`, detail: `${Tpl} does not allow it in the main content. Remove it or ask a template owner.` });
    if (b.type === "columns") for (const c of columnsOf(b).flat()) if (!allowedIn(p, "column", c.type)) out.push({ id: `pol-col-${c.id}`, blockId: b.id, title: `${nm(c.type)} is not allowed in a column`, detail: `${Tpl} does not allow it inside columns. Move it out or remove it.` });
  }
  for (const [t, m] of Object.entries(p.max)) { const n = countOf(blocks, t); if (m && n > m) out.push({ id: `pol-max-${t}`, title: `Too many ${nm(t)} components (${n} of max ${m})`, detail: `${Tpl} allows at most ${m}.` }); }
  for (const t of p.required) if (!countOf(blocks, t)) out.push({ id: `pol-req-${t}`, title: `${nm(t)} is required`, detail: `Pages made from ${templateName} must have it.` });
  return out;
}
