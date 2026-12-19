import { createFileRoute } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { RequireAccount } from "@/components/RequireAccount";
import { PageHead, pageTitle, Segmented, SelectField } from "@/components/ui";
import { useUi } from "@/components/ui-provider";
import { CITIES, INFLUENCER_NICHES } from "@/lib/catalog";
import { applyAsPartner } from "@/lib/api";
import type { Role } from "@/lib/domain";
import { oneOf } from "@/lib/format";

const ROLES = [{ id: "influencer", label: "WhatsApp Influencer" }, { id: "creator", label: "UGC creator" }] as const;
export const Route = createFileRoute("/apply")({
  validateSearch: (q: Record<string, unknown>): { role?: Role } => ({ role: oneOf(q.role, ["influencer", "creator"]) }),
  head: () => pageTitle("Partner application"),
  component: Apply,
});

const blank = { name: "", city: "Lagos", influencerNiche: INFLUENCER_NICHES[0] as string, creatorNiche: "", contacts: "", views: "", base: "", r45: "", r60: "", r120: "", portfolio: "" };

function Apply() {
  const { role = "influencer" } = Route.useSearch();
  return (
    <>
      <PageHead tag="Partner onboarding" title={role === "influencer" ? "Join as a WhatsApp Influencer." : "Join as a UGC creator."}>Tell businesses who you reach and what you charge. Our team reviews every application.</PageHead>
      <RequireAccount reason="Your application, jobs and earnings are linked to your account.">{(account) => <ApplicationForm key={account.id} role={role} />}</RequireAccount>
    </>
  );
}

function ApplicationForm({ role }: { role: Role }) {
  const { run, busy } = useUi();
  const navigate = Route.useNavigate();
  // One set of answers for both tracks, so switching never loses what was typed.
  const [f, setF] = useState(blank);
  const text = (key: keyof typeof blank) => ({ value: f[key], onChange: (e: { target: { value: string } }) => setF({ ...f, [key]: e.target.value }) });
  const amount = (label: string, key: keyof typeof blank, placeholder: string, min = 100) => (
    <label className="field">{label}<input type="number" min={min} step={1} required placeholder={placeholder} {...text(key)} /></label>
  );
  const influencer = role === "influencer";

  async function submit(e: FormEvent) {
    e.preventDefault();
    const ok = await run(() => applyAsPartner({
      role, name: f.name, city: f.city, niche: influencer ? f.influencerNiche : f.creatorNiche,
      contacts: influencer ? Number(f.contacts) : 0, views: influencer ? Number(f.views) : 0, base: influencer ? Number(f.base) : 0,
      rates: influencer ? { "45": 0, "60": 0, "120": 0 } : { "45": Number(f.r45), "60": Number(f.r60), "120": Number(f.r120) },
      portfolio: influencer ? "" : f.portfolio.trim(),
    }), "Application submitted for review");
    if (ok) void navigate({ to: "/earn" });
  }

  return (
    <div className="split">
      <form className="card fields" onSubmit={submit}>
        <h3>Profile details</h3>
        <Segmented label="Partner track" options={ROLES} value={role} onChange={(id) => void navigate({ search: { role: id }, replace: true, resetScroll: false })} />
        <label className="field">Display name<input required maxLength={40} placeholder="e.g. Demo Studio" {...text("name")} /></label>
        <SelectField label="Location" options={CITIES} value={f.city} onChange={(city) => setF({ ...f, city })} />
        {influencer ? (
          <>
            <SelectField label="Audience niche" options={INFLUENCER_NICHES} value={f.influencerNiche} onChange={(influencerNiche) => setF({ ...f, influencerNiche })} />
            {amount("Contact base size", "contacts", "2000", 1)}
            {amount("Average status views", "views", "800", 1)}
            {amount("Link-only rate (₦)", "base", "1500")}
          </>
        ) : (
          <>
            <label className="field">Specialty<input required maxLength={40} placeholder="e.g. Tech, fashion, food" {...text("creatorNiche")} /></label>
            <label className="field">Portfolio URL (optional)<input type="url" placeholder="https://example.com" {...text("portfolio")} /></label>
            {amount("30–45 sec video rate (₦)", "r45", "10000")}
            {amount("1 minute video rate (₦)", "r60", "15000")}
            {amount("2 minute video rate (₦)", "r120", "25000")}
          </>
        )}
        <label className="check"><input type="checkbox" required /> I am 18+ and agree to submit truthful, permission-based campaign information.</label>
        <button className="button primary" type="submit" disabled={busy}>Submit application</button>
      </form>
      <div className="card">
        <h3>What happens next?</h3>
        <ul className="list">
          <li>Our team reviews your profile.</li>
          <li>Once approved, it appears in the {influencer ? "WhatsApp Ads" : "UGC"} marketplace at the rates you set.</li>
          <li>Bookings arrive under Jobs &amp; Earnings, where you deliver them and request payouts.</li>
        </ul>
      </div>
    </div>
  );
}
