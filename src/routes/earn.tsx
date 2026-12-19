import { createFileRoute, Link } from "@tanstack/react-router";
import { Clapperboard, Megaphone, Repeat2 } from "lucide-react";
import { PageHead, pageTitle, StatusChip } from "@/components/ui";
import { applications } from "@/lib/domain";
import { useStore } from "@/lib/store";

export const Route = createFileRoute("/earn")({ head: () => pageTitle("Earn with us"), component: Earn });

function Earn() {
  const settings = useStore((s) => s.settings);
  const mine = useStore((s) => applications(s).filter((a) => a.ownerId === s.userId));
  return (
    <>
      <PageHead tag="Partner marketplace" title="Your influence pays.">Monetize your audience or creative skills. Join one or both partner tracks.</PageHead>
      {mine.length > 0 && (
        <div className="card" style={{ marginBottom: 20 }}>
          <h3>Your applications</h3>
          {mine.map((a) => <div className="summaryrow" key={a.id}><span>{a.role === "influencer" ? "WhatsApp Influencer" : "UGC creator"} · {a.name}</span><StatusChip status={a.status} /></div>)}
        </div>
      )}
      <div className="grid partnertracks">
        <div className="card">
          <div className="tileicon"><Megaphone size={23} /></div>
          <h3>Become a WhatsApp Influencer</h3>
          <p>Share approved brand promotions with your existing audience, submit delivery evidence, and earn per completed placement.</p>
          <ul className="list"><li>Set your audience niche, location and rate</li><li>Get listed once your profile is approved</li><li>Keep {100 - settings.influencerCommission}% of every WhatsApp Ad</li></ul>
          <Link className="button primary wide" to="/apply" search={{ role: "influencer" }}>Apply as WhatsApp Influencer</Link>
        </div>
        <div className="card">
          <div className="tileicon"><Clapperboard size={23} /></div>
          <h3>Become a UGC creator</h3>
          <p>Create videos for businesses, set your rates and showcase your portfolio.</p>
          <ul className="list"><li>Choose your category and rates</li><li>Get listed once your portfolio is approved</li><li>Keep {100 - settings.ugcCommission}% of every video</li></ul>
          <Link className="button primary wide" to="/apply" search={{ role: "creator" }}>Apply as creator</Link>
        </div>
      </div>
      <div className="callout">
        <div><h3><Repeat2 size={20} className="green" /> Become a reposter</h3><p>Approved creators and influencers can also repost brand campaigns with their own tracked link: a fixed fee per approved post, plus a bonus for each genuine sign-up.</p></div>
        <Link className="button primary" to="/reposter">Open reposter hub</Link>
      </div>
      <div className="callout">
        <div><h3>Already a partner?</h3><p>See your jobs, submit delivery and request a payout.</p></div>
        <Link className="button primary" to="/earnings">View jobs &amp; earnings</Link>
      </div>
    </>
  );
}
