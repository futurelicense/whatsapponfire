import { createFileRoute, Link } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { CampaignFields, readCampaign } from "@/components/CampaignFields";
import { RequireAccount } from "@/components/RequireAccount";
import { Journey, ProofModal, repostStatus, totals } from "@/components/reposts";
import { Chip, DataTable, Modal, PageHead, pageTitle, Row, SafeLink, SectionHead, Stat, StatusChip } from "@/components/ui";
import { useUi } from "@/components/ui-provider";
import { admin, markAction } from "@/lib/api";
import { campaignCost, isAdmin, type Campaign } from "@/lib/domain";
import { count, money } from "@/lib/format";
import { sendRefund } from "@/lib/payments";
import { useStore } from "@/lib/store";

/** Results for the brand. Admins get the same page, with the controls to run it. */
export const Route = createFileRoute("/campaign/$id")({ head: () => pageTitle("Campaign results"), component: Page });

function Page() {
  const { id } = Route.useParams();
  return (
    <RequireAccount reason="Campaign results are private to the brand.">{(account) => <Find key={id} id={id} me={account.id} />}</RequireAccount>
  );
}
function Find({ id, me }: { id: string; me: string }) {
  const c = useStore((s) => s.campaigns.find((x) => x.id === id));
  const boss = useStore(isAdmin);
  if (!c || (c.userId !== me && !boss)) return <div className="card empty"><h3>Campaign not found</h3><p>It may belong to another account.</p><div className="actions centered"><Link className="button primary" to="/dashboard">Go to my dashboard</Link></div></div>;
  return <Results c={c} boss={boss} />;
}

