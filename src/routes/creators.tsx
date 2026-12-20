import { createFileRoute } from "@tanstack/react-router";
import { CreatorCard } from "@/components/cards";
import { Loaded } from "@/components/RequireAccount";
import { PageHead, pageTitle, SectionHead, Segmented } from "@/components/ui";
import { DURATIONS, type DurationId } from "@/lib/catalog";
import { listCreators } from "@/lib/domain";
import { oneOf } from "@/lib/format";
import { useStore } from "@/lib/store";

export const Route = createFileRoute("/creators")({
  validateSearch: (q: Record<string, unknown>): { duration?: DurationId } => ({ duration: oneOf(q.duration, DURATIONS.map((d) => d.id)) }),
  head: () => pageTitle("UGC Creators"),
  component: Creators,
});

function Creators() {
  const { duration = "60" } = Route.useSearch();
  const navigate = Route.useNavigate();
  const creators = useStore(listCreators);
  return (
    <div className="marketplace-page">
      <PageHead tag="UGC Marketplace" title="Make your brand relatable.">Select your preferred creator and video duration. Each creator sets their own rates.</PageHead>
      <div className="card format-card">
        <h3>Video duration</h3>
        <Segmented label="Video duration" options={DURATIONS} value={duration} onChange={(id) => void navigate({ search: { duration: id }, replace: true, resetScroll: false })} />
        <p className="meta">One edited video, one revision and 30-day organic usage rights. Pricing varies by creator.</p>
      </div>
      <SectionHead title="Meet the creators" sub="Select a creator to brief your video." />
      <Loaded><div className="grid">{creators.map((c) => <CreatorCard key={c.id} c={c} duration={duration} />)}</div></Loaded>
    </div>
  );
}
