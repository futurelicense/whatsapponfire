import { createFileRoute } from "@tanstack/react-router";
import { InfluencerCard } from "@/components/cards";
import { MarketplaceFilters } from "@/components/MarketplaceFilters";
import { Loaded } from "@/components/RequireAccount";
import { PageHead, pageTitle, Segmented, SelectField } from "@/components/ui";
import { FORMATS, type FormatId } from "@/lib/catalog";
import { listInfluencers } from "@/lib/domain";
import { useStore } from "@/lib/store";
import { oneOf } from "@/lib/format";

interface Search { format?: FormatId; city?: string; niche?: string }
export const Route = createFileRoute("/whatsapp-ads")({
  validateSearch: (q: Record<string, unknown>): Search => ({
    format: oneOf(q.format, FORMATS.map((f) => f.id)),
    city: typeof q.city === "string" ? q.city : undefined,
    niche: typeof q.niche === "string" ? q.niche : undefined,
  }),
  head: () => pageTitle("WhatsApp Ads"),
  component: WhatsAppAds,
});

function WhatsAppAds() {
  const { format = "photo", city = "All", niche = "All" } = Route.useSearch();
  const navigate = Route.useNavigate();
  const all = useStore(listInfluencers);
  const list = all.filter((p) => (city === "All" || p.city === city) && (niche === "All" || p.niche === niche));
  const set = (patch: Search) => void navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true, resetScroll: false });
  const choices = (values: string[]) => ["All", ...new Set(values)];
  return (
    <div className="marketplace-page">
      <PageHead tag="WhatsApp Ads" title="Reach more people.">Find your audience by location, niche and average Status views.</PageHead>
      <div className="card format-card">
        <h3>Select an ad format</h3>
        <Segmented label="Ad format" options={FORMATS} value={format} onChange={(id) => set({ format: id })} />
        <p className="meta">One 24-hour Status placement. Prices below are each influencer’s rate for the format you choose.</p>
      </div>
      <MarketplaceFilters count={list.length} active={[city, niche].filter((x) => x !== "All")} reset={() => set({ city: undefined, niche: undefined })}>
        <SelectField label="Location" options={choices([...all.map((p) => p.city), ...(city === "All" ? [] : [city])])} value={city} onChange={(v) => set({ city: v === "All" ? undefined : v })} />
        <SelectField label="Audience niche" options={choices([...all.map((p) => p.niche), ...(niche === "All" ? [] : [niche])])} value={niche} onChange={(v) => set({ niche: v === "All" ? undefined : v })} />
      </MarketplaceFilters>
      <Loaded>{list.length ? (
        <div className="grid">{list.map((p) => <InfluencerCard key={p.id} p={p} format={format} />)}</div>
      ) : (
        <div className="card empty">
          <h3>No matching WhatsApp Influencers</h3>
          <p>Try a different location or niche.</p>
          <div className="actions centered"><button className="button outline" onClick={() => set({ city: undefined, niche: undefined })}>Reset filters</button></div>
        </div>
      )}</Loaded>
    </div>
  );
}
