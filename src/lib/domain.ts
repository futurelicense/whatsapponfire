/**
 * Types and calculations over the data this user may see. Nothing here is a security boundary:
 * the database functions in supabase/migrations decide prices, balances and permissions.
 */
import { DURATIONS, FORMATS, LEAD_TYPES, type DurationId, type FormatId, type LeadTypeId, type RoomId } from "./catalog";

export const ITEM_STATUSES = ["Awaiting payment", "Confirmed", "In progress", "In review", "Completed", "Cancelled"] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];
export const APPLICATION_STATUSES = ["Pending review", "Approved", "Rejected"] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];
export const PAYOUT_STATUSES = ["Requested", "Approved", "Paid", "Rejected"] as const;
export type PayoutStatus = (typeof PAYOUT_STATUSES)[number];
export type Role = "influencer" | "creator";
export type ItemKind = "shoutout" | "ugc" | "leads" | "fire";

export interface Account { id: string; name: string; email: string; mobile: string; state: string; nick: string; role: "member" | "admin"; suspended: boolean }
export interface Partner {
  id: string; ownerId: string | null; role: Role; name: string; city: string; niche: string; contacts: number; views: number; base: number;
  rates: Record<DurationId, number>; portfolio: string; house: boolean; demo: boolean; tier: string; rating: string | null; status: ApplicationStatus; createdAt: number;
}
export interface Brief { brand: string; objective: string; link: string; asset: string }
export type Selection =
  | { kind: "shoutout"; partnerId: string; format: FormatId }
  | { kind: "ugc"; partnerId: string; duration: DurationId }
  | { kind: "leads"; leadType: LeadTypeId; city: string; interest: string; count: number }
  | { kind: "fire"; packageId: string };
export interface CartLine { id: string; selection: Selection; brief: Brief }
export interface Quote { title: string; detail: string; price: number }
export interface OrderItem extends Quote {
  id: string; orderId: string; business: string; kind: ItemKind; partnerId: string | null; reach: number; commission: number; fee: number;
  brief: Brief; status: ItemStatus; proofUrl: string | null; proofNote: string | null; createdAt: number;
}
export interface OrderRow { id: string; userId: string | null; business: string; email: string; paidAt: number | null; createdAt: number }
export interface Order extends OrderRow { items: OrderItem[] }
export interface Payout { id: string; userId: string | null; amount: number; status: PayoutStatus; bankName: string; accountNumber: string; accountName: string; transferReference: string | null; createdAt: number }
export interface Payment { reference: string; orderId: string; userId: string | null; amount: number; received: number | null; status: "Pending" | "Paid" | "Failed" | "Review" | "Duplicate"; channel: string | null; mode: "test" | "live"; createdAt: number }
export interface Refund { id: string; payment: string; itemId: string | null; userId: string | null; amount: number; status: "Processing" | "Needs attention" | "Failed" | "Refunded"; note: string; createdAt: number }
export interface BankAccount { userId: string; bankCode: string; bankName: string; accountNumber: string; accountName: string }
export interface Package { id: string; name: string; price: number; description: string; items: string[]; recommended: boolean; active: boolean; position: number }
export interface LogEntry { id: number; actor: string; action: string; target: string; createdAt: number }
export interface Message { id: string; room: RoomId; userId: string | null; nick: string; text: string; system: boolean; hidden: boolean; at: number }
export interface Report { messageId: string; userId: string }
export interface Settings { support: string; influencerCommission: number; ugcCommission: number; photoExtra: number; videoExtra: number; leadFileRate: number; leadLinkRate: number; rules: string; mutedRooms: RoomId[] }

export interface AppState {
  /** loading until the first full read; error if that read failed. */
  status: "loading" | "ready" | "error";
  userId: string | null;
  /** Everyone for admins, only yourself otherwise. */
  accounts: Account[];
  partners: Partner[];
  cart: CartLine[];
  orders: OrderRow[];
  items: OrderItem[];
  payouts: Payout[];
  payments: Payment[];
  refunds: Refund[];
  banks: BankAccount[];
  packages: Package[];
  log: LogEntry[];
  messages: Message[];
  reports: Report[];
  settings: Settings;
}
export const emptyState: AppState = {
  status: "loading", userId: null, accounts: [], partners: [], cart: [], orders: [], items: [], payouts: [], payments: [], refunds: [], banks: [], packages: [], log: [], messages: [], reports: [],
  settings: { support: "", influencerCommission: 25, ugcCommission: 20, photoExtra: 0, videoExtra: 0, leadFileRate: 0, leadLinkRate: 0, rules: "", mutedRooms: [] },
};
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

export const currentAccount = (s: AppState): Account | null => s.accounts.find((a) => a.id === s.userId) ?? null;
export const isAdmin = (s: AppState) => currentAccount(s)?.role === "admin";

/* ---------- Marketplace ---------- */

/** Owners and admins also receive unlisted rows, so a suspended partner is filtered here too. */
const listed = (s: AppState, role: Role) =>
  s.partners.filter((p) => p.role === role && p.status === "Approved" && !s.accounts.some((a) => a.id === p.ownerId && a.suspended));
