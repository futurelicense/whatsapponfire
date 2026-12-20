import { useState, type FormEvent } from "react";
import { BriefFile } from "@/components/BriefFile";
import { DataTable, Modal, Phone, Row, SafeLink } from "@/components/ui";
import { useUi } from "@/components/ui-provider";
import { admin } from "@/lib/api";
import { ITEM_STATUSES, type ItemKind, type ItemStatus, type OrderItem } from "@/lib/domain";
import { date, money } from "@/lib/format";
import { sendRefund } from "@/lib/payments";
import { useStore } from "@/lib/store";
import { Field, Panel, StatusSelect, values } from "./shared";

/** Only the statuses an item can really move to. Paid items are cancelled through a refund. */
const choices = (status: ItemStatus): readonly ItemStatus[] =>
  status === "Awaiting payment" ? ["Awaiting payment", "Cancelled"] : status === "Cancelled" ? ["Cancelled"] : ITEM_STATUSES.filter((s) => s !== "Awaiting payment" && s !== "Cancelled");

export function Items({ kind }: { kind: ItemKind }) {
  const { run } = useUi();
  const rows = useStore((s) => s.items.filter((i) => i.kind === kind));
  const [openId, setOpenId] = useState<string | null>(null);
  const open = rows.find((i) => i.id === openId);
  return (
    <Panel title="Fulfilment" sub="Changes show at once for the advertiser and the partner.">
      <DataTable head={["Reference", "Business", "Campaign", "Amount", "Status", "Details"]} empty="No orders of this type yet." rows={rows.map((item) => ({
        key: item.id,
        cells: [item.orderId, item.business, item.title, money(item.price),
          <StatusSelect label={`Status of ${item.title} in ${item.orderId}`} options={choices(item.status)} value={item.status} onChange={(v) => void run(() => admin.setItemStatus(item.id, v), "Campaign status updated")} />,
          <button className="button outline" aria-label={`Manage ${item.title} in ${item.orderId}`} onClick={() => setOpenId(item.id)}>Manage</button>],
      }))} />
      {open && <ItemModal item={open} onClose={() => setOpenId(null)} />}
    </Panel>
  );
}

function ItemModal({ item, onClose }: { item: OrderItem; onClose: () => void }) {
  const { run, busy, toast } = useUi();
  const order = useStore((s) => s.orders.find((o) => o.id === item.orderId));
  const attempts = useStore((s) => s.payments.some((p) => p.orderId === item.orderId));
  const refund = useStore((s) => s.refunds.find((r) => r.itemId === item.id));
  const access = useStore((s) => s.contactAccess.find((a) => a.itemId === item.id));
  const [editing, setEditing] = useState(false);

  async function saveBrief(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const v = values(e.currentTarget);
    if (await run(() => admin.updateBrief(item.id, { brand: v.text("brand"), objective: v.text("objective"), link: v.text("link"), asset: v.text("asset"), phone: v.text("phone") }), "Brief saved")) setEditing(false);
  }
  async function cancelAndRefund() {
    const note = window.prompt(`Cancel this item and refund ${money(item.price)} to the buyer?\n\nReason (kept in your records):`);
    if (note === null) return;
    await run(async () => {
      const result = await sendRefund({ itemId: item.id, note });
      toast(result.reason ?? `Cancelled. Refund status: ${result.status}`);
    });
  }
  if (editing)
    return (
      <Modal label="Edit brief" onClose={() => setEditing(false)}>
        <h2>Edit brief</h2>
        <form className="fields gap" onSubmit={saveBrief}>
          <Field label="Brand" name="brand" required maxLength={80} defaultValue={item.brief.brand} />
          <Field label="Brand contact number" name="phone" type="tel" maxLength={20} required={item.kind === "shoutout"} defaultValue={item.brief.phone} />
          <label className="field">Campaign objective<textarea name="objective" required maxLength={1000} defaultValue={item.brief.objective} /></label>
          <Field label="Link" name="link" type="url" defaultValue={item.brief.link} />
          <Field label="Image or video URL" name="asset" type="url" defaultValue={item.brief.asset} />
          <button className="button primary" type="submit" disabled={busy}>Save brief</button>
        </form>
      </Modal>
    );
  return (
    <Modal label="Campaign details" onClose={onClose}>
      <h2>{item.title}</h2>
      <p>{item.detail}</p>
      <Row label="Order">{item.orderId}</Row>
      <Row label="Placed">{date(item.createdAt)}</Row>
      <Row label="Payment">{order?.paidAt ? `Paid ${date(order.paidAt)}` : "Not paid"}</Row>
      <Row label="Business">{item.business}</Row>
      <Row label="Billing email">{order?.email}</Row>
      <Row label="Brand">{item.brief.brand}</Row>
      <Row label="Brief">{item.brief.objective}</Row>
      <Row label="Link"><SafeLink url={item.brief.link} /></Row>
      {item.brief.phone && <Row label="Brand contact"><Phone number={item.brief.phone} /></Row>}
      {item.brief.file && <Row label="File"><BriefFile brief={item.brief} /></Row>}
      {item.brief.asset && <Row label="Asset"><SafeLink url={item.brief.asset} /></Row>}
      <Row label="Amount">{money(item.price)}</Row>
      {item.partnerId && <Row label={`Commission (${item.commission}%)`}>{money(item.fee)}</Row>}
      <Row label="Status">{item.status}</Row>
      <Row label="Delivery">{item.proofUrl ? <SafeLink url={item.proofUrl} /> : "Not submitted"}</Row>
      {access && <Row label="Contacts">{access.ready} of {item.quantity} ready · copied {access.copiesMade} time{access.copiesMade === 1 ? "" : "s"}</Row>}
      {item.proofNote && <Row label="Partner note">{item.proofNote}</Row>}
      {refund && <Row label="Refund">{refund.status}</Row>}
      <div className="divider" />
      <button className="button outline wide" onClick={() => setEditing(true)}>Edit brief</button>
      {order?.paidAt && item.status !== "Cancelled" && <button className="button danger wide" disabled={busy} onClick={() => void cancelAndRefund()}>Cancel and refund</button>}
      {!order?.paidAt && !attempts && <button className="button danger wide" disabled={busy} onClick={() => { if (window.confirm(`Delete unpaid order ${item.orderId} and everything in it?`)) void run(() => admin.deleteOrder(item.orderId), "Order deleted"); }}>Delete unpaid order</button>}
    </Modal>
  );
}
