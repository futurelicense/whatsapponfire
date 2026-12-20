import { useLoaderData } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { DataTable, Modal, Row, Stat, StatusChip } from "@/components/ui";
import { useUi } from "@/components/ui-provider";
import { admin } from "@/lib/api";
import { adminTotals, type Payout } from "@/lib/domain";
import { date, money } from "@/lib/format";
import { confirmPayment, fetchBanks, sendPayout, sendRefund } from "@/lib/payments";
import { useStore } from "@/lib/store";
import { Field, Panel, values } from "./shared";

export function Payments() {
  const { run, busy, toast } = useUi();
  const s = useStore((x) => x);
  const [recovering, setRecovering] = useState<string | null>(null);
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
                {r.status === "Failed" && <button className="button primary" disabled={busy} onClick={() => { if (window.confirm(`Retry the ${money(r.amount)} refund? This sends a new attempt only if Paystack confirms the previous one failed.`)) void run(async () => { const x = await sendRefund({ refundId: r.id, retry: true }); toast(x.reason ?? `Refund status: ${x.status}`); }); }}>Retry refund</button>}
                {r.status === "Needs attention" && <button className="button primary" disabled={busy} onClick={() => setRecovering(r.id)}>Provide bank details</button>}
                {r.status !== "Processing" && <button className="button outline" disabled={busy} onClick={() => byHand(r.id)}>Mark returned</button>}
              </div>
            )],
        }))} />
      </Panel>
      {recovering && <RefundBankModal id={recovering} onClose={() => setRecovering(null)} />}
    </>
  );
}

function RefundBankModal({ id, onClose }: { id: string; onClose: () => void }) {
  const { run, busy, toast } = useUi();
  const [banks, setBanks] = useState<{ code: string; name: string }[] | null>(null);
  useEffect(() => { void run(async () => setBanks(await fetchBanks())).then((ok) => { if (!ok) onClose(); }); }, []);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const v = values(e.currentTarget);
    if (!window.confirm("Send this refund to the customer’s bank account? Confirm these details with the customer first.")) return;
    if (await run(async () => {
      const result = await sendRefund({ refundId: id, retry: true, bankCode: v.text("bank"), accountNumber: v.text("number") });
      toast(result.reason ?? `Refund status: ${result.status}`);
    })) onClose();
  }
  return <Modal label="Customer’s refund account" onClose={onClose}>
    <h2>Customer’s refund account</h2>
    <p>Use bank details confirmed directly with the customer who paid.</p>
    <form className="fields gap" onSubmit={submit}>
      <label className="field">Customer’s bank<select name="bank" required defaultValue="" disabled={!banks}><option value="">{banks ? "Choose a bank" : "Loading banks…"}</option>{banks?.map((b) => <option key={b.code} value={b.code}>{b.name}</option>)}</select></label>
      <Field label="Customer’s account number" name="number" required inputMode="numeric" pattern="[0-9]{10}" minLength={10} maxLength={10} />
      <button className="button primary" disabled={busy || !banks} type="submit">Continue refund</button>
    </form>
  </Modal>;
}

