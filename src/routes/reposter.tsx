import { createFileRoute, Link } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { values } from "@/components/admin/shared";
import { RequireAccount } from "@/components/RequireAccount";
import { Journey, ProofModal, repostStatus } from "@/components/reposts";
import { Modal, PageHead, pageTitle, Row, SafeLink, SectionHead, Stat, StatusChip } from "@/components/ui";
import { useUi } from "@/components/ui-provider";
import { applyAsReposter, joinRepost, submitRepostProof } from "@/lib/api";
import { myReposter, myReposts, share, type Account, type Campaign, type Repost } from "@/lib/domain";
import { count, money } from "@/lib/format";
import { uploadProof } from "@/lib/images";
import { useStore } from "@/lib/store";

export const Route = createFileRoute("/reposter")({ head: () => pageTitle("Reposter hub"), component: Hub });

function Hub() {
  return (
    <>
      <PageHead tag="Reposter hub" title="Share it. Prove it. Get paid.">Repost brand campaigns with your own link, and follow every click and sign-up you bring in.</PageHead>
      <RequireAccount reason="Your links, proofs and earnings are private to you.">{(account) => <Gate key={account.id} account={account} />}</RequireAccount>
    </>
  );
}

function Gate({ account }: { account: Account }) {
  const me = useStore(myReposter);
  const partner = useStore((s) => s.partners.some((p) => p.ownerId === account.id && p.status === "Approved"));
  if (!partner)
    return (
      <div className="card empty">
        <h3>Get approved as a partner first</h3>
        <p>Reposting is open to approved UGC creators and WhatsApp Influencers.</p>
        <div className="actions centered"><Link className="button primary" to="/earn">Become a partner</Link></div>
      </div>
    );
  if (!me || me.status === "Rejected") return <Enroll rejected={me?.status === "Rejected"} />;
  if (me.status === "Pending review") return <div className="card empty"><h3>We’re reviewing your enrolment</h3><p>Campaigns will open up here as soon as you’re approved.</p></div>;
  return <Workspace account={account} />;
}

function Enroll({ rejected }: { rejected: boolean }) {
  const { run, busy } = useUi();
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const v = values(e.currentTarget);
    void run(() => applyAsReposter(v.text("channels"), v.number("audience")), "Enrolment sent for review");
  }
  return (
    <div className="split">
      <form className="card fields" onSubmit={submit}>
        <h3>Become a reposter</h3>
        {rejected && <p className="warn">Your last enrolment wasn’t approved. You can update it and try again.</p>}
        <label className="field">Where do you post?<input name="channels" required minLength={2} maxLength={200} placeholder="e.g. WhatsApp Status, Instagram @ada" /></label>
        <label className="field">How many people do you reach?<input name="audience" type="number" required min={1} step={1} placeholder="800" /></label>
        <label className="check"><input type="checkbox" required /> I’ll post honestly, keep the “#ad” label, and never sign up through my own link or ask others to fake it.</label>
        <button className="button primary" type="submit" disabled={busy}>Enroll as a reposter</button>
      </form>
      <div className="card">
        <h3>How you earn</h3>
        <ul className="list">
          <li>Join a campaign and get your own link.</li>
          <li>Post it, then upload a screenshot showing your views before the Status expires.</li>
          <li>Get a fixed fee when your proof is approved, plus a bonus for each genuine sign-up.</li>
        </ul>
      </div>
    </div>
  );
}

function Workspace({ account }: { account: Account }) {
  const { run, busy } = useUi();
  const reposts = useStore(myReposts);
  const campaigns = useStore((s) => s.campaigns);
  const commission = useStore((s) => s.settings.repostCommission);
  const [openId, setOpenId] = useState<string | null>(null);
  const open = reposts.find((r) => r.id === openId), openCampaign = campaigns.find((c) => c.id === open?.campaignId);
  const available = campaigns.filter((c) => c.status === "Live" && c.userId !== account.id && !reposts.some((r) => r.campaignId === c.id && r.status !== "Expired"));
  const sum = (key: "clicks" | "signups" | "actions" | "net") => reposts.reduce((a, r) => a + r[key], 0);
  return (
    <>
      <div className="grid four stats">
        <Stat label="Clicks" value={count(sum("clicks"))} sub="People, not repeat visits" />
        <Stat label="Sign-ups" value={count(sum("signups"))} sub="Through your links" />
        <Stat label="Took action" value={count(sum("actions"))} sub="Confirmed by brands" />
        <Stat label="Earned" value={money(sum("net"))} sub="From approved reposts" />
      </div>
      <SectionHead title="Your reposts" sub="Share your link, then send proof." action={<Link className="button outline" to="/earnings">Withdraw earnings</Link>} />
      {reposts.length === 0 && <div className="card empty"><p>You haven’t joined a campaign yet.</p></div>}
      <div className="grid">
        {reposts.map((r) => {
          const c = campaigns.find((x) => x.id === r.campaignId);
          return (
            <article className="card partnercard" key={r.id}>
              <div><StatusChip status={repostStatus(r)} /></div>
              <h3>{c?.title ?? "Campaign"}</h3>
              <p className="meta">{r.clicks} clicks · {r.signups} sign-ups · {r.actions} actions</p>
              {r.reviewNote && <p className="warn">{r.reviewNote}</p>}
              <div className="cardfoot"><div className="price">{money(r.net)}</div><button className="button primary wide" aria-label={`Open ${c?.title}`} onClick={() => setOpenId(r.id)}>{r.status === "Joined" ? "Get link & send proof" : "View results"}</button></div>
            </article>
          );
        })}
      </div>
      <SectionHead title="Open campaigns" sub="A place is held for you for 48 hours once you join." />
      {available.length === 0 && <div className="card empty"><p>No new campaigns right now. They appear here as soon as they open.</p></div>}
      <div className="grid">
        {available.map((c) => (
          <article className="card partnercard" key={c.id}>
            <span className="meta">{c.brand} · {Math.max(0, c.slots - c.joined)} of {c.slots} places left</span>
            <h3>{c.title}</h3>
            <p>{c.caption}</p>
            <div className="cardfoot">
              <div className="price">{money(share(c.fee, c.commission))}</div>
              <p className="meta">per approved repost{c.bonus > 0 && c.maxSignups > 0 && `, plus ${money(share(c.bonus, c.commission))} per sign-up`}, after commission</p>
              <button className="button primary wide" disabled={busy} aria-label={`Join ${c.title}`} onClick={() => void run(() => joinRepost(c.id), "You’re in. Your link is ready.")}>Join campaign</button>
            </div>
          </article>
        ))}
      </div>
      <p className="tiny">Our commission on new campaigns is {commission}%.</p>
      {open && openCampaign && <RepostModal account={account} r={open} c={openCampaign} onClose={() => setOpenId(null)} />}
    </>
  );
}

