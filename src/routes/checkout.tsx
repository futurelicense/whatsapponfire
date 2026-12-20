import { createFileRoute, Link, useLoaderData } from "@tanstack/react-router";
import type { FormEvent } from "react";
import { BriefFile } from "@/components/BriefFile";
import { RequireAccount } from "@/components/RequireAccount";
import { PageHead, pageTitle } from "@/components/ui";
import { useUi } from "@/components/ui-provider";
import { cartTotal, myCart, type Account } from "@/lib/domain";
import { checkout, removeFromCart } from "@/lib/api";
import { removeBriefFile } from "@/lib/files";
import { money } from "@/lib/format";
import { payForOrder } from "@/lib/payments";
import { useStore } from "@/lib/store";

export const Route = createFileRoute("/checkout")({ head: () => pageTitle("Checkout"), component: Checkout });

function Checkout() {
  return (
    <>
      <PageHead tag="Checkout" title="Review your campaign.">You’ll pay securely on Paystack by card, bank transfer or USSD. We never see your card details.</PageHead>
      <RequireAccount reason="Your cart is saved to your account.">{(account) => <Cart key={account.id} account={account} />}</RequireAccount>
    </>
  );
}

function Cart({ account }: { account: Account }) {
  const { run, busy } = useUi();
  const mode = useLoaderData({ from: "__root__" });
  const navigate = Route.useNavigate();
  const lines = useStore(myCart);
  const total = useStore(cartTotal);
  const unavailable = lines.some((l) => !l.quote);

  async function pay(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    let orderId = "";
    const business = String(form.get("business")), email = String(form.get("email"));
    await run(async () => {
      orderId = await checkout(business, email, total);
      await payForOrder(orderId);
    });
    // Reached only if Paystack didn't open. The order is saved, so they can pay from the dashboard.
    if (orderId) void navigate({ to: "/dashboard", search: { order: orderId } });
  }

  if (!lines.length)
    return (
      <div className="card empty">
        <h3>Your cart is empty</h3>
        <p>Explore the marketplace and select a campaign.</p>
        <div className="actions centered"><Link className="button primary" to="/whatsapp-ads">Browse WhatsApp Ads</Link></div>
      </div>
    );
  return (
    <div className="split checkout-layout">
      <form className="card fields" onSubmit={pay}>
        <h3>Campaign billing details</h3>
        <label className="field">Business name<input required name="business" maxLength={80} defaultValue={lines[0]!.brief.brand} /></label>
        <label className="field">Billing email<input type="email" name="email" required defaultValue={account.email} /></label>
        {unavailable && <p className="warn">Remove the unavailable item to continue.</p>}
        <button className="button primary checkout-pay" type="submit" disabled={unavailable || busy || mode === "off"}>{mode === "off" ? "Payments aren’t switched on yet" : busy ? "Please wait…" : `Pay ${money(total)}`}</button>
        <Link to="/whatsapp-ads" className="button outline">Continue browsing</Link>
      </form>
      <div className="card order-summary">
        <h3>Order summary</h3>
        {lines.map((l) => (
          <div className="cartitem" key={l.id}>
            <div className="summaryrow">
              <div>
                <h3>{l.quote?.title ?? "No longer available"}</h3>
                <p className="meta">{l.quote?.detail ?? "This partner has left the marketplace."}</p>
              </div>
              {l.quote && <strong>{money(l.quote.price)}</strong>}
            </div>
            {l.brief.file && <div><BriefFile brief={l.brief} /></div>}
            <button className="textbtn" aria-label={`Remove ${l.quote?.title ?? "unavailable item"}`} disabled={busy} onClick={() => void run(async () => { await removeFromCart(l.id); if (l.brief.file) await removeBriefFile(l.brief.file); }, "Removed from your cart")}>Remove</button>
          </div>
        ))}
        <div className="summaryrow"><span>Total (NGN)</span><strong className="price">{money(total)}</strong></div>
        <p className="tiny">No additional fees.</p>
      </div>
    </div>
  );
}
