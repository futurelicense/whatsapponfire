import { useState, type FormEvent } from "react";
import { DataTable, Modal, Row, Stat, StatusChip } from "@/components/ui";
import { useUi } from "@/components/ui-provider";
import { admin } from "@/lib/api";
import { adminTotals, PAYOUT_STATUSES, type Payout, type PayoutStatus } from "@/lib/domain";
import { date, money } from "@/lib/format";
import { confirmPayment, sendRefund } from "@/lib/payments";
import { useStore } from "@/lib/store";
import { Field, Panel, StatusSelect, values } from "./shared";

export function Payments() {
  const { run, busy, toast } = useUi();
  const s = useStore((x) => x);
  const refundWhole = (reference: string, amount: number) => {
    if (window.confirm(`Refund the full ${money(amount)} for ${reference}?`))
      void run(async () => { const r = await sendRefund({ payment: reference }); toast(r.reason ?? `Refund status: ${r.status}`); });
  };
  const byHand = (id: string) => {
    const note = window.prompt("Only do this after returning the money yourself.\n\nHow was it returned? (for example, bank transfer reference)");
    if (note) void run(() => admin.markRefunded(id, note), "Marked as refunded");
  };
  return (
    <>
      <div className="grid stats">
        <Stat label="Gross sales" value={money(adminTotals(s).sales)} sub="Paid, less cancelled" />
        <Stat label="Refunded" value={money(s.refunds.filter((r) => r.status === "Refunded").reduce((a, r) => a + r.amount, 0))} sub={`${s.refunds.filter((r) => r.status !== "Refunded").length} still open`} />
      </div>
      <Panel title="Payments" sub="Every attempt, confirmed with Paystack. “Duplicate” and “Review” need a decision from you.">
        <DataTable head={["Reference", "Order", "Amount", "Method", "Status", "Action"]} empty="No payments yet." rows={s.payments.map((p) => ({
          key: p.reference,
          cells: [p.mode === "test" ? `${p.reference} (test)` : p.reference, p.orderId, money(p.received ?? p.amount), p.channel?.replaceAll("_", " ") ?? "–", <StatusChip status={p.status} />,
            p.status === "Pending" || p.status === "Failed"
              ? <button className="button outline" disabled={busy} aria-label={`Check ${p.reference} with Paystack`} onClick={() => void run(async () => toast(`Paystack says: ${await confirmPayment(p.reference)}`))}>Check</button>
              : (p.status === "Duplicate" || p.status === "Review") && !s.refunds.some((r) => r.payment === p.reference)
                ? <button className="button outline" disabled={busy} aria-label={`Refund ${p.reference}`} onClick={() => refundWhole(p.reference, p.received ?? p.amount)}>Refund</button> : "–"],
        }))} />
      </Panel>
      <Panel title="Refunds" sub="To refund a campaign, open it under its orders tab and choose “Cancel and refund”.">
        <DataTable head={["Reference", "For", "Amount", "Reason", "Status", "Action"]} empty="No refunds yet." rows={s.refunds.map((r) => ({
          key: r.id,
          cells: [r.id, s.items.find((i) => i.id === r.itemId)?.title ?? r.payment, money(r.amount), r.note || "–", <StatusChip status={r.status} />,
            r.status === "Refunded" ? "–" : (
              <div className="rowactions">
                <button className="button outline" disabled={busy} onClick={() => void run(async () => { const x = await sendRefund({ refundId: r.id }); toast(x.reason ?? `Refund status: ${x.status}`); })}>Check with Paystack</button>
                {r.status !== "Processing" && <button className="button outline" disabled={busy} onClick={() => byHand(r.id)}>Mark returned</button>}
              </div>
            )],
        }))} />
      </Panel>
    </>
  );
}

const next = (status: PayoutStatus): readonly PayoutStatus[] => (status === "Paid" ? ["Paid"] : status === "Approved" ? ["Requested", "Approved", "Rejected"] : PAYOUT_STATUSES.filter((s) => s !== "Paid"));
export function Payouts() {
  const { run, busy } = useUi();
  const payouts = useStore((s) => s.payouts);
  const accounts = useStore((s) => s.accounts);
  const [paying, setPaying] = useState<Payout | null>(null);
  async function paid(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const reference = values(e.currentTarget).text("reference");
    if (await run(() => admin.setPayoutStatus(paying!.id, "Paid", reference), "Payout marked as paid")) setPaying(null);
  }
  return (
    <Panel title="Payout review" sub="Approve a request, send the money from your bank, then record the transfer.">
      <DataTable head={["Reference", "Person", "For", "Amount", "Pay to", "Status", "Action"]} empty="No payout requests yet." rows={payouts.map((w) => ({
        key: w.id,
        cells: [w.id, accounts.find((a) => a.id === w.userId)?.name ?? "Deleted user", w.source === "whatsappers" ? "WhatsAppers" : "Partner work", money(w.amount), `${w.accountName}, ${w.bankName} ${w.accountNumber}`,
          <StatusSelect label={`Status of payout ${w.id}`} options={next(w.status)} value={w.status} onChange={(v) => void run(() => admin.setPayoutStatus(w.id, v), "Payout status updated")} />,
          w.status === "Approved" ? <button className="button primary" aria-label={`Record payment for ${w.id}`} onClick={() => setPaying(w)}>Record payment</button> : w.transferReference ?? "–"],
      }))} />
      {paying && (
        <Modal label="Record payment" onClose={() => setPaying(null)}>
          <h2>Record payment</h2>
          <p>Send the money first. This can’t be undone.</p>
          <Row label="Amount">{money(paying.amount)}</Row>
          <Row label="Account name">{paying.accountName}</Row>
          <Row label="Bank">{paying.bankName}</Row>
          <Row label="Account number">{paying.accountNumber}</Row>
          <Row label="Requested">{date(paying.createdAt)}</Row>
          <form className="fields gap" onSubmit={paid}>
            <Field label="Bank transfer reference" name="reference" required maxLength={100} autoComplete="off" />
            <button className="button primary" type="submit" disabled={busy}>Mark as paid</button>
          </form>
        </Modal>
      )}
    </Panel>
  );
}
