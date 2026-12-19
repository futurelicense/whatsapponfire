import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { QuestCard, questGoal } from "@/components/quests";
import { Loaded } from "@/components/RequireAccount";
import { DataTable, Modal, PageHead, pageTitle, SectionHead, Stat, StatusChip } from "@/components/ui";
import { useUi } from "@/components/ui-provider";
import { leaveQuest } from "@/lib/api";
import { myQuests, myWallet, openQuests, paidFor, QUEST_KINDS, type MyQuest, type QuestKind, type QuestResult } from "@/lib/domain";
import { count, date, dayTime, money } from "@/lib/format";
import { useStore } from "@/lib/store";

export const Route = createFileRoute("/quests")({
  head: () => ({ meta: [...pageTitle("Quests").meta, { name: "description", content: "Take a quest, bring a brand real orders, bookings or deals, and get paid for each one." }] }),
  component: Page,
});

function Page() {
  const quests = useStore(openQuests), mine = useStore(myQuests), wallet = useStore(myWallet);
  // Keeps "this week" and the link's state right on a page left open.
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 60_000); return () => clearInterval(t); }, []);
  return (
    <>
      <PageHead tag="WhatsAppers quests" title="Pick a target. Get paid for results.">Help a brand win real orders, bookings or deals with your own link. You earn for each one, plus a bonus when you hit the target.</PageHead>
      <Loaded>
        {mine.length > 0 && (
          <div id="mine">
            <SectionHead title="My quests" sub={`Your wallet has ${money(wallet.available)} ready.`} action={<Link className="button outline" to="/whatsappers">Open wallet</Link>} />
            <div className="questlist">{mine.map((m) => <Mine key={m.entry.id} m={m} />)}</div>
          </div>
        )}
        <SectionHead title="Open quests" sub="Take as many as you can handle. Joining is free." />
        {quests.length ? <div className="grid">{quests.map((q) => <QuestCard key={q.id} quest={q} />)}</div>
          : <div className="card empty"><h3>No open quests right now</h3><p>New ones appear here as soon as they open. Until then, share your WhatsApper link.</p><Link className="button primary" to="/whatsappers">Go to WhatsAppers</Link></div>}
        <SectionHead title="How quests work" sub="The same rules for everyone." />
        <div className="grid four">{STEPS.map(([title, text], i) => <div className="card step3d" key={title}><span className="stepno">{i + 1}</span><h3>{title}</h3><p>{text}</p></div>)}</div>
        <p className="tiny gap">Never collect money from customers or promise anything the offer doesn’t say. Earnings aren’t guaranteed.</p>
      </Loaded>
    </>
  );
}
const STEPS = [
  ["Take a quest", "You get a link of your own for that quest."],
  ["Share it", "Send it to people who’d want the offer. They order or pick a time on the page."],
  ["We confirm", "Our team passes customers to the brand and checks the order, visit or deal really happened."],
  ["You get paid", "Each confirmed result goes into your WhatsAppers wallet. Hitting the target adds the bonus."],
] as const;

/** What a result's status means for this kind of quest, in the WhatsApper's words. */
function progress(r: QuestResult, kind: QuestKind) {
  if (r.status === "Approved") return "Approved";
  if (r.status === "Rejected") return "Didn’t count";
  if (r.status === "Attended") return "Attended, waiting to close";
  return r.startsAt && r.startsAt > Date.now() ? "Booked" : kind === "orders" ? "Being checked" : "Checking attendance";
}

function Mine({ m: { quest: q, entry, results, week, done, open, full } }: { m: MyQuest }) {
  const { toast, run, busy } = useUi();
  const [listing, setListing] = useState(false);
  const link = `${location.origin}/q/${entry.code}`, kind = QUEST_KINDS[q.kind];
  const post = `${q.title} – ${q.brand}\n\n${q.offer}\n\n${q.kind === "orders" ? "Order here" : "Book a time here"}: ${link}\n\n#ad I earn when you ${q.kind === "orders" ? "order" : "book"} through my link.`;
  const copy = () => navigator.clipboard.writeText(link).then(() => toast("Link copied"), () => toast("Copying is blocked. Select the link and copy it yourself."));
  const waiting = results.filter((r) => r.status === "New" || r.status === "Attended").length;
  return (
    <article className="card">
      <div className="summaryrow"><div><h3>{q.title}</h3><p className="meta">For {q.brand} · {questGoal(q)}{open ? ` · ends ${date(q.endsAt)}` : ""}</p></div><StatusChip status={open ? "Live" : "Ended"} /></div>
      <div className="potbar" role="img" aria-label={`${done} of ${q.target} ${kind.many}`}><span style={{ width: `${Math.min(1, done / q.target) * 100}%` }} /></div>
      <p className="meta">{count(done)} of {count(q.target)} {kind.many}{q.weeks > 1 ? ` in week ${week + 1} of ${q.weeks}` : ""}. {done >= q.target ? `Target reached${q.bonus ? `, ${money(q.bonus)} bonus added` : ""}.` : q.bonus ? `Reach it for a ${money(q.bonus)} bonus.` : ""}</p>
      {open && (full
        ? <p className="info">{done >= q.target ? (q.weeks > 1 && week + 1 < q.weeks ? "Your link opens again when your next week starts." : "You’ve hit the target, so your link is now closed.") : "You have enough customers waiting to reach the target, so your link is paused. It opens again if any of them don’t count."}</p>
        : (
          <>
            <label className="field">Your quest link<input readOnly value={link} aria-label={`Your link for ${q.title}`} onFocus={(e) => e.target.select()} /></label>
            <div className="rowactions gap">
              <a className="button primary" href={`https://wa.me/?text=${encodeURIComponent(post)}`} target="_blank" rel="noopener noreferrer">Share on WhatsApp</a>
              <button className="button outline" onClick={() => void copy()}>Copy link</button>
              {!results.length && <button className="button outline" disabled={busy} onClick={() => { if (window.confirm("Leave this quest? Your link will stop working.")) void run(() => leaveQuest(entry.id), "You’ve left the quest"); }}>Leave quest</button>}
            </div>
          </>
        ))}
      <details className="gap"><summary>What to do</summary><p className="offertext">{q.brief}</p></details>
      <div className="grid stats gap">
        <Stat label="Link opened by" value={count(entry.clicks)} sub="People, not repeat visits" />
        <Stat label="In progress" value={count(waiting)} sub={q.kind === "orders" ? "Orders being checked" : "Booked or being checked"} />
        <Stat label="Earned" value={money(results.reduce((a, r) => a + paidFor(r), 0))} sub="Including bonuses" />
      </div>
      {results.length > 0 && <button className="button outline small gap" onClick={() => setListing(true)}>See all {count(results.length)} customer{results.length === 1 ? "" : "s"}</button>}
      {listing && (
        <Modal label={`Customers for ${q.title}`} onClose={() => setListing(false)}>
          <h2>Your customers</h2>
          <p>We don’t show who they are, to protect their privacy.</p>
          <DataTable head={["Customer", q.kind === "orders" ? "Ordered" : "Booked for", "Status", "Earned"]} empty="" rows={results.map((r, i) => ({
            key: r.id, cells: [`Customer ${results.length - i}`, r.startsAt ? dayTime(r.startsAt) : date(r.createdAt), <><StatusChip status={progress(r, q.kind)} />{r.note && <span className="meta"> {r.note}</span>}</>, paidFor(r) ? `${money(r.reward)}${r.bonus ? ` + ${money(r.bonus)} bonus` : ""}` : "–"],
          }))} />
        </Modal>
      )}
    </article>
  );
}