export function Payouts() {
  const { run, busy, toast } = useUi();
  const payouts = useStore((s) => s.payouts);
  const accounts = useStore((s) => s.accounts);
  const [openId, setOpenId] = useState<string | null>(null);
  const open = payouts.find((w) => w.id === openId);
  const check = (w: Payout) => void run(async () => { const r = await sendPayout("check", w.id); toast(r.reason ?? `Payout status: ${r.status}`); });
  const reject = (w: Payout) => { if (window.confirm(`Reject this request? ${money(w.amount)} goes back to their balance.`)) void run(() => admin.setPayoutStatus(w.id, "Rejected"), "Request rejected"); };
  return (
    <Panel title="Withdrawal requests" sub="Each request is one payment. Pay it here through Paystack, or record a transfer you made yourself.">
      <DataTable head={["Reference", "Person", "For", "Amount", "Pay to", "Status", "Action"]} empty="No withdrawal requests yet." rows={payouts.map((w) => ({
        key: w.id,
        cells: [<>{w.id}<br /><span className="meta">{date(w.createdAt)}</span></>, accounts.find((a) => a.id === w.userId)?.name ?? "Deleted user", w.source === "whatsappers" ? "WhatsAppers" : "Partner work", money(w.amount), `${w.accountName}, ${w.bankName} ${w.accountNumber}`,
          <><StatusChip status={w.status} />{w.note && <div className="warn">{w.note}</div>}</>,
          w.status === "Paid" ? w.transferReference ?? "–"
            : w.status === "Rejected" ? <button className="button outline" disabled={busy} aria-label={`Reopen ${w.id}`} onClick={() => void run(() => admin.setPayoutStatus(w.id, "Requested"), "Request reopened")}>Reopen</button>
            : w.status === "Sending" ? <div className="rowactions">{w.needsOtp && <button className="button primary" aria-label={`Enter the code for ${w.id}`} onClick={() => setOpenId(w.id)}>Enter code</button>}<button className="button outline" disabled={busy} aria-label={`Check ${w.id} with Paystack`} onClick={() => check(w)}>Check with Paystack</button></div>
            : <div className="rowactions"><button className="button primary" aria-label={`Pay ${w.id}`} onClick={() => setOpenId(w.id)}>Pay</button><button className="button outline" disabled={busy} aria-label={`Reject ${w.id}`} onClick={() => reject(w)}>Reject</button></div>],
      }))} />
      {open && <PayModal w={open} onClose={() => setOpenId(null)} />}
    </Panel>
  );
}

function PayModal({ w, onClose }: { w: Payout; onClose: () => void }) {
  const { run, busy, toast } = useUi();
  const mode = useLoaderData({ from: "__root__" });
  const said = (r: { status: string; reason?: string }) => toast(r.reason ?? (r.status === "Paid" ? "Paid" : r.status === "Sending" ? "Paystack is sending it" : `Payout status: ${r.status}`));
  async function send() {
    await run(async () => said(await sendPayout("pay", w.id)));
  }
  async function confirm(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const otp = values(e.currentTarget).text("otp");
    if (await run(async () => said(await sendPayout("confirm", w.id, otp)))) onClose();
  }
  async function byHand(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const reference = values(e.currentTarget).text("reference");
    if (await run(() => admin.setPayoutStatus(w.id, "Paid", reference), "Payout marked as paid")) onClose();
  }
  const waiting = w.status === "Requested" || w.status === "Approved";
  return (
    <Modal label="Pay this request" onClose={onClose}>
      <h2>{waiting ? "Pay this request" : w.needsOtp ? "Enter Paystack’s code" : `Payout ${w.status.toLowerCase()}`}</h2>
      <Row label="Amount">{money(w.amount)}</Row>
      <Row label="Account name">{w.accountName}</Row>
      <Row label="Bank">{w.bankName}</Row>
      <Row label="Account number">{w.accountNumber}</Row>
      <Row label="Requested">{date(w.createdAt)}</Row>
      {w.note && <p className="warn">Last try: {w.note}</p>}
      {w.needsOtp && (
        <form className="fields gap" onSubmit={confirm}>
          <p>Paystack has sent a code to the phone on your Paystack account. The money moves once you enter it.</p>
          <Field label="Code" name="otp" required inputMode="numeric" maxLength={10} autoComplete="one-time-code" />
          <button className="button primary" type="submit" disabled={busy}>{busy ? "Please wait…" : "Confirm and send"}</button>
        </form>
      )}
      {w.status === "Sending" && !w.needsOtp && <p className="info">Paystack is sending this. The status updates here when the bank confirms.</p>}
      {w.status === "Paid" && <p className="info">Paid. Reference: {w.transferReference}</p>}
      {waiting && (
        <>
          {mode !== "off" && <button className="button primary wide" disabled={busy} onClick={() => void send()}>{busy ? "Please wait…" : `Send ${money(w.amount)} with Paystack`}</button>}
          {mode !== "off" && <p className="tiny">{mode === "test" ? "Test mode: no real money moves, but the request will be marked as paid." : "This sends real money from your Paystack balance and can’t be undone."}</p>}
          <details className="gap" open={mode === "off"}>
            <summary>I’ve already sent it myself</summary>
            <form className="fields gap" onSubmit={byHand}>
              <Field label="Bank transfer reference" name="reference" required maxLength={100} autoComplete="off" />
              <button className="button outline" type="submit" disabled={busy}>Mark as paid</button>
            </form>
          </details>
        </>
      )}
    </Modal>
  );
}
