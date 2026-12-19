import { Link } from "@tanstack/react-router";
import { Play } from "lucide-react";
import { DURATIONS, FORMATS, type DurationId, type FormatId } from "@/lib/catalog";
import { currentAccount, formatExtra, type Partner } from "@/lib/domain";
import { count, initials, money } from "@/lib/format";
import { photoUrl } from "@/lib/images";
import { useStore } from "@/lib/store";
import { Avatar, Chip, tone } from "./ui";
import { useUi } from "./ui-provider";

const rating = (p: Partner) => (p.demo ? "Sample profile" : p.rating ? `★ ${p.rating}` : "New partner");

function BookButton({ ownerId, label, onBook }: { ownerId: string | null; label: string; onBook: () => void }) {
  const mine = useStore((s) => ownerId !== null && currentAccount(s)?.id === ownerId);
  return <button className={`button wide ${mine ? "outline" : "primary"}`} disabled={mine} onClick={onBook}>{mine ? "This is your profile" : label}</button>;
}

export function InfluencerCard({ p, format }: { p: Partner; format?: FormatId }) {
  const { book } = useUi();
  const extra = useStore((s) => formatExtra(s.settings, format ?? "link"));
  const f = FORMATS.find((x) => x.id === format) ?? FORMATS[0];
  return (
    <article className="card partnercard">
      <div className="profilehead">
        <Avatar id={p.id} name={p.name} photo={p.photo} />
        <div><h3>{p.name}</h3><span className="meta">{p.city} · {rating(p)}</span></div>
      </div>
      <div><Chip neutral>{p.niche}</Chip></div>
      <div className="statgrid">
        <div><span className="meta">Avg. status views</span><strong>{count(p.views)}</strong></div>
        <div><span className="meta">Contact base</span><strong>{count(p.contacts)}</strong></div>
      </div>
      <div className="cardfoot">
        <span className="meta">{f.label}</span>
        <div className="price">{money(p.base + extra)}</div>
        {format
          ? <BookButton ownerId={p.ownerId} label="Book WhatsApp Ad" onBook={() => book({ kind: "shoutout", partnerId: p.id, format })} />
          : <Link className="button outline wide" to="/whatsapp-ads">Explore options</Link>}
      </div>
    </article>
  );
}

export function CreatorCard({ c, duration }: { c: Partner; duration: DurationId }) {
  const { book } = useUi();
  return (
    <article className="card partnercard">
      {c.photo ? <img className="creatorcover" src={photoUrl(c.photo)} alt="" loading="lazy" /> : <div className={`creatorcover ${tone(c.id)}`} aria-hidden="true">{initials(c.name)} <Play size={26} /></div>}
      <div className="profilehead">
        <Avatar id={c.id} name={c.name} photo={c.photo} />
        <div><h3>{c.name}</h3><span className="meta">{c.city} · {rating(c)}</span></div>
      </div>
      <div className="tagrow"><Chip>{c.tier}</Chip><Chip neutral>{c.niche}</Chip></div>
      {c.portfolio && <a className="green meta" href={c.portfolio} target="_blank" rel="noopener noreferrer nofollow">View portfolio</a>}
      <div className="cardfoot">
        <div className="divider" />
        <span className="meta">{DURATIONS.find((d) => d.id === duration)!.label} video</span>
        <div className="price">{money(c.rates[duration])}</div>
        <BookButton ownerId={c.ownerId} label="Choose creator" onBook={() => book({ kind: "ugc", partnerId: c.id, duration })} />
      </div>
    </article>
  );
}