function Results({ c, boss }: { c: Campaign; boss: boolean }) {
  const { run, busy, toast } = useUi();
  const reposts = useStore((s) => s.reposts.filter((r) => r.campaignId === c.id));
  const prospects = useStore((s) => s.prospects.filter((p) => p.campaignId === c.id));
  const contacts = useStore((s) => s.contacts);
  const [proofId, setProofId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [from, setFrom] = useState("");
  const t = totals(reposts), proof = reposts.find((r) => r.id === proofId);
  const person = (id: string) => contacts.find((x) => x.prospectId === id);
  const clean = prospects.filter((p) => p.bonusStatus === "Pending" && !person(p.id)?.flag);
  const rows = prospects.filter((p) => !from || p.repostId === from);

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const input = readCampaign(e.currentTarget);
    if (await run(() => admin.updateCampaign(c.id, input), "Campaign saved")) setEditing(false);
  }
  async function end() {
    const note = window.prompt(`End “${c.title}”? Links stop working, and anything unspent goes back to the brand.\n\nReason (kept in your records):`);
    if (note === null) return;
    await run(async () => { const r = await sendRefund({ itemId: c.itemId, note }); toast(r.reason ?? `Campaign ended. Refund: ${r.status}`); });
  }
  async function decide(status: "Approved" | "Rejected" | "Joined") {
    const note = status === "Approved" ? "" : window.prompt(status === "Joined" ? "What’s wrong with this proof? The reposter will see this." : "Why are you rejecting it? The reposter will see this.");
    if (note === null) return;
    if (await run(() => admin.decideRepost(proofId!, status, note), status === "Joined" ? "Asked for new proof" : `Repost ${status.toLowerCase()}`)) setProofId(null);
  }
  return (
    <>
      <PageHead tag={`Repost campaign · ${c.brand}`} title={c.title}><StatusChip status={c.status} /></PageHead>
      {c.status === "In review" && !boss && <p className="info">Paid. Our team is reviewing it, and will open it to reposters once approved.</p>}
      {boss && (
        <div className="rowactions gap">
          {c.status === "In review" && <button className="button primary" disabled={busy} onClick={() => void run(() => admin.launchCampaign(c.id), "Campaign is live")}>Approve and go live</button>}
          {(c.status === "In review" || c.status === "Live") && <button className="button outline" onClick={() => setEditing(true)}>Edit campaign</button>}
          {(c.status === "In review" || c.status === "Live") && <button className="button danger" disabled={busy} onClick={() => void end()}>{c.status === "Live" ? "End and refund unspent" : "Reject and refund"}</button>}
          {c.status === "Awaiting payment" && <button className="button danger" disabled={busy} onClick={() => void run(() => admin.setItemStatus(c.itemId, "Cancelled"), "Campaign cancelled")}>Cancel unpaid campaign</button>}
        </div>
      )}
      <div className="grid four stats gap">
        <Stat label="Clicks" value={count(t.clicks)} sub="People, not repeat visits" />
        <Stat label="Sign-ups" value={count(t.signups)} sub={t.clicks ? `${Math.round((t.signups / t.clicks) * 100)}% of clicks` : "None yet"} />
        <Stat label="Took action" value={count(t.actions)} sub="Marked below" />
        <Stat label="Spent" value={money(t.spent)} sub={`of ${money(campaignCost(c))}`} />
      </div>

      <SectionHead title="Reposters" sub={`${c.joined} of ${c.slots} places taken · ${money(c.fee)} per approved repost`} />
      <DataTable head={["Reposter", "Views", "Clicks", "Sign-ups", "Actions", "Cost", "Status", "Proof"]} empty="No reposters have joined yet." rows={reposts.map((r) => ({
        key: r.id,
        cells: [r.name, r.proofViews === null ? "–" : count(r.proofViews), count(r.clicks), count(r.signups), count(r.actions), money(r.gross), <StatusChip status={repostStatus(r)} />,
          r.proof ? <button className="button outline small" aria-label={`View proof from ${r.name}`} onClick={() => setProofId(r.id)}>View</button> : "–"],
      }))} />

      <SectionHead title="Prospects" sub="Each person’s journey, latest first. Mark those who bought or booked."
        action={boss && clean.length > 0 ? <button className="button primary" disabled={busy} onClick={() => void run(() => admin.decideBonuses(clean.map((p) => p.id), true), "Bonuses approved")}>Approve {clean.length} unflagged bonus{clean.length === 1 ? "" : "es"}</button> : undefined} />
      {reposts.length > 1 && <label className="field">Show<select value={from} onChange={(e) => setFrom(e.target.value)}><option value="">All reposters</option>{reposts.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>}
      {rows.length === 0 && <div className="card empty"><p>Nobody has opened a link yet.</p></div>}
      <div className="threads">
        {rows.map((p) => {
          const who = person(p.id), via = reposts.find((r) => r.id === p.repostId)?.name;
          return (
            <article className="card" key={p.id}>
              <div className="summaryrow">
                <div><h3>{who?.name ?? "Visitor"}</h3><p className="meta">{who && <>+{who.phone}{who.email && ` · ${who.email}`} · </>}via {via}</p></div>
                {p.signedUpAt && <button className={`button small ${p.actedAt ? "outline" : "primary"}`} disabled={busy} aria-label={`${p.actedAt ? "Undo action for" : "Mark action for"} ${who?.name}`} onClick={() => void run(() => markAction(p.id, !p.actedAt), "Journey updated")}>{p.actedAt ? "Undo action" : "Took action"}</button>}
              </div>
              <Journey p={p} />
              {boss && (who?.flag || p.bonusStatus !== "None") && (
                <div className="rowactions">
                  {who?.flag && <Chip neutral>⚠ {who.flag}</Chip>}
                  {p.bonusStatus !== "None" && <span className="meta">Bonus {money(p.bonus)}: {p.bonusStatus.toLowerCase()}</span>}
                  {p.bonusStatus === "Pending" && (
                    <><button className="button outline small" disabled={busy} aria-label={`Approve bonus for ${who?.name}`} onClick={() => void run(() => admin.decideBonuses([p.id], true), "Bonus approved")}>Approve</button>
                      <button className="button outline small" disabled={busy} aria-label={`Reject bonus for ${who?.name}`} onClick={() => void run(() => admin.decideBonuses([p.id], false), "Bonus rejected")}>Reject</button></>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>

      <SectionHead title="Campaign details" sub="What reposters and prospects see." />
      <div className="card">
        <Row label="Post">{c.caption}</Row>
        {c.asset && <Row label="Image or video"><SafeLink url={c.asset} /></Row>}
        <Row label="Sign-up page">{c.offer}</Row>
        {c.nextUrl && <Row label="Then sent to"><SafeLink url={c.nextUrl} /></Row>}
        <Row label="Sign-up bonus">{money(c.bonus)}, for up to {count(c.maxSignups)} sign-ups</Row>
        <Row label="Order">{c.orderId}</Row>
      </div>

      {proof && (
        <ProofModal repost={proof} onClose={() => setProofId(null)}>
          {boss && proof.status === "In review" && (
            <div className="fields gap">
              <button className="button primary" disabled={busy} onClick={() => void decide("Approved")}>Approve and pay {money(proof.fee)}</button>
              <button className="button outline" disabled={busy} onClick={() => void decide("Joined")}>Ask for new proof</button>
              <button className="button danger" disabled={busy} onClick={() => void decide("Rejected")}>Reject</button>
            </div>
          )}
        </ProofModal>
      )}
      {editing && (
        <Modal label="Edit campaign" onClose={() => setEditing(false)}>
          <h2>Edit campaign</h2>
          <p>{c.status === "Live" ? "Amounts are locked now that it’s live." : "Amounts can’t add up to more than the brand paid."}</p>
          <form className="fields gap" onSubmit={save}><CampaignFields c={c} amountsLocked={c.status === "Live"} /><button className="button primary" type="submit" disabled={busy}>Save campaign</button></form>
        </Modal>
      )}
    </>
  );
}
