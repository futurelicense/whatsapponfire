import { createFileRoute, Link } from "@tanstack/react-router";
import { ContactList } from "@/components/ContactList";
import { BriefFile } from "@/components/BriefFile";
import { CampaignTable } from "@/components/reposts";
import { RequireAccount } from "@/components/RequireAccount";
import { DataTable, Modal, PageHead, pageTitle, SafeLink, SectionHead, Stat, StatusChip } from "@/components/ui";
import { useUi } from "@/components/ui-provider";
import { cancelOrder } from "@/lib/api";
import { isLive, myCampaigns, myOrders, orderStatus, orderTotal, type Account, type ItemKind, type Order } from "@/lib/domain";
import { count, date, money } from "@/lib/format";
import { payForOrder } from "@/lib/payments";
import { useStore } from "@/lib/store";

export const Route = createFileRoute("/dashboard")({
  validateSearch: (q: Record<string, unknown>): { order?: string } => ({ order: typeof q.order === "string" ? q.order : undefined }),
  head: () => pageTitle("Advertiser dashboard"),
  component: Dashboard,
});

const KINDS: { id: ItemKind; label: string }[] = [
  { id: "shoutout", label: "WhatsApp Ads" }, { id: "ugc", label: "UGC" }, { id: "leads", label: "Audience" }, { id: "fire", label: "Fire" }, { id: "repost", label: "Reposts" },
];

function Dashboard() {
  return (
    <>
      <PageHead tag="Advertiser dashboard" title="Your campaign hub.">Follow every campaign you book, from brief to delivery.</PageHead>
      <RequireAccount reason="Your orders are private to your account.">{(account) => <Hub account={account} />}</RequireAccount>
    </>
  );
}

function Hub({ account }: { account: Account }) {
  const { order: openId } = Route.useSearch();
  const navigate = Route.useNavigate();
  const orders = useStore(myOrders);
  const campaigns = useStore(myCampaigns);
  const items = orders.flatMap((o) => o.items).filter(isLive);
  const done = items.filter((i) => i.status === "Completed");
  const spend = KINDS.map((k) => ({ ...k, total: items.filter((i) => i.kind === k.id).reduce((a, i) => a + i.price, 0) }));
  const peak = Math.max(1, ...spend.map((k) => k.total));
  const open = orders.find((o) => o.id === openId);
  const show = (order?: string) => void navigate({ search: { order }, resetScroll: false });
  return (
    <>
      <div className="hub-layout"><div className="hub-summary"><p className="meta">Welcome back, {account.name}.</p>
      <div className="grid four stats gap">
        <Stat label="Active campaigns" value={items.length - done.length} sub="Paid and in delivery" />
        <Stat label="Completed" value={done.length} sub="Delivered and approved" />
        <Stat label="Estimated views" value={count(items.reduce((a, i) => a + i.reach, 0))} sub="From booked WhatsApp Ads" />
        <Stat label="Total spend" value={money(items.reduce((a, i) => a + i.price, 0))} sub="Paid, less cancelled" />
      </div>
      </div><div className="split gap hub-insights">
        <div className="card">
          <h3>Spend by service</h3>
          <div className="bars" aria-hidden="true">{spend.map((k) => <div key={k.id} className="bar" style={{ height: `${(k.total / peak) * 100}%`, minHeight: k.total ? 5 : 0 }} />)}</div>
          <div className="barlabels">{spend.map((k) => <span key={k.id}>{k.label}<br /><strong>{money(k.total)}</strong></span>)}</div>
        </div>
        <div className="card">
          <h3>Launch another campaign</h3>
          <p>Build your brand with a format that fits your goal.</p>
          <div className="fields gap">
            <Link className="button primary" to="/whatsapp-ads">Book a WhatsApp Ad</Link>
            <Link className="button outline" to="/creators">Create a UGC ad</Link>
            <Link className="button outline" to="/audience">Build an audience</Link>
            <Link className="button outline" to="/repost">Launch a repost campaign</Link>
          </div>
        </div>
      </div>
      {campaigns.length > 0 && (
        <>
          <div className="hub-reposts"><SectionHead title="Repost campaigns" sub="Follow each prospect from click to sign-up to action." />
          <CampaignTable campaigns={campaigns} /></div>
        </>
      )}
      <div className="hub-orders"><SectionHead title="Campaign orders" sub="Status updates appear here as partners and admins act on them." />
      <DataTable
        head={["Campaign", "Reference", "Placed", "Amount", "Status", "Details"]}
        empty="No orders yet. Book your first campaign above."
        rows={orders.map((o) => ({
          key: o.id,
          cells: [o.items.map((i) => i.title).join(", "), o.id, date(o.createdAt), money(orderTotal(o)), <StatusChip status={orderStatus(o)} />, <button className="textbtn" onClick={() => show(o.id)} aria-label={`View order ${o.id}`}>View order</button>],
        }))}
      />
      </div></div>{open && <OrderModal order={open} onClose={() => show()} />}
    </>
  );
}

function OrderModal({ order, onClose }: { order: Order; onClose: () => void }) {
  const { run, busy } = useUi();
  const refunds = useStore((s) => s.refunds);
  const campaign = useStore((s) => s.campaigns.find((c) => c.orderId === order.id));
  const unpaid = !order.paidAt && order.items.some((i) => i.status === "Awaiting payment");
  return (
    <Modal presentation="page" label={`Order ${order.id}`} onClose={onClose}>
      <div className="eyebrow">Order</div>
      <h2 className="rowvalue" style={{ textAlign: "left", maxWidth: "none", fontSize: 26 }}>{order.id}</h2>
      <p>{order.business} · {date(order.createdAt)} · {order.paidAt ? `Paid ${date(order.paidAt)}` : "Not paid"}</p>
      {order.items.map((i) => (
        <div className="cartitem" key={i.id}>
          <div className="summaryrow"><strong>{i.title}</strong><StatusChip status={i.status} /></div>
          <p className="meta">{i.detail}</p>
          <p className="meta">Brief: {i.brief.objective}</p>
          <BriefFile brief={i.brief} />
          {i.contactPackage && isLive(i) && <ContactList item={i} />}
          {i.proofUrl && <p className="meta">Delivery: <SafeLink url={i.proofUrl} />{i.proofNote && ` · ${i.proofNote}`}</p>}
          <strong>{money(i.price)}</strong>
          {refunds.filter((r) => r.itemId === i.id).map((r) => <p className="meta" key={r.id}>{r.status === "Refunded" ? `Refunded ${money(r.amount)}. It can take up to 10 business days to arrive.` : `Refund of ${money(r.amount)} in progress.`}</p>)}
        </div>
      ))}
      <div className="summaryrow"><span>Total</span><strong>{money(orderTotal(order))}</strong></div>
      {unpaid && <button className="button primary wide" disabled={busy} onClick={() => void run(() => payForOrder(order.id))}>{busy ? "Please wait…" : `Pay ${money(orderTotal(order))}`}</button>}
      {unpaid && <button className="button outline wide" disabled={busy} onClick={() => { if (window.confirm("Cancel this unpaid order?")) void run(() => cancelOrder(order.id), "Order cancelled"); }}>Cancel order</button>}
      {campaign && order.paidAt && <Link className="button primary wide" to="/campaign/$id" params={{ id: campaign.id }}>Open campaign results</Link>}
      <button className="button outline wide" onClick={onClose}>Done</button>
    </Modal>
  );
}
