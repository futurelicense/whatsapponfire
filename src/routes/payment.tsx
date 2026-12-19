import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { PageHead, pageTitle } from "@/components/ui";
import { useUi } from "@/components/ui-provider";
import { confirmPayment } from "@/lib/payments";
import { useStore } from "@/lib/store";

/** Paystack sends buyers back here. Arriving proves nothing: we ask Paystack before saying it's paid. */
export const Route = createFileRoute("/payment")({
  validateSearch: (q: Record<string, unknown>): { reference?: string } => ({ reference: typeof q.reference === "string" ? q.reference : undefined }),
  head: () => ({ meta: [...pageTitle("Payment").meta, { name: "robots", content: "noindex" }] }),
  component: Payment,
});

const RESULTS: Record<string, { title: string; text: string }> = {
  Paid: { title: "Payment received.", text: "Your campaign is confirmed. We’ve told everyone involved." },
  Duplicate: { title: "This order was already paid.", text: "You were charged twice. We’ve flagged the second payment for a refund." },
  Review: { title: "We’re checking your payment.", text: "The amount didn’t match your order, so our team will review it." },
  Pending: { title: "Payment not confirmed yet.", text: "Bank transfers can take a few minutes. Check again shortly. Your order updates by itself once the money arrives." },
  Failed: { title: "Payment didn’t go through.", text: "Your order is saved. You can try again from your dashboard." },
  Unknown: { title: "We can’t find that payment.", text: "Check your orders on the dashboard." },
};

function Payment() {
  const { reference } = Route.useSearch();
  const { run, busy } = useUi();
  const [result, setResult] = useState<string | null>(reference ? null : "Unknown");
  const [failed, setFailed] = useState(false);
  // The webhook may settle it while this page is open.
  const live = useStore((s) => s.payments.find((p) => p.reference === reference)?.status);
  const order = useStore((s) => s.payments.find((p) => p.reference === reference)?.orderId);
  const check = () => { setFailed(false); void run(async () => setResult(await confirmPayment(reference!))).then((ok) => setFailed(!ok)); };
  useEffect(() => { if (reference) check(); }, [reference]);
  const status = live && live !== "Pending" && live !== "Failed" ? live : result;
  const copy = status ? RESULTS[status] ?? RESULTS.Pending! : null;
  return (
    <>
      <PageHead tag="Payment" title={copy?.title ?? (failed ? "We couldn’t check just now." : "Checking your payment…")}>{copy?.text ?? (failed ? "If you paid, your order will still update. Try again in a moment." : "This takes a few seconds. Please keep this page open.")}</PageHead>
      <div className="actions" role="status">
        {(failed || status === "Pending") && <button className="button primary" disabled={busy} onClick={check}>Check again</button>}
        {(status || failed) && <Link className={`button ${failed || status === "Pending" ? "outline" : "primary"}`} to="/dashboard" search={{ order }}>Go to my orders</Link>}
      </div>
    </>
  );
}
