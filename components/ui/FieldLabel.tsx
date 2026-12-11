/** The label above a field in a dialog: one clear style everywhere, so each question stands out from the help text and lists under it. */
export function FieldLabel({ children, req, hint, htmlFor, as = "label" }: { children: React.ReactNode; req?: boolean; hint?: string; htmlFor?: string; as?: "label" | "div" }) {
  const inner = <>{children}{req && <span className="text-brand" aria-hidden>*</span>}{hint && <span className="ms-1 text-xs font-normal text-ink-3">{hint}</span>}</>;
  const cls = "mb-1.5 flex items-baseline gap-0.5 text-sm font-semibold text-ink";
  return as === "div" ? <div className={cls}>{inner}</div> : <label htmlFor={htmlFor} className={cls}>{inner}</label>;
}
