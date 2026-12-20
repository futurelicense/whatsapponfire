import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { Loaded } from "@/components/RequireAccount";
import { PageHead, pageTitle, Row, Segmented, SelectField } from "@/components/ui";
import { useUi } from "@/components/ui-provider";
import { LEAD_TYPES, type LeadTypeId } from "@/lib/catalog";
import { contactMin, contactRate } from "@/lib/domain";
import { count, money } from "@/lib/format";
import { useStore } from "@/lib/store";

export const Route = createFileRoute("/audience")({ head: () => pageTitle("Audience Builder"), component: Audience });

function Audience() {
  return (
    <>
      <PageHead tag="Audience Builder" title="Grow with permission.">Pick a location and interest, choose how many contacts you want, and pay only for those.</PageHead>
      <Loaded><Builder /></Loaded>
    </>
  );
}

function Builder() {
  const { book } = useUi();
  const packages = useStore((s) => s.contactPackages.filter((p) => p.active));
  const [leadType, setLeadType] = useState<LeadTypeId>("file");
  const [cityChoice, setCity] = useState("");
  const [interestChoice, setInterest] = useState("");
  const [typed, setTyped] = useState("");
  if (!packages.length) return <div className="card empty"><h3>No contact packages right now</h3><p>New ones appear here as soon as they’re added.</p></div>;

  const cities = [...new Set(packages.map((p) => p.city))];
  const city = cities.includes(cityChoice) ? cityChoice : cities[0]!;
  const here = packages.filter((p) => p.city === city);
  const p = here.find((x) => x.interest === interestChoice) ?? here[0]!;
  const soldOut = p.available < 1, least = contactMin(p);
  const wanted = typed === "" ? least : Number(typed);
  const problem = soldOut ? "Sold out for now. Try another location or interest."
    : !Number.isInteger(wanted) || wanted < least ? `The smallest order is ${count(least)}.`
    : wanted > p.available ? `Only ${count(p.available)} are available.` : null;
  const rate = contactRate(p, leadType);
  return (
    <div className="split">
      <div className="card">
        <h3>Choose your contacts</h3>
        <Segmented label="Lead type" options={LEAD_TYPES} value={leadType} onChange={setLeadType} />
        <div className="fields">
          <SelectField label="Target location" options={cities} value={city} onChange={setCity} />
          <SelectField label="Audience interest" options={here.map((x) => x.interest)} value={p.interest} onChange={setInterest} />
          <div className="summaryrow"><span>Available</span><strong className="price">{count(p.available)}</strong></div>
          <label className="field">How many do you want?
            <input type="number" inputMode="numeric" min={least} max={p.available} step={1} value={typed === "" ? least : typed} disabled={soldOut} onChange={(e) => setTyped(e.target.value)} aria-describedby="volume-help" />
          </label>
          <p id="volume-help" className={problem ? "warn" : "meta"} role={problem ? "status" : undefined}>{problem ?? (least === p.available ? `Only ${count(least)} left, so that’s the whole order.` : `From ${count(least)} to ${count(p.available)}.`)}</p>
        </div>
        {!problem && wanted > p.loaded && <div className="info gap">{p.loaded ? `${count(p.loaded)} of these are ready now. Our team adds the rest after you pay.` : "Our team prepares this list after you pay."} You can copy your list as soon as it’s complete.</div>}
        <div className="info gap">Once your list is ready, you can copy your contacts once. To copy them again, you’ll need our team’s permission.</div>
      </div>
      <div className="card">
        <h3>Order summary</h3>
        <Row label="You get">{LEAD_TYPES.find((t) => t.id === leadType)!.label}</Row>
        <Row label="Location">{p.city}</Row>
        <Row label="Interest">{p.interest}</Row>
        <Row label="Contacts">{problem ? "–" : count(wanted)}</Row>
        <Row label="Price per contact">{money(rate)}</Row>
        <div className="divider" />
        <span className="meta">Total</span>
        <div className="price">{problem ? "–" : money(rate * wanted)}</div>
        <button className="button primary wide" disabled={problem !== null} onClick={() => book({ kind: "leads", leadType, packageId: p.id, count: wanted })}>Buy contacts</button>
        <p className="tiny">We hold your contacts for an hour while you pay.</p>
      </div>
    </div>
  );
}
