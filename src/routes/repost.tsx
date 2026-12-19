import { createFileRoute, useLoaderData } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { CampaignFields, readCampaign } from "@/components/CampaignFields";
import { Loaded } from "@/components/RequireAccount";
import { PageHead, pageTitle } from "@/components/ui";
import { useUi } from "@/components/ui-provider";
import { createCampaign } from "@/lib/api";
import { campaignCost, currentAccount } from "@/lib/domain";
import { count, money } from "@/lib/format";
import { payForOrder } from "@/lib/payments";
import { useStore } from "@/lib/store";

export const Route = createFileRoute("/repost")({ head: () => pageTitle("Repost campaigns"), component: Repost });

function Repost() {
  return (
    <>
      <PageHead tag="Repost campaigns" title="Let real people spread it.">Approved reposters share your offer, each with their own link. See who clicked, who signed up and who went on to buy.</PageHead>
      <Loaded><Form /></Loaded>
    </>
  );
}

function Form() {
  const { run, busy, signIn } = useUi();
  const mode = useLoaderData({ from: "__root__" });
  const navigate = Route.useNavigate();
  const account = useStore(currentAccount);
  const s = useStore((x) => x.settings);
  const [plan, setPlan] = useState({ fee: s.repostMinFee, slots: 5, bonus: s.repostMinBonus, maxSignups: 50 });
  const total = campaignCost(plan);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!account) return signIn();
    const form = e.currentTarget, campaign = readCampaign(form), data = new FormData(form);
    let orderId = "";
    await run(async () => {
      orderId = await createCampaign({ ...campaign, brand: String(data.get("brand")).trim(), email: String(data.get("email")) }, campaignCost(campaign));
      await payForOrder(orderId);
    });
    if (orderId) void navigate({ to: "/dashboard", search: { order: orderId } });
  }
  return (
    <div className="split">
      <form className="card fields" onSubmit={submit} onChange={(e) => setPlan(readCampaign(e.currentTarget))}>
        <h3>Create a campaign</h3>
        <label className="field">Brand / business name<input name="brand" required maxLength={80} /></label>
        <CampaignFields minFee={s.repostMinFee} minBonus={s.repostMinBonus} />
        <label className="field">Billing email<input key={account?.id} name="email" type="email" required defaultValue={account?.email} /></label>
        <button className="button primary" type="submit" disabled={busy || mode === "off"}>{mode === "off" ? "Payments aren’t switched on yet" : busy ? "Please wait…" : `Pay ${money(total)}`}</button>
      </form>
      <div>
        <div className="card">
          <h3>Your budget</h3>
          <div className="summaryrow"><span>{count(plan.slots)} repost{plan.slots === 1 ? "" : "s"} at {money(plan.fee)}</span><strong>{money(plan.fee * plan.slots)}</strong></div>
          <div className="summaryrow"><span>Up to {count(plan.maxSignups)} sign-ups at {money(plan.bonus)}</span><strong>{money(plan.bonus * plan.maxSignups)}</strong></div>
          <div className="summaryrow"><span>Total (NGN)</span><strong className="price">{money(total)}</strong></div>
          <p className="tiny">Whatever isn’t spent is refunded when the campaign ends. Sign-ups past your limit still reach you, at no extra cost.</p>
        </div>
        <div className="card gap">
          <h3>How it works</h3>
          <ul className="list">
            <li>Our team reviews your campaign and opens it to reposters.</li>
            <li>Each reposter gets their own link, posts it, and uploads a screenshot as proof.</li>
            <li>Prospects sign up on a page we host, and their details reach you straight away.</li>
            <li>You mark who went on to buy or book. We check proofs and sign-ups before anyone is paid.</li>
          </ul>
        </div>
      </div>
    </div>
  );
}
