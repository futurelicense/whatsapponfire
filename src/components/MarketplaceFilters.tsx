import { SlidersHorizontal, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Modal } from "./ui";
/** The same controls are inline on desktop and in a sheet on phones. */
export function MarketplaceFilters({ children, count, active, reset }: { children: ReactNode; count: number; active: string[]; reset: () => void }) {
  const [open, setOpen] = useState(false);
  const controls = <>{children}<button className="textbtn filter-reset" type="button" onClick={reset}>Reset filters</button></>;
  return <>
    <div className="toolbar desktop-filters">{controls}<span className="meta" role="status">{count} matching influencer{count === 1 ? "" : "s"}</span></div>
    <div className="mobile-filters"><div className="filter-heading"><span role="status">{count} influencer{count === 1 ? "" : "s"}</span><button className="button outline small" onClick={() => setOpen(true)}><SlidersHorizontal size={17} /> Filters{active.length ? ` (${active.length})` : ""}</button></div>
      {active.length > 0 && <div className="filter-chips">{active.map((label) => <span className="chip" key={label}>{label}</span>)}<button className="textbtn" onClick={reset} aria-label="Clear all filters"><X size={16} /> Clear</button></div>}
    </div>
    {open && <Modal label="Filter influencers" onClose={() => setOpen(false)}><h2>Find your audience.</h2><div className="fields gap">{controls}<button className="button primary" onClick={() => setOpen(false)}>Show {count} influencer{count === 1 ? "" : "s"}</button></div></Modal>}
  </>;
}
