import { createFileRoute, Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Activity, Moderation, Packages, SettingsForm } from "@/components/admin/content";
import { Payments, Payouts } from "@/components/admin/money";
import { Items } from "@/components/admin/orders";
import { Partners } from "@/components/admin/partners";
import { Panel } from "@/components/admin/shared";
import { Users } from "@/components/admin/users";
import { RequireAccount } from "@/components/RequireAccount";
import { DataTable, PageHead, pageTitle, Stat, StatusChip } from "@/components/ui";
import { adminTotals, allOrders, isAdmin, orderStatus, orderTotal, type AppState } from "@/lib/domain";
import { money, oneOf } from "@/lib/format";
import { useStore } from "@/lib/store";

const TABS = [
  { id: "overview", label: "Overview" },
  { id: "shoutout", label: "ShoutOut orders" }, { id: "ugc", label: "UGC orders" }, { id: "leads", label: "Contact orders" }, { id: "fire", label: "Fire Campaigns" },
  { id: "payments", label: "Payments & refunds" }, { id: "payouts", label: "Payouts" },
  { id: "influencer", label: "Influencers" }, { id: "creator", label: "Creators" }, { id: "packages", label: "Packages" },
  { id: "users", label: "Users" }, { id: "moderation", label: "Chat moderation" }, { id: "settings", label: "Prices & settings" }, { id: "activity", label: "Activity log" },
] as const;
type TabId = (typeof TABS)[number]["id"];
const SCREENS: Record<TabId, () => ReactNode> = {
  overview: () => <Overview />, shoutout: () => <Items kind="shoutout" />, ugc: () => <Items kind="ugc" />, leads: () => <Items kind="leads" />, fire: () => <Items kind="fire" />,
  payments: () => <Payments />, payouts: () => <Payouts />, influencer: () => <Partners role="influencer" />, creator: () => <Partners role="creator" />, packages: () => <Packages />,
  users: () => <Users />, moderation: () => <Moderation />, settings: () => <SettingsForm />, activity: () => <Activity />,
};

export const Route = createFileRoute("/admin")({
  validateSearch: (q: Record<string, unknown>): { tab?: TabId } => ({ tab: oneOf(q.tab, TABS.map((t) => t.id)) }),
  head: () => ({ meta: [...pageTitle("Admin console").meta, { name: "robots", content: "noindex" }] }),
  component: Admin,
});

function Admin() {
  const { tab = "overview" } = Route.useSearch();
  const navigate = Route.useNavigate();
  const allowed = useStore(isAdmin);
  return (
    <>
      <PageHead tag="Admin console" title="Marketplace operations.">Fulfil campaigns, manage partners and prices, and handle payments.</PageHead>
      <RequireAccount reason="The Admin Console is for marketplace staff.">{() => !allowed ? <div className="card empty"><h3>Admins only</h3><p>Your account doesn’t have access to this page.</p></div> : (
        <div className="adminlayout">
          <aside className="adminside" aria-label="Admin sections">
            {TABS.map((t) => <button key={t.id} className={t.id === tab ? "active" : ""} aria-pressed={t.id === tab} onClick={() => void navigate({ search: { tab: t.id }, resetScroll: false })}>{t.label}</button>)}
          </aside>
          <div className="adminmain">
            <h2>{TABS.find((t) => t.id === tab)!.label}</h2>
            <div key={tab}>{SCREENS[tab]()}</div>
          </div>
        </div>
      )}</RequireAccount>
    </>
  );
}

/** What needs a decision right now, each linking to where it's handled. */
const todo = (s: AppState): { tab: TabId; label: string; count: number }[] => [
  { tab: "influencer" as const, label: "Influencer applications", count: s.partners.filter((p) => p.role === "influencer" && p.status === "Pending review").length },
  { tab: "creator" as const, label: "Creator applications", count: s.partners.filter((p) => p.role === "creator" && p.status === "Pending review").length },
  ...(["shoutout", "ugc"] as const).map((kind) => ({ tab: kind, label: kind === "ugc" ? "UGC deliveries to check" : "ShoutOut deliveries to check", count: s.items.filter((i) => i.kind === kind && i.status === "In review").length })),
  ...(["leads", "fire"] as const).map((kind) => ({ tab: kind, label: kind === "fire" ? "Fire Campaigns to start" : "Contact orders to start", count: s.items.filter((i) => i.kind === kind && i.status === "Confirmed").length })),
  { tab: "payouts" as const, label: "Payouts to review or pay", count: s.payouts.filter((w) => w.status === "Requested" || w.status === "Approved").length },
  { tab: "payments" as const, label: "Payments to resolve", count: s.payments.filter((p) => (p.status === "Duplicate" || p.status === "Review") && !s.refunds.some((r) => r.payment === p.reference)).length },
  { tab: "payments" as const, label: "Refunds that are stuck", count: s.refunds.filter((r) => r.status === "Failed" || r.status === "Needs attention").length },
  { tab: "moderation" as const, label: "Reported messages", count: new Set(s.reports.map((r) => r.messageId)).size },
].filter((x) => x.count > 0);

function Overview() {
  const s = useStore((x) => x);
  const t = adminTotals(s), tasks = todo(s);
  return (
    <>
      <div className="grid stats">
        <Stat label="Gross sales" value={money(t.sales)} sub="Paid, less cancelled" />
        <Stat label="Platform commission" value={money(t.commission)} sub="From partner bookings" />
        <Stat label="Paid orders" value={s.orders.filter((o) => o.paidAt).length} sub={`${s.orders.filter((o) => !o.paidAt).length} unpaid`} />
        <Stat label="Registered users" value={s.accounts.length} sub="All accounts" />
      </div>
      <Panel title="Needs your attention" sub={tasks.length ? "Open each one to deal with it." : "Nothing is waiting for you."}>
        {tasks.map((x) => <div className="summaryrow" key={x.label}><Link className="green" to="/admin" search={{ tab: x.tab }}>{x.label}</Link><strong>{x.count}</strong></div>)}
      </Panel>
      <Panel title="Recent orders" sub="The five most recent.">
        <DataTable head={["Reference", "Campaign", "Total", "Status"]} empty="No orders yet." rows={allOrders(s).slice(0, 5).map((o) => ({ key: o.id, cells: [o.id, o.items.map((i) => i.title).join(", "), money(orderTotal(o)), <StatusChip status={orderStatus(o)} />] }))} />
      </Panel>
    </>
  );
}
