import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { campaignCost, type Campaign, type Prospect, type Repost } from "@/lib/domain";
import { count, date, money, time } from "@/lib/format";
import { proofUrl } from "@/lib/images";
import { useStore } from "@/lib/store";
import { DataTable, Modal, Row, StatusChip } from "./ui";

/** "Joined" is the reposter's side of it; everyone else cares that proof hasn't come yet. */
export const repostStatus = (r: Repost) => (r.status === "Joined" ? "Awaiting proof" : r.status);
export const totals = (reposts: Repost[]) => ({
  clicks: reposts.reduce((a, r) => a + r.clicks, 0), signups: reposts.reduce((a, r) => a + r.signups, 0),
  actions: reposts.reduce((a, r) => a + r.actions, 0), spent: reposts.reduce((a, r) => a + r.gross, 0),
});

export function CampaignTable({ campaigns }: { campaigns: Campaign[] }) {
  const reposts = useStore((s) => s.reposts);
  return (
    <DataTable head={["Campaign", "Brand", "Budget", "Reposters", "Clicks", "Sign-ups", "Status", "Results"]} empty="No repost campaigns yet." rows={campaigns.map((c) => {
      const t = totals(reposts.filter((r) => r.campaignId === c.id));
      return {
        key: c.id,
        cells: [c.title, c.brand, money(campaignCost(c)), `${c.joined} of ${c.slots}`, count(t.clicks), count(t.signups), <StatusChip status={c.status} />,
          <Link className="button outline small" to="/campaign/$id" params={{ id: c.id }} aria-label={`Open ${c.title}`}>Open</Link>],
      };
    })} />
  );
}

/** One prospect's thread: clicked, signed up, took action. */
export function Journey({ p }: { p: Prospect }) {
  const steps = [["Clicked link", p.clickedAt], ["Signed up", p.signedUpAt], ["Took action", p.actedAt]] as const;
  return (
    <ol className="journey">
      {steps.map(([label, at]) => <li key={label} className={at ? "done" : ""}><strong>{label}</strong><span className="meta">{at ? `${date(at)}, ${time(at)}` : "Not yet"}</span></li>)}
    </ol>
  );
}

export function ProofModal({ repost, onClose, children }: { repost: Repost; onClose: () => void; children?: React.ReactNode }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { proofUrl(repost.proof!).then(setUrl, () => setFailed(true)); }, [repost.proof]);
  return (
    <Modal label={`Proof from ${repost.name}`} onClose={onClose}>
      <h2>Proof of repost</h2>
      <Row label="Reposter">{repost.name}</Row>
      <Row label="Views they reported">{count(repost.proofViews ?? 0)}</Row>
      {repost.proofNote && <Row label="Note">{repost.proofNote}</Row>}
      <Row label="Status">{repostStatus(repost)}</Row>
      {failed ? <p className="warn">The screenshot couldn’t be loaded. Close this and try again.</p> : url ? <a href={url} target="_blank" rel="noopener noreferrer"><img className="proof" src={url} alt={`Screenshot sent by ${repost.name}`} /></a> : <p role="status">Loading screenshot…</p>}
      {children}
    </Modal>
  );
}
