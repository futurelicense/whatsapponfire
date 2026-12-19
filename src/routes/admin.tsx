import { createFileRoute, Link } from "@tanstack/react-router";
import { ClipboardList, Handshake, LayoutDashboard, MessagesSquare, Package, Settings, Trophy, Users, Wallet } from "lucide-react";
import type { ReactNode } from "react";
import { Activity, Moderation, Packages, SettingsForm } from "@/components/admin/content";
import { Payments, Payouts } from "@/components/admin/money";
import { ContactPackages, CopyRequests } from "@/components/admin/contacts";
import { Items } from "@/components/admin/orders";
import { CampaignTable } from "@/components/reposts";
import { Reposters } from "@/components/admin/reposters";
import { Quests } from "@/components/admin/quests";
import { Partners } from "@/components/admin/partners";
import { Panel } from "@/components/admin/shared";
import { Whatsappers } from "@/components/admin/whatsappers";
import { Users as UserAdmin } from "@/components/admin/users";
import { RequireAccount } from "@/components/RequireAccount";
import { DataTable, PageHead, pageTitle, Stat, StatusChip } from "@/components/ui";
import { adminTotals, allOrders, isAdmin, needsDecision, orderStatus, orderTotal, shortOrders, type AppState } from "@/lib/domain";
import { count, money, oneOf } from "@/lib/format";
import { useStore } from "@/lib/store";

/** The sidebar. Sections with several screens show them as tabs. */
const SECTIONS = [
  { label: "Overview", icon: LayoutDashboard, tabs: [{ id: "overview", label: "Overview" }] },
  { label: "Orders", icon: ClipboardList, tabs: [{ id: "shoutout", label: "WhatsApp Ads" }, { id: "ugc", label: "UGC videos" }, { id: "leads", label: "Contacts" }, { id: "fire", label: "Fire Campaigns" }, { id: "repost", label: "Reposts" }] },
  { label: "Money", icon: Wallet, tabs: [{ id: "payments", label: "Payments & refunds" }, { id: "payouts", label: "Payouts" }] },
  { label: "Partners", icon: Handshake, tabs: [{ id: "influencer", label: "Influencers" }, { id: "creator", label: "Creators" }, { id: "reposters", label: "Reposters" }] },
  { label: "WhatsAppers", icon: Trophy, tabs: [{ id: "whatsappers", label: "Pot & referrals" }, { id: "quests", label: "Quests" }] },
  { label: "Packages", icon: Package, tabs: [{ id: "contacts", label: "Contact packages" }, { id: "packages", label: "Fire packages" }] },
  { label: "Users", icon: Users, tabs: [{ id: "users", label: "Users" }] },
  { label: "Chat", icon: MessagesSquare, tabs: [{ id: "moderation", label: "Chat moderation" }] },
  { label: "Settings", icon: Settings, tabs: [{ id: "settings", label: "Prices & settings" }, { id: "activity", label: "Activity log" }] },
] as const;
type TabId = (typeof SECTIONS)[number]["tabs"][number]["id"];
const TABS: readonly { id: TabId; label: string }[] = SECTIONS.flatMap((s) => [...s.tabs]);
const SCREENS: Record<TabId, () => ReactNode> = {
  overview: () => <Overview />, shoutout: () => <Items kind="shoutout" />, ugc: () => <Items kind="ugc" />, leads: () => <><CopyRequests /><Items kind="leads" /></>, contacts: () => <ContactPackages />, fire: () => <Items kind="fire" />, repost: () => <Campaigns />,
  payments: () => <Payments />, payouts: () => <Payouts />, influencer: () => <Partners role="influencer" />, creator: () => <Partners role="creator" />, reposters: () => <Reposters />, whatsappers: () => <Whatsappers />, quests: () => <Quests />, packages: () => <Packages />,
  users: () => <UserAdmin />, moderation: () => <Moderation />, settings: () => <SettingsForm />, activity: () => <Activity />,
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
      <RequireAccount reason="The Admin Console is for marketplace staff.">{() => !allowed ? <div className="card empty"><h3>Admins only</h3><p>Your account doesn’t have access to this page.</p></div> : <Console tab={tab} open={(id) => void navigate({ search: { tab: id }, resetScroll: false })} />}</RequireAccount>
    </>
  );
}

