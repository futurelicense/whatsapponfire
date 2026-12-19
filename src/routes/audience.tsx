import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { PageHead, pageTitle, Row, Segmented, SelectField } from "@/components/ui";
import { useUi } from "@/components/ui-provider";
import { LEAD_CITIES, LEAD_INTERESTS, LEAD_TYPES, LEAD_VOLUMES, type LeadTypeId } from "@/lib/catalog";
import { leadRate, quote, type Selection } from "@/lib/domain";
import { money } from "@/lib/format";
import { useStore } from "@/lib/store";

export const Route = createFileRoute("/audience")({ head: () => pageTitle("Audience Builder"), component: Audience });

function Audience() {
  const { book } = useUi();
  const [leadType, setLeadType] = useState<LeadTypeId>("file");
  const [city, setCity] = useState<string>(LEAD_CITIES[0]);
  const [interest, setInterest] = useState<string>(LEAD_INTERESTS[0]);
  const [volume, setVolume] = useState<number>(LEAD_VOLUMES[0]);
  const type = LEAD_TYPES.find((t) => t.id === leadType)!;
  const selection: Selection = { kind: "leads", leadType, city, interest, count: volume };
  const rate = useStore((s) => leadRate(s.settings, leadType));
  const price = useStore((s) => quote(s, selection)!.price);

  function sampleFile() {
    const rows = [1, 2].map((n) => `DEMO-00${n},DEMO-NUMBER-00${n},NOT-A-REAL-LINK,illustrative consent,product enquiry,${city}`);
    const csv = ["lead_id,phone_placeholder,click_to_chat_placeholder,consent_status,purpose,location", ...rows].join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: "whatsapponfire-sample-leads.csv" });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <>
      <PageHead tag="Audience Builder" title="Grow with permission.">Reach prospects who choose to hear from your business. No scraped lists, unsolicited messages or live contact data.</PageHead>
      <div className="split">
        <div className="card">
          <h3>Configure your lead campaign</h3>
          <p>Specify the type of permission-based leads you need.</p>
          <Segmented label="Lead type" options={LEAD_TYPES} value={leadType} onChange={setLeadType} />
          <div className="fields">
            <SelectField label="Target location" options={LEAD_CITIES} value={city} onChange={setCity} />
            <SelectField label="Audience interest" options={LEAD_INTERESTS} value={interest} onChange={setInterest} />
            <SelectField label="Requested lead volume" options={LEAD_VOLUMES} value={volume} onChange={(v) => setVolume(Number(v))} />
          </div>
          <div className="info gap">Leads must consent to your named business, the intended contact purpose and any data transfer. The sample file never contains real phone numbers or links.</div>
        </div>
        <div className="card">
          <h3>Campaign summary</h3>
          <Row label="Deliverable">{type.label}</Row>
          <Row label="Location">{city}</Row>
          <Row label="Interest">{interest}</Row>
          <Row label="Lead target">{volume}</Row>
          <Row label="Cost per lead">{money(rate)}</Row>
          <div className="divider" />
          <span className="meta">Estimated total</span>
          <div className="price">{money(price)}</div>
          <button className="button primary wide" onClick={() => book(selection)}>Buy contacts</button>
          <button className="button outline wide" onClick={sampleFile}>Download sample file</button>
          <p className="tiny">The sample has placeholder records only.</p>
        </div>
      </div>
    </>
  );
}
