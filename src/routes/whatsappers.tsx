import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { Loaded } from "@/components/RequireAccount";
import { DataTable, pageTitle, SectionHead, Segmented, Stat, StatusChip } from "@/components/ui";
import { QuestCard } from "@/components/quests";
import { useUi } from "@/components/ui-provider";
import { BankModal, WithdrawModal } from "@/components/wallet";
import { Badge, Countdown, Leaderboard, PhotoPicker, PotMeter } from "@/components/whatsappers";
import { joinWhatsappers } from "@/lib/api";
import { BRAND } from "@/lib/catalog";
import { currentAccount, level, myPayouts, myReferrals, myQuests, myWallet, myWhatsapper, openQuests, type Account, type Referral, type Whatsapper } from "@/lib/domain";
import { count, date, money } from "@/lib/format";
import { useStore } from "@/lib/store";

export const Route = createFileRoute("/whatsappers")({
  head: () => ({ meta: [...pageTitle("WhatsAppers").meta, { name: "description", content: `Invite people to ${BRAND.full} with your own link and earn from the pot for each genuine referral.` }] }),
  component: Page,
});

function Page() {
  const { signIn, run, busy } = useUi();
  const board = useStore((s) => s.board);
  const account = useStore(currentAccount);
  const me = useStore(myWhatsapper);
  const [view, setView] = useState<"round" | "all">("round");
  const round = board.round, live = round?.open ?? false;
  const leaders = view === "round" ? board.leaders : board.allTime;
  const join = () => (account ? void run(joinWhatsappers, "You’re a WhatsApper. Your link is ready.") : signIn(() => void run(joinWhatsappers, "You’re a WhatsApper. Your link is ready.")));
  return (
    <>
      <div className="wahead">
        <div>
          <div className="eyebrow">WhatsAppers</div>
          <h1>Share the fire. <br /><span className="green">Cash out.</span></h1>
          <p>{live && round ? `Earn ${money(round.reward)} for each genuine person you bring to ${BRAND.full}, until the pot runs out.` : `Invite people to ${BRAND.full} with your own link and earn from each declared pot.`}</p>
        </div>
        <div className="potcard">
          {round ? (
            <>
              <span className="meta">{live ? round.left >= round.reward ? "Pot still to be won" : "This pot has been won" : "Last round ended"} · {round.name}</span>
              <div className="potvalue">{money(live ? round.left : round.pot)}</div>
              {live ? <PotMeter round={round} /> : <p className="meta">The next pot will appear here when it’s declared.</p>}
              {live && round.endsAt && <Countdown to={round.endsAt} />}
            </>
          ) : <><span className="meta">Next pot</span><div className="potvalue">Coming soon</div><p className="meta">Get your link now, so you’re ready when it’s declared.</p></>}
          {!me && <button className="button primary wide" disabled={busy} onClick={join}>Become a WhatsApper</button>}
        </div>
      </div>
      <Loaded>
        {account && me && <Mine account={account} me={me} />}
        <SectionHead title="Leaderboard" sub={view === "round" ? (round ? `${round.name}. Ranked by approved referrals.` : "It starts with the first round.") : "Every round, ranked by approved referrals."}
          action={<Segmented label="Leaderboard period" options={[{ id: "round", label: "This round" }, { id: "all", label: "All time" }]} value={view} onChange={setView} />} />
        <Leaderboard leaders={leaders} me={account?.id ?? null} share={round && live ? round.left / round.pot : 0} />
        {!leaders.length && <div className="card empty gap"><h3>The podium is empty</h3><p>The first approved referral takes first place.</p></div>}
        <Quests />
        {me && <History />}
        {board.recent.length > 0 && (
          <>
            <SectionHead title="Latest cash-outs" sub={`${money(board.paidOut)} sent to WhatsAppers so far.`} />
            <div className="cashouts">{board.recent.map((x) => <span className="chip" key={x.id}>{x.nick} cashed out {money(x.amount)}</span>)}</div>
          </>
        )}
        <SectionHead title="How it works" sub="Simple, and the same for everyone." />
        <Steps />
      </Loaded>
    </>
  );
}

function Quests() {
  const quests = useStore(openQuests), mine = useStore(myQuests);
  if (!quests.length) return null;
  return (
    <>
      <SectionHead title="Quests" sub="Pick a target, help a brand hit it, and earn into the same wallet." action={<Link className="button outline" to="/quests">{mine.length ? "My quests" : "See all quests"}</Link>} />
      <div className="grid">{quests.slice(0, 3).map((q) => <QuestCard key={q.id} quest={q} />)}</div>
    </>
  );
}

function Steps() {
  const round = useStore((s) => s.board.round), least = useStore((s) => s.settings.affiliateMinWithdrawal);
  const steps = [
    ["Share your link", "Post it on your Status, in groups you belong to, or send it to a friend."],
    ["They join and take part", `A referral counts on their first paid order${round?.minOrder ? ` of ${money(round.minOrder)} or more` : ""}, or their first approved repost. Signing up alone doesn’t count.`],
    ["We check it", "Our team approves genuine referrals. Fake accounts, self-referrals and refunded orders don’t earn."],
    ["Cash out", `Withdraw to your bank from ${money(least)}.`],
  ] as const;
  return (
    <>
      <div className="grid four">{steps.map(([title, text], i) => <div className="card step3d" key={title}><span className="stepno">{i + 1}</span><h3>{title}</h3><p>{text}</p></div>)}</div>
      <p className="tiny gap">You earn only from people you invite yourself, never from the people they invite. Joining is free, and earnings aren’t guaranteed.</p>
    </>
  );
}

