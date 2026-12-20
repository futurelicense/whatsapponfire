import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowUpRight, ChartColumn, Clapperboard, Flame, Megaphone, Repeat2, Users } from "lucide-react";
import { InfluencerCard } from "@/components/cards";
import { Loaded } from "@/components/RequireAccount";
import { SectionHead } from "@/components/ui";
import { Countdown, PotMeter } from "@/components/whatsappers";
import { BRAND } from "@/lib/catalog";
import { currentAccount, myOrders, myJobs, activePackages, contactMin, listCreators, listInfluencers, myWhatsapper } from "@/lib/domain";
import { money } from "@/lib/format";
import { useStore } from "@/lib/store";

export const Route = createFileRoute("/")({ component: Home });

function Home() {
  const account = useStore(currentAccount), orders = useStore(myOrders), jobs = useStore(myJobs);
  const activeJobs = jobs.filter((j) => j.status === "Confirmed" || j.status === "In progress");
  const influencers = useStore(listInfluencers);
  const creators = useStore(listCreators);
  const packages = useStore(activePackages);
  const contacts = useStore((s) => s.contactPackages.filter((p) => p.available > 0));
  // "From" prices come from the live marketplace, so they can't disagree with it.
  const services = [
    { to: "/whatsapp-ads", icon: Megaphone, title: "WhatsApp Ads", text: "Get your offers seen by established status audiences.", from: Math.min(...influencers.map((p) => p.base)) },
    { to: "/creators", icon: Clapperboard, title: "UGC Video Ads", text: "Hire creators for authentic product demonstrations.", from: Math.min(...creators.flatMap((c) => Object.values(c.rates))) },
    { to: "/audience", icon: Users, title: "Audience Builder", text: "Acquire relevant prospects through permission-based campaigns.", from: Math.min(...contacts.map((p) => Math.min(p.rateFile, p.rateLink) * contactMin(p))) },
    { to: "/fire", icon: Flame, title: "Fire Campaigns", text: "Create content, distribute it and reach interested prospects in one package.", from: Math.min(...packages.map((p) => p.price)) },
  ] as const;
  const board = useStore((s) => s.board), round = board.round?.open ? board.round : null;
  const member = useStore(myWhatsapper);
  const repostFee = useStore((s) => s.settings.repostMinFee);
  return (
    <>
      <section className="mobile-home">
        <div className="eyebrow">{account ? `Welcome back, ${account.name.split(" ")[0]}` : "Create. Distribute. Convert."}</div>
        <h1>Your next move<br /><span className="green">starts here.</span></h1>
        <p>Grow your business. Turn your influence into income.</p>
        <div className="home-actions">
          <Link to="/explore" className="quick-action"><span><Megaphone size={23} /><ArrowUpRight size={18} /></span><strong>Advertise</strong><small>Find your audience</small></Link>
          <Link to="/earn" className="quick-action earn"><span><Flame size={23} /><ArrowUpRight size={18} /></span><strong>Earn</strong><small>Put your influence to work</small></Link>
        </div>
        {account && orders.length > 0 && <Link to="/dashboard" className="home-activity"><div><strong>Your campaigns</strong><p>{orders.length} order{orders.length === 1 ? "" : "s"} · Follow delivery & payments</p></div><ChartColumn size={21} className="green" /></Link>}
        {account && activeJobs.length > 0 && <Link to="/earnings" className="home-activity"><div><strong>{activeJobs.length} job{activeJobs.length === 1 ? "" : "s"} ready for you</strong><p>Open your workspace to keep things moving.</p></div><ArrowUpRight size={21} className="green" /></Link>}
        <Link to="/whatsappers" className="mobile-pot"><Flame size={23} /><div><strong>{round ? `${money(round.left)} in the referral pot` : "Share your link. Grow your rewards."}</strong><p>{round ? `${money(round.reward)} per approved referral` : "Meet the WhatsAppers community"}</p></div><span className="green">Join in →</span></Link>
      </section>
      <div className="hero desktop-only">
        <div className="herocopy">
          <div className="eyebrow">Create. Distribute. Convert.</div>
          <h1>Grow your reach.<br /><span className="green">Fuel your next move.</span></h1>
          <p>Connect with WhatsApp audiences, create content for your brand, or put your influence to work with {BRAND.full}.</p>
          <div className="actions">
            <Link className="button primary" to="/whatsapp-ads">Start advertising</Link>
            <Link className="button outline" to="/earn">Explore ways to earn</Link>
          </div>
        </div>
        <div className="heroart">
          <img src="/hero.webp" alt="Entrepreneur connecting with customers on her smartphone" width={1300} height={867} fetchPriority="high" />
          <div className="heropot">
            {round ? (
              <>
                <span className="meta">Pot still to be won · {round.name}</span>
                <div className="potvalue">{money(round.left)}</div>
                <PotMeter round={round} />
                {round.endsAt && <Countdown to={round.endsAt} />}
                {board.leaders.length > 0 && <div className="herotop">{board.leaders.slice(0, 3).map((l, i) => <span key={l.id}><strong>{i + 1}</strong> {l.nick} · {money(l.earned)}</span>)}</div>}
              </>
            ) : <><div className="nextpot">The next pot is coming.</div><span className="meta">Get your link now and be first on the board.</span></>}
            <Link className="button primary wide" to="/whatsappers">{member ? "Share my link" : "Become a WhatsApper"}</Link>
          </div>
        </div>
      </div>
      {board.recent.length > 0 && <div className="cashouts gap" aria-label="Latest cash-outs">{board.recent.map((x) => <span className="chip" key={x.id}>{x.nick} cashed out {money(x.amount)}</span>)}</div>}

      <SectionHead title="Choose your growth strategy" sub="One marketplace for your next campaign. Pick what your business needs." />
      <div className="grid four home-services">
        {services.map(({ to, icon: Icon, title, text, from }) => (
          <Link key={to} className="card service" to={to}>
            <div className="tileicon"><Icon size={23} /></div>
            <h3>{title}</h3>
            <p>{text}</p>
            <div className="servicecta">{Number.isFinite(from) ? `From ${money(from)}` : "\u00a0"}</div>
          </Link>
        ))}
      </div>

      <SectionHead title="Discover WhatsApp Influencers" sub="Explore influencer profiles and estimated average status views." action={<Link className="button outline" to="/whatsapp-ads">View marketplace</Link>} />
      <Loaded><div className="grid">{influencers.slice(0, 3).map((p) => <InfluencerCard key={p.id} p={p} />)}</div></Loaded>

      <div className="callout">
        <div><h3><Repeat2 size={20} className="green" /> Launch a repost campaign.</h3><p>Approved reposters share your offer. Follow every prospect from click to sign-up to sale{repostFee ? `, from ${money(repostFee)} per repost` : ""}.</p></div>
        <Link className="button primary" to="/repost">Start a campaign</Link>
      </div>
      <div className="callout">
        <div><h3>Turn your influence into income.</h3><p>Join as a WhatsApp Influencer or UGC creator and choose the work that fits your audience.</p></div>
        <Link className="button primary" to="/earn">Become a partner</Link>
      </div>
      <div className="callout">
        <div><h3>Connect in the Fire Lounge.</h3><p>Meet other businesses, WhatsApp Influencers and creators in community chat rooms.</p></div>
        <Link className="button outline" to="/chat">Join public chat</Link>
      </div>
    </>
  );
}