function Console({ tab, open }: { tab: TabId; open: (id: TabId) => void }) {
  const tasks = useStore(todo);
  const waiting = (ids: readonly { id: TabId }[]) => tasks.filter((t) => ids.some((x) => x.id === t.tab)).reduce((a, t) => a + t.count, 0);
  const badge = (n: number) => n > 0 && <b className="count" aria-label={`${n} waiting`}>{n}</b>;
  const section = SECTIONS.find((s) => s.tabs.some((t) => t.id === tab))!;
  return (
    <div className="adminlayout">
      <aside className="adminside" aria-label="Admin sections">
        {SECTIONS.map((s) => { const Icon = s.icon; return <button key={s.label} className={s === section ? "active" : ""} aria-pressed={s === section} onClick={() => open(s.tabs[0].id)}><Icon size={17} /> {s.label}{badge(waiting(s.tabs))}</button>; })}
      </aside>
      <label className="field adminpick">Section
        <select value={tab} onChange={(e) => open(e.target.value as TabId)}>
          {SECTIONS.map((s) => <optgroup key={s.label} label={s.label}>{s.tabs.map((t) => { const n = waiting([t]); return <option key={t.id} value={t.id}>{t.label}{n ? ` (${n} waiting)` : ""}</option>; })}</optgroup>)}
        </select>
      </label>
      <div className="adminmain">
        <h2>{section.label}</h2>
        {section.tabs.length > 1 && <div className="admintabs" role="group" aria-label={section.label}>{section.tabs.map((t) => <button key={t.id} className={t.id === tab ? "active" : ""} aria-pressed={t.id === tab} onClick={() => open(t.id)}>{t.label}{badge(waiting([t]))}</button>)}</div>}
        <div key={tab}>{SCREENS[tab]()}</div>
      </div>
    </div>
  );
}

/** What needs a decision right now, each linking to where it's handled. */
const todo = (s: AppState): { tab: TabId; label: string; count: number }[] => [
  { tab: "influencer" as const, label: "Influencer applications", count: s.partners.filter((p) => p.role === "influencer" && p.status === "Pending review").length },
  { tab: "creator" as const, label: "Creator applications", count: s.partners.filter((p) => p.role === "creator" && p.status === "Pending review").length },
  { tab: "reposters" as const, label: "Reposter applications", count: s.reposters.filter((r) => r.status === "Pending review").length },
  { tab: "whatsappers" as const, label: "Referrals to check", count: s.referrals.filter((r) => r.status === "Pending").length },
  { tab: "quests" as const, label: "Quest results to confirm", count: s.questResults.filter((r) => needsDecision(r) || r.status === "Attended").length },
  { tab: "repost" as const, label: "Repost campaigns to review", count: s.campaigns.filter((c) => c.status === "In review").length },
  { tab: "repost" as const, label: "Repost proofs to check", count: s.reposts.filter((r) => r.status === "In review").length },
  { tab: "repost" as const, label: "Sign-up bonuses to decide", count: s.prospects.filter((p) => p.bonusStatus === "Pending").length },
  ...(["shoutout", "ugc"] as const).map((kind) => ({ tab: kind, label: kind === "ugc" ? "UGC deliveries to check" : "WhatsApp Ads deliveries to check", count: s.items.filter((i) => i.kind === kind && i.status === "In review").length })),
  { tab: "fire" as const, label: "Fire Campaigns to start", count: s.items.filter((i) => i.kind === "fire" && i.status === "Confirmed").length },
  { tab: "leads" as const, label: "Requests to copy contacts again", count: s.contactAccess.filter((a) => a.requestedAt).length },
  { tab: "contacts" as const, label: "Paid contact orders short of numbers", count: shortOrders(s).length },
  { tab: "payouts" as const, label: "Payouts to review or pay", count: s.payouts.filter((w) => w.status === "Requested" || w.status === "Approved").length },
  { tab: "payments" as const, label: "Payments to resolve", count: s.payments.filter((p) => (p.status === "Duplicate" || p.status === "Review") && !s.refunds.some((r) => r.payment === p.reference)).length },
  { tab: "payments" as const, label: "Refunds that are stuck", count: s.refunds.filter((r) => r.status === "Failed" || r.status === "Needs attention").length },
  { tab: "moderation" as const, label: "Reported messages", count: new Set(s.reports.map((r) => r.messageId)).size },
].filter((x) => x.count > 0);

