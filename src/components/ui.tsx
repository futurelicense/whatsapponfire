import { X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { BRAND } from "@/lib/catalog";
import { initials } from "@/lib/format";
import { photoUrl } from "@/lib/images";

export const pageTitle = (title: string) => ({ meta: [{ title: `${title} | ${BRAND.full}` }] });

export function PageHead({ tag, title, children }: { tag: string; title: string; children: ReactNode }) {
  return (
    <div className="pagehead">
      <div className="eyebrow">{tag}</div>
      <h1>{title}</h1>
      <p>{children}</p>
    </div>
  );
}

export function SectionHead({ title, sub, action }: { title: string; sub: string; action?: ReactNode }) {
  return (
    <div className="sectionhead">
      <div>
        <h2>{title}</h2>
        <p>{sub}</p>
      </div>
      {action}
    </div>
  );
}

export const Chip = ({ children, neutral }: { children: ReactNode; neutral?: boolean }) => (
  <span className={`chip ${neutral ? "neutral" : ""}`}>{children}</span>
);

export const StatusChip = ({ status }: { status: string }) => (
  <Chip neutral={!["Completed", "Approved", "Paid", "Refunded", "Active", "Live"].includes(status)}>{status}</Chip>
);

export const Stat = ({ label, value, sub }: { label: string; value: ReactNode; sub: string }) => (
  <div className="card stat">
    <span className="meta">{label}</span>
    <h3>{value}</h3>
    <p className="meta">{sub}</p>
  </div>
);

export const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="summaryrow">
    <span>{label}</span>
    <strong className="rowvalue">{children}</strong>
  </div>
);

const tones = ["", "alt", "third"];
export const tone = (id: string) => tones[[...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 9973, 7) % 3];
export const Avatar = ({ id, name, photo }: { id: string; name: string; photo?: string | null }) =>
  photo ? <img className="avatar" src={photoUrl(photo)} alt="" loading="lazy" width={48} height={48} /> : <div className={`avatar ${tone(id)}`} aria-hidden="true">{initials(name)}</div>;

export function Segmented<T extends string>({ label, options, value, onChange }: {
  label: string; options: readonly { id: T; label: string }[]; value: T; onChange: (id: T) => void;
}) {
  return (
    <div className="radio" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} type="button" className={o.id === value ? "selected" : ""} aria-pressed={o.id === value} onClick={() => onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function SelectField({ label, options, value, onChange }: {
  label: string; options: readonly (string | number)[]; value: string | number; onChange: (value: string) => void;
}) {
  return (
    <label className="field">
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => <option key={o}>{o}</option>)}
      </select>
    </label>
  );
}

export function DataTable({ head, rows, empty }: { head: string[]; rows: { key: string; cells: ReactNode[] }[]; empty: string }) {
  return (
    <div className="tablewrap" tabIndex={0} role="region" aria-label={`Table: ${head.join(", ")}`}>
      <table>
        <thead><tr>{head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
        <tbody>
          {rows.length
            ? rows.map((r) => <tr key={r.key}>{r.cells.map((c, i) => <td key={i} data-label={head[i]}><div className="cell-content">{c}</div></td>)}</tr>)
            : <tr><td colSpan={head.length} className="meta">{empty}</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

export function Modal({ label, onClose, children, presentation = "sheet" }: { label: string; onClose: () => void; children: ReactNode; presentation?: "sheet" | "page" }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog ref={ref} className={`app-modal modal-${presentation}`} aria-label={label} onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <div className="modal-bar"><span>{label}</span><button type="button" className="close" aria-label="Close dialog" onClick={onClose}><X size={20} /></button></div>
      <div className="modal-content">{children}</div>
    </dialog>
  );
}

export const Phone = ({ number }: { number: string }) => <a className="green" href={`tel:+${number}`}>+{number}</a>;

/** Only http(s) links are ever rendered as links. */
export const SafeLink = ({ url }: { url: string }) =>
  /^https?:\/\//i.test(url) ? <a className="green" href={url} target="_blank" rel="noopener noreferrer nofollow">{url}</a> : <>{url || "None"}</>;
