import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowUpRight, Clapperboard, Flame, Megaphone, Repeat2, ShieldCheck, Users } from "lucide-react";
import { PageHead, pageTitle } from "@/components/ui";
export const Route = createFileRoute("/explore")({ head: () => pageTitle("Explore"), component: Explore });
const services = [
  { to: "/whatsapp-ads", title: "WhatsApp Ads", text: "Put your offer on an influencer’s Status for 24 hours.", icon: Megaphone, hint: "Reach an audience" },
  { to: "/creators", title: "UGC creators", text: "Find the right creator for your next product video.", icon: Clapperboard, hint: "Create something real" },
  { to: "/audience", title: "WhatsApp contacts", text: "Find contact packages by location and interest.", icon: Users, hint: "Grow your connections" },
  { to: "/fire", title: "Fire campaigns", text: "Bring content and distribution together in one package.", icon: Flame, hint: "Go all in" },
  { to: "/repost", title: "Repost campaigns", text: "Let approved partners share your offer with a tracked link.", icon: Repeat2, hint: "Get people talking" },
] as const;
function Explore() {
  return <>
    <PageHead tag="The marketplace" title="Make your next move.">Find the right people and format to grow your business.</PageHead>
    <div className="explore-grid">{services.map(({ to, title, text, icon: Icon, hint }) => <Link key={to} to={to} className="card destination-card">
      <div className="destination-top"><span className="tileicon"><Icon size={23} /></span><ArrowUpRight size={20} aria-hidden="true" /></div>
      <span className="eyebrow">{hint}</span><h2>{title}</h2><p>{text}</p><span className="destination-cta">Explore <span aria-hidden="true">→</span></span>
    </Link>)}</div>
    <div className="info trust-note"><ShieldCheck size={20} aria-hidden="true" /><p>Review the brief and price before you pay. Follow delivery from your campaign dashboard.</p></div>
  </>;
}
