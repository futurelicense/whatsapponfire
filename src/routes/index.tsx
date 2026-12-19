import { createFileRoute, Link } from "@tanstack/react-router";
import { Clapperboard, Flame, Megaphone, TrendingUp, Users } from "lucide-react";
import { InfluencerCard } from "@/components/cards";
import { Loaded } from "@/components/RequireAccount";
import { SectionHead } from "@/components/ui";
import { LEAD_VOLUMES } from "@/lib/catalog";
import { activePackages, leadRate, listCreators, listInfluencers } from "@/lib/domain";
import { money } from "@/lib/format";
import { useStore } from "@/lib/store";

export const Route = createFileRoute("/")({ component: Home });

function Home() {
  const influencers = useStore(listInfluencers);
  const creators = useStore(listCreators);
  const packages = useStore(activePackages);
  const contactRate = useStore((s) => Math.min(leadRate(s.settings, "file"), leadRate(s.settings, "link")));
  // "From" prices come from the live marketplace, so they can't disagree with it.
  const services = [
    { to: "/shoutouts", icon: Megaphone, title: "ShoutOut Marketplace", text: "Get your offers seen by established status audiences.", from: Math.min(...influencers.map((p) => p.base)) },
    { to: "/creators", icon: Clapperboard, title: "UGC Video Ads", text: "Hire creators for authentic product demonstrations.", from: Math.min(...creators.flatMap((c) => Object.values(c.rates))) },
    { to: "/audience", icon: Users, title: "Audience Builder", text: "Acquire relevant prospects through permission-based campaigns.", from: contactRate ? contactRate * LEAD_VOLUMES[0] : Infinity },
    { to: "/fire", icon: Flame, title: "Fire Campaigns", text: "Create content, distribute it and reach interested prospects in one package.", from: Math.min(...packages.map((p) => p.price)) },
  ] as const;
  return (
    <>
      <div className="hero">
        <div className="herocopy">
          <div className="eyebrow">Create. Distribute. Convert.</div>
          <h1>Put your business <span className="green">on fire.</span></h1>
          <p>Get seen by real audiences. Tell your story with creator-led video ads. Turn attention into conversations on WhatsApp.</p>
          <div className="actions">
            <Link className="button primary" to="/shoutouts">Start advertising</Link>
            <Link className="button outline" to="/earn">Earn with us</Link>
          </div>
        </div>
        <div className="heroart">
          <img src="/hero.webp" alt="Entrepreneur connecting with customers on her smartphone" width={1300} height={867} fetchPriority="high" />
          <div className="heroinsight">
            <div className="up"><TrendingUp size={28} /></div>
            <div><strong>From visibility to opportunity.</strong><p>Content + distribution + audience growth</p></div>
          </div>
        </div>
      </div>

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