function Campaigns() {
  const campaigns = useStore((s) => s.campaigns);
  return <Panel title="Repost campaigns" sub="Open one to review it, check proofs and decide bonuses."><CampaignTable campaigns={campaigns} /></Panel>;
}

function Overview() {
  const s = useStore((x) => x);
  const t = adminTotals(s), tasks = todo(s);
  const owed = s.payouts.filter((w) => w.status === "Requested" || w.status === "Approved").reduce((a, w) => a + w.amount, 0);
  // Days are counted in Lagos time, as YYYY-MM-DD.
  const lagos = (at: number) => new Date(at).toLocaleDateString("en-CA", { timeZone: "Africa/Lagos" });
  const today = lagos(Date.now()), weekAgo = lagos(Date.now() - 7 * 864e5);
  const visitors = (when: (day: string) => boolean) => s.visitorDays.filter((d) => when(d.day)).reduce((a, d) => a + d.visitors, 0);
  return (
    <>
      <Panel title="Needs your attention" sub={tasks.length ? "Open each one to deal with it." : "Nothing is waiting for you."}>
        {tasks.map((x) => <div className="summaryrow" key={x.label}><Link className="green" to="/admin" search={{ tab: x.tab }}>{x.label}</Link><strong>{x.count}</strong></div>)}
      </Panel>
      <h3 className="statshead">People</h3>
      <div className="grid stats">
        <Stat label="Visitors aged 18+" value={count(visitors(() => true))} sub={`${count(visitors((d) => d === today))} today · ${count(visitors((d) => d > weekAgo))} in 7 days`} />
        <Stat label="Registered users" value={count(s.accounts.length)} sub="Accounts created" />
        <Stat label="Approved partners" value={count(s.partners.filter((p) => p.ownerId && p.status === "Approved").length + s.reposters.filter((r) => r.status === "Approved").length)} sub="Influencers, creators, reposters" />
        <Stat label="WhatsAppers" value={count(s.whatsappers.length)} sub={`${count(s.referrals.filter((r) => r.status === "Approved").length)} approved referrals`} />
      </div>
      <h3 className="statshead">Sales</h3>
      <div className="grid stats">
        <Stat label="Gross sales" value={money(t.sales)} sub="Paid, less cancelled" />
        <Stat label="Platform commission" value={money(t.commission)} sub="From partner bookings" />
        <Stat label="Paid orders" value={count(s.orders.filter((o) => o.paidAt).length)} sub={`${s.orders.filter((o) => !o.paidAt).length} unpaid`} />
        <Stat label="Payouts waiting" value={money(owed)} sub="Requested or approved" />
      </div>
      <Panel title="Recent orders" sub="The five most recent.">
        <DataTable head={["Reference", "Campaign", "Total", "Status"]} empty="No orders yet." rows={allOrders(s).slice(0, 5).map((o) => ({ key: o.id, cells: [o.id, o.items.map((i) => i.title).join(", "), money(orderTotal(o)), <StatusChip status={orderStatus(o)} />] }))} />
      </Panel>
    </>
  );
}