function RepostModal({ account, r, c, onClose }: { account: Account; r: Repost; c: Campaign; onClose: () => void }) {
  const { run, busy, toast } = useUi();
  const prospects = useStore((s) => s.prospects.filter((p) => p.repostId === r.id));
  const [proof, setProof] = useState(false);
  const link = `${location.origin}/r/${r.code}`, post = `${c.caption}\n\n${link}\n\n#ad`;
  const copy = (text: string, what: string) => navigator.clipboard.writeText(text).then(() => toast(`${what} copied`), () => toast("Copying is blocked. Select the text and copy it yourself."));
  const active = c.status === "Live" && ["Joined", "In review", "Approved"].includes(r.status);

  async function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const v = values(e.currentTarget), file = (e.currentTarget.elements.namedItem("screenshot") as HTMLInputElement).files![0]!;
    await run(async () => submitRepostProof(r.id, await uploadProof(account.id, file), v.number("views"), v.text("note")), "Proof sent for review");
  }
  if (proof) return <ProofModal repost={r} onClose={() => setProof(false)} />;
  return (
    <Modal label={c.title} onClose={onClose}>
      <div className="eyebrow">{c.brand}</div>
      <h2>{c.title}</h2>
      {r.reviewNote && <p className="warn">{r.reviewNote}</p>}
      {active && (
        <>
          <label className="field">Your link<input readOnly value={link} onFocus={(e) => e.target.select()} /></label>
          <label className="field">Post this<textarea readOnly value={post} onFocus={(e) => e.target.select()} /></label>
          {c.asset && <Row label="Image or video"><SafeLink url={c.asset} /></Row>}
          <div className="rowactions">
            <a className="button primary" href={`https://wa.me/?text=${encodeURIComponent(post)}`} target="_blank" rel="noopener noreferrer">Share on WhatsApp</a>
            <button className="button outline" onClick={() => void copy(post, "Post")}>Copy post</button>
            <button className="button outline" onClick={() => void copy(link, "Link")}>Copy link</button>
          </div>
        </>
      )}
      <div className="divider" />
      <Row label="Status">{repostStatus(r)}</Row>
      <Row label="Fee after commission">{money(share(r.fee, r.commission))}</Row>
      <Row label="Earned so far">{money(r.net)}</Row>
      {r.status === "Joined" && active && (
        <form className="fields gap" onSubmit={send}>
          <h3>Send proof</h3>
          <label className="field">Screenshot of your post showing its views<input name="screenshot" type="file" accept="image/*" required /></label>
          <label className="field">Views<input name="views" type="number" min={0} step={1} required /></label>
          <label className="field">Note (optional)<input name="note" maxLength={300} /></label>
          <button className="button primary" type="submit" disabled={busy}>{busy ? "Uploading…" : "Send proof"}</button>
        </form>
      )}
      {r.proof && r.status !== "Joined" && <button className="button outline wide" onClick={() => setProof(true)}>View my proof</button>}
      <h3 className="gap">Your prospects</h3>
      {prospects.length === 0 && <p className="meta">Nobody has opened your link yet.</p>}
      {prospects.slice(0, 50).map((p, i) => (
        <div className="cartitem" key={p.id}>
          <div className="summaryrow"><strong>Prospect {prospects.length - i}</strong>{p.bonusStatus !== "None" && <span className="meta">Bonus {money(share(p.bonus, r.commission))}: {p.bonusStatus.toLowerCase()}</span>}</div>
          <Journey p={p} />
        </div>
      ))}
    </Modal>
  );
}
