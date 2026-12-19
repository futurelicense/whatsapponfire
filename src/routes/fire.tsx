import { createFileRoute, Link } from "@tanstack/react-router";
import { Flame } from "lucide-react";
import { Loaded } from "@/components/RequireAccount";
import { Chip, PageHead, pageTitle } from "@/components/ui";
import { useUi } from "@/components/ui-provider";
import { activePackages } from "@/lib/domain";
import { money } from "@/lib/format";
import { useStore } from "@/lib/store";

export const Route = createFileRoute("/fire")({ head: () => pageTitle("Fire Campaigns"), component: Fire });

function Fire() {
  const { book } = useUi();
  const packages = useStore(activePackages);
  return (
    <>
      <PageHead tag="Fire Campaigns" title="One campaign. More momentum.">Combine creator content, WhatsApp influencer distribution and opt-in audience growth in an integrated marketing campaign.</PageHead>
      <Loaded><div className="grid">
        {packages.map((p) => {
          const best = p.recommended;
          return (
            <article key={p.id} className={`card pack ${best ? "selectedcard" : ""}`}>
              <div className="tileicon"><Flame size={23} /></div>
              {best && <div><Chip>Recommended</Chip></div>}
              <h3>{p.name}</h3>
              <p>{p.description}</p>
              <div className="price">{money(p.price)}</div>
              <ul className="list">{p.items.map((x) => <li key={x}>{x}</li>)}</ul>
              <button className={`button ${best ? "primary" : "outline"}`} onClick={() => book({ kind: "fire", packageId: p.id })}>Choose {p.name} campaign</button>
            </article>
          );
        })}
        {!packages.length && <div className="card empty"><p>No packages are on offer right now.</p></div>}
      </div></Loaded>
      <div className="callout">
        <div><h3>From concept to customer conversation.</h3><p>Brief → Create → Distribute → Report. Follow each step in your advertiser dashboard.</p></div>
        <Link className="button outline" to="/dashboard">Open dashboard</Link>
      </div>
    </>
  );
}