export const listInfluencers = (s: AppState) => listed(s, "influencer");
export const listCreators = (s: AppState) => listed(s, "creator");
export const applications = (s: AppState) => s.partners.filter((p) => p.ownerId !== null);

export const formatExtra = (s: Settings, format: FormatId) => (format === "photo" ? s.photoExtra : format === "video" ? s.videoExtra : 0);
export const leadRate = (s: Settings, type: LeadTypeId) => (type === "file" ? s.leadFileRate : s.leadLinkRate);
export const activePackages = (s: AppState) => s.packages.filter((p) => p.active);

/** The price to show. Checkout re-prices in the database and refuses if it differs. */
export function quote(s: AppState, sel: Selection): Quote | null {
  if (sel.kind === "shoutout") {
    const p = listInfluencers(s).find((x) => x.id === sel.partnerId), f = FORMATS.find((x) => x.id === sel.format);
    return p && f ? { title: `${p.name} · ShoutOut`, detail: `${f.label} · 24-hour Status · ${p.city}`, price: p.base + formatExtra(s.settings, f.id) } : null;
  }
  if (sel.kind === "ugc") {
    const c = listCreators(s).find((x) => x.id === sel.partnerId), d = DURATIONS.find((x) => x.id === sel.duration);
    return c && d ? { title: `${c.name} · UGC Video`, detail: `${d.label} · ${c.tier}`, price: c.rates[d.id] } : null;
  }
  if (sel.kind === "leads") {
    const t = LEAD_TYPES.find((x) => x.id === sel.leadType);
    return t ? { title: "Audience Builder", detail: `${sel.count} · ${t.label} · ${sel.city} · ${sel.interest}`, price: leadRate(s.settings, t.id) * sel.count } : null;
  }
  const p = activePackages(s).find((x) => x.id === sel.packageId);
  return p ? { title: `${p.name} Fire Campaign`, detail: p.items.join(" · "), price: p.price } : null;
}
export const myCart = (s: AppState) => s.cart.map((line) => ({ ...line, quote: quote(s, line.selection) }));
export const cartTotal = (s: AppState) => sum(myCart(s).map((l) => l.quote?.price ?? 0));

/* ---------- Orders ---------- */

export const allOrders = (s: AppState): Order[] => s.orders.map((o) => ({ ...o, items: s.items.filter((i) => i.orderId === o.id) }));
export const myOrders = (s: AppState) => allOrders(s).filter((o) => o.userId !== null && o.userId === s.userId);
/** Paid for and not cancelled. */
export const isLive = (i: OrderItem) => i.status !== "Cancelled" && i.status !== "Awaiting payment";
export const orderTotal = (o: Order) => sum(o.items.filter((i) => i.status !== "Cancelled").map((i) => i.price));
export function orderStatus(o: Order): ItemStatus {
  const live = o.items.filter((i) => i.status !== "Cancelled");
  if (!live.length) return "Cancelled";
  const first = live[0]!.status;
  return live.every((i) => i.status === first) ? first : "In progress";
}

/* ---------- Partner workspace ---------- */

export const net = (i: OrderItem) => i.price - i.fee;
export function myJobs(s: AppState): OrderItem[] {
  const mine = new Set(s.partners.filter((p) => p.ownerId !== null && p.ownerId === s.userId).map((p) => p.id));
  return s.items.filter((i) => i.partnerId !== null && mine.has(i.partnerId));
}
export const isPartner = (s: AppState) => myJobs(s).length > 0 || s.partners.some((p) => p.ownerId !== null && p.ownerId === s.userId && p.status === "Approved");
export const myPayouts = (s: AppState) => s.payouts.filter((w) => w.userId !== null && w.userId === s.userId);
export function myEarnings(s: AppState) {
  const jobs = myJobs(s), completed = jobs.filter((i) => i.status === "Completed"), lifetime = sum(completed.map(net));
  return {
    lifetime, completed: completed.length,
    available: lifetime - sum(myPayouts(s).filter((w) => w.status !== "Rejected").map((w) => w.amount)),
    pending: sum(jobs.filter((i) => isLive(i) && i.status !== "Completed").map(net)),
  };
}

export function adminTotals(s: AppState) {
  const live = s.items.filter(isLive);
  return {
    sales: sum(live.map((i) => i.price)), commission: sum(live.map((i) => i.fee)),
    payouts: sum(s.payouts.filter((w) => w.status !== "Rejected").map((w) => w.amount)),
  };
}

/* ---------- Form checks, for quick feedback before the database has its say ---------- */

export function normalizePhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.startsWith("234") && digits.length === 13 ? `0${digits.slice(3)}` : digits;
}
export function signUpProblem(input: { name: string; mobile: string; password: string }): string | null {
  if (!input.name.trim()) return "Enter your name.";
  if (!/^0\d{10}$/.test(normalizePhone(input.mobile))) return "Enter an 11-digit Nigerian mobile number, or use the +234 format.";
  return input.password.length < 8 ? "Use at least 8 characters for your password." : null;
}