function Mine({ account, me }: { account: Account; me: Whatsapper }) {
  const { toast } = useUi();
  const round = useStore((s) => s.board.round);
  const rank = useStore((s) => s.board.leaders.findIndex((l) => l.id === s.userId) + 1);
  const referrals = useStore(myReferrals);
  const wallet = useStore(myWallet);
  const bank = useStore((s) => s.banks.find((b) => b.userId === s.userId));
  const least = useStore((s) => s.settings.affiliateMinWithdrawal);
  const [dialog, setDialog] = useState<"bank" | "withdraw" | null>(null);
  const link = `${location.origin}/w/${me.code}`;
  const approved = referrals.filter((r) => r.status === "Approved").length, lv = level(approved);
  const post = round?.open ? `I’m on ${BRAND.full}, where businesses, influencers and creators grow on WhatsApp. Join with my link:\n${link}\n\n#ad I earn when people I invite take part.` : `Join me on ${BRAND.full}, where businesses, influencers and creators grow on WhatsApp:\n${link}\n\n#ad I may earn when people I invite take part.`;
  const copy = () => navigator.clipboard.writeText(link).then(() => toast("Link copied"), () => toast("Copying is blocked. Select the link and copy it yourself."));
  return (
    <>
      <div className="split gap">
        <div className="card">
          <div className="summaryrow"><h3>Your link</h3><Badge total={approved} /></div>
          <label className="field">Share this everywhere you’re allowed to<input readOnly value={link} aria-label="Your invite link" onFocus={(e) => e.target.select()} /></label>
          <div className="rowactions gap">
            <a className="button primary" href={`https://wa.me/?text=${encodeURIComponent(post)}`} target="_blank" rel="noopener noreferrer">Share on WhatsApp</a>
            <button className="button outline" onClick={() => void copy()}>Copy link</button>
          </div>
          <div className="divider" />
          <PhotoPicker account={account} />
        </div>
        <div className="card">
          <h3>Your wallet</h3>
          <div className="potvalue small">{money(wallet.available)}</div>
          <div className="potbar" role="img" aria-label={`${money(wallet.available)} of the ${money(least)} needed to withdraw`}><span style={{ width: `${Math.min(1, wallet.available / least) * 100}%` }} /></div>
          <p className="meta">{wallet.available >= least ? "Ready to withdraw." : `${money(least - wallet.available)} more to reach the ${money(least)} smallest withdrawal.`}{wallet.pending > 0 && ` ${money(wallet.pending)} is being checked.`}</p>
          <div className="rowactions gap">
            {bank && <button className="button primary" disabled={wallet.available < least} onClick={() => setDialog("withdraw")}>Withdraw</button>}
            <button className={`button ${bank ? "outline" : "primary"}`} onClick={() => setDialog("bank")}>{bank ? "Change bank" : "Add bank account"}</button>
          </div>
          <div className="divider" />
          <p className="meta">{lv.next ? `${lv.name}: ${lv.next.at - approved} more approved referral${lv.next.at - approved === 1 ? "" : "s"} to reach ${lv.next.name}.` : `${lv.name}: the top level.`}</p>
          <div className="potbar xp" aria-hidden="true"><span style={{ width: `${lv.progress * 100}%` }} /></div>
        </div>
      </div>
      <div className="grid four stats gap">
        <Stat label="Your place" value={rank ? `#${rank}` : "–"} sub={round ? (rank ? "In this round" : "Not on the board yet") : "Starts with a round"} />
        <Stat label="Link opened by" value={count(me.clicks)} sub="People, not repeat visits" />
        <Stat label="Signed up" value={count(referrals.length)} sub="Through your link" />
        <Stat label="Earned" value={money(wallet.earned)} sub={`${count(approved)} approved referral${approved === 1 ? "" : "s"}, and quests`} />
      </div>
      {dialog === "bank" && <BankModal onClose={() => setDialog(null)} />}
      {dialog === "withdraw" && bank && <WithdrawModal bank={bank} available={wallet.available} least={least} source="whatsappers" onClose={() => setDialog(null)} />}
    </>
  );
}
function History() {
  const referrals = useStore(myReferrals);
  const payouts = useStore((s) => myPayouts(s, "whatsappers"));
  return (
    <>
      <SectionHead title="Your referrals" sub="We don’t show who they are, to protect their privacy. The latest 100." />
      <DataTable head={["Referral", "Joined", "Counted for", "Reward", "Status"]} empty="Nobody has joined through your link yet." rows={referrals.slice(0, 100).map((r, i) => ({
        key: r.id, cells: [`Friend ${referrals.length - i}`, date(r.joinedAt), via(r), r.reward ? money(r.reward) : "–", <><StatusChip status={r.status === "Pending" ? "Being checked" : r.status} />{r.note && <span className="meta"> {r.note}</span>}</>],
      }))} />
      {payouts.length > 0 && <><SectionHead title="Your withdrawals" sub="Our team reviews each request." /><DataTable head={["Reference", "Requested", "Amount", "Account", "Status"]} empty="" rows={payouts.map((w) => ({ key: w.id, cells: [w.id, date(w.createdAt), money(w.amount), `${w.bankName} ••••${w.accountNumber.slice(-4)}`, <StatusChip status={w.status} />] }))} /></>}
    </>
  );
}
const via = (r: Referral) => (r.via === "order" ? "First paid order" : r.via === "repost" ? "First approved repost" : "Not yet");
