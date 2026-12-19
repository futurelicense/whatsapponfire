import type { ReactNode } from "react";
import { useUi } from "@/components/ui-provider";

export const Panel = ({ title, sub, action, children }: { title: string; sub: string; action?: ReactNode; children: ReactNode }) => (
  <div className="card panel"><div className="panelhead"><div><h3>{title}</h3><p>{sub}</p></div>{action}</div>{children}</div>
);
export const StatusSelect = <T extends string>({ label, options, value, onChange }: { label: string; options: readonly T[]; value: T; onChange: (v: T) => void }) => {
  const { busy } = useUi();
  return <select aria-label={label} value={value} disabled={busy} onChange={(e) => onChange(e.target.value as T)}>{options.map((o) => <option key={o}>{o}</option>)}</select>;
};
export function Field({ label, ...input }: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return <label className="field">{label}<input {...input} /></label>;
}
/** Reads a submitted form by field name. */
export function values(form: HTMLFormElement) {
  const data = new FormData(form);
  return { text: (k: string) => String(data.get(k) ?? "").trim(), number: (k: string) => Number(data.get(k) ?? 0), checked: (k: string) => data.has(k) };
}
