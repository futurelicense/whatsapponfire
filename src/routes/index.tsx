import { createFileRoute, Link } from "@tanstack/react-router";
import { Clapperboard, Flame, Megaphone, Repeat2, Trophy, Users } from "lucide-react";
import { InfluencerCard } from "@/components/cards";
import { Loaded } from "@/components/RequireAccount";
import { SectionHead } from "@/components/ui";
import { Countdown, PotMeter } from "@/components/whatsappers";
import { BRAND } from "@/lib/catalog";
import { activePackages, listCreators, listInfluencers } from "@/lib/domain";
import { money } from "@/lib/format";
import { useStore } from "@/lib/store";

export const Route = createFileRoute("/")({ component: Home });

function Home() {
  const influencers = useStore(listInfluencers);
  const creators = useStore(listCreators);
  const packages = useStore(activePackages);
  const contacts = useStore((s) => s.contactPackages.filter((p) => p.available >= p.minOrder));
  // "From" prices come from the live marketplace, so they can't disagree with it.
  const services = [
    { to: "/shoutouts", icon: Megaphone, title: "ShoutOut Marketplace", text: "Get your offers seen by established status audiences.", from: Math.min(...influencers.map((p) => p.base)) },
    { to: "/creators", icon: Clapperboard, title: "UGC Video Ads", text: "Hire creators for authentic product demonstrations.", from: Math.min(...creators.flatMap((c) => Object.values(c.rates))) },
    { to: "/audience", icon: Users, title: "Audience Builder", text: "Acquire relevant prospects through permission-based campaigns.", from: Math.min(...contacts.map((p) => Math.min(p.rateFile, p.rateLink) * p.minOrder)) },
    { to: "/fire", icon: Flame, title: "Fire Campaigns", text: "Create content, distribute it and reach interested prospects in one package.", from: Math.min(...packages.map((p) => p.price)) },
  ] as const;
  const board = useStore((s) => s.board), round = board.round?.open ? board.round : null;
  const repostFee = useStore((s) => s.settings.repostMinFee);
  return (
    <>
      <div className="hero">
        <div className="herocopy">
          <div className="eyebrow">WhatsAppers · Share. Refer. Earn.</div>
          <h1>Share the fire. <span className="green">Cash out.</span></h1>
          <p>{round ? `Invite people to ${BRAND.full} and earn ${money(round.reward)} for each genuine referral, until the pot runs out.` : `Invite people to ${BRAND.full} with your own link and earn from each declared pot.`}</p>
          <div className="actions">
            <Link className="button primary" to="/whatsappers">Become a WhatsApper</Link>
            <Link className="button outline" to="/shoutouts">Start advertising</Link>
            <Link className="button outline" to="/chat">Join chat rooms</Link>
          </div>
        </div>
        <div className="heroart">
          <img src="/hero.webp" alt="Entrepreneur connecting with customers on her smartphone" width={1300} height={867} fetchPriority="high" />
          {round ? (
            <Link to="/whatsappers" className="heropot">
              <span className="meta">Pot still to be won · {round.name}</span>
              <div className="potvalue">{money(round.left)}</div>
              <PotMeter round={round} />
              {round.endsAt && <Countdown to={round.endsAt} />}
              {board.leaders.length > 0 && <div className="herotop">{board.leaders.slice(0, 3).map((l, i) => <span key={l.id}><strong>{i + 1}</strong> {l.nick} · {money(l.earned)}</span>)}</div>}
            </Link>
          ) : (
            <div className="heroinsight">
              <div className="up"><Trophy size={28} /></div>
              <div><strong>The next pot is coming.</strong><p>Get your link now and be first on the board.</p></div>
            </div>
          )}
        </div>
      </div>
      {board.recent.length > 0 && <div className="cashouts gap" aria-label="Latest cash-outs">{board.recent.map((x) => <span className="chip" key={x.id}>{x.nick} cashed out {money(x.amount)}</span>)}</div>}

      <SectionHead title="Choose your growth strategy" sub="One marketplace for your next campaign. Pick what your business needs." />
      <div className="grid four">
        {services.map(({ to, icon: Icon, title, text, from }) => (
          <Link key={to} className="card service" to={to}>
            <div className="tileicon"><Icon size={23} /></div>
            <h3>{title}</h3>
            <p>{text}</p>
            <div className="servicecta">{Number.isFinite(from) ? `From ${money(from)}` : "\u00a0"}</div>
          </Link>
        ))}
      </div>

      <SectionHead title="Discover WhatsApp Influencers" sub="Explore influencer profiles and estimated average status views." action={<Link className="button outline" to="/shoutouts">View marketplace</Link>} />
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
