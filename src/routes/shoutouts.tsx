import { createFileRoute } from "@tanstack/react-router";
import { InfluencerCard } from "@/components/cards";
import { Loaded } from "@/components/RequireAccount";
import { PageHead, pageTitle, Segmented, SelectField } from "@/components/ui";
import { FORMATS, type FormatId } from "@/lib/catalog";
import { listInfluencers } from "@/lib/domain";
import { useStore } from "@/lib/store";
import { money, oneOf } from "@/lib/format";

interface Search { format?: FormatId; city?: string; niche?: string }
export const Route = createFileRoute("/shoutouts")({
  validateSearch: (q: Record<string, unknown>): Search => ({
    format: oneOf(q.format, FORMATS.map((f) => f.id)),
    city: typeof q.city === "string" ? q.city : undefined,
    niche: typeof q.niche === "string" ? q.niche : undefined,
  }),
  head: () => pageTitle("ShoutOut Marketplace"),
  component: ShoutOuts,
});

function ShoutOuts() {
  const { format = "photo", city = "All", niche = "All" } = Route.useSearch();
  const navigate = Route.useNavigate();
  const settings = useStore((s) => s.settings);
  const all = useStore(listInfluencers);
  const list = all.filter((p) => (city === "All" || p.city === city) && (niche === "All" || p.niche === niche));
  const set = (patch: Search) => void navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true, resetScroll: false });
  const choices = (values: string[]) => ["All", ...new Set(values)];
  return (
    <>
      <PageHead tag="ShoutOut Marketplace" title="Reach more people.">Choose a WhatsApp Influencer based on their contact base, audience niche, location and average WhatsApp Status viewership.</PageHead>
      <div className="card">
        <h3>Select a ShoutOut format</h3>
        <Segmented label="ShoutOut format" options={FORMATS} value={format} onChange={(id) => set({ format: id })} />
        <p className="meta">One 24-hour Status placement. Photos add {money(settings.photoExtra)}; videos add {money(settings.videoExtra)} to the link-only price.</p>
      </div>
      <div className="toolbar">
        <SelectField label="Location" options={choices([...all.map((p) => p.city), ...(city === "All" ? [] : [city])])} value={city} onChange={(v) => set({ city: v === "All" ? undefined : v })} />
        <SelectField label="Audience niche" options={choices([...all.map((p) => p.niche), ...(niche === "All" ? [] : [niche])])} value={niche} onChange={(v) => set({ niche: v === "All" ? undefined : v })} />
        <span className="meta" role="status">{list.length} matching influencer{list.length === 1 ? "" : "s"}</span>
      </div>
      <Loaded>{list.length ? (
        <div className="grid">{list.map((p) => <InfluencerCard key={p.id} p={p} format={format} />)}</div>
      ) : (
        <div className="card empty">
          <h3>No matching WhatsApp Influencers</h3>
          <p>Try a different city or niche.</p>
          <div className="actions centered"><button className="button outline" onClick={() => set({ city: undefined, niche: undefined })}>Reset filters</button></div>
        </div>
      )}</Loaded>
    </>
  );
}
