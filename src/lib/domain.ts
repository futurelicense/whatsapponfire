/**
 * Types and calculations over the data this user may see. Nothing here is a security boundary:
 * the database functions in supabase/migrations decide prices, balances and permissions.
 */
import { DURATIONS, FORMATS, LEAD_TYPES, type DurationId, type FormatId, type LeadTypeId, type RoomId } from "./catalog";

export const ITEM_STATUSES = ["Awaiting payment", "Confirmed", "In progress", "In review", "Completed", "Cancelled"] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];
export const APPLICATION_STATUSES = ["Pending review", "Approved", "Rejected"] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];
export const PAYOUT_STATUSES = ["Requested", "Approved", "Sending", "Paid", "Rejected"] as const;
export type PayoutStatus = (typeof PAYOUT_STATUSES)[number];
export type Role = "influencer" | "creator";
export type ItemKind = "shoutout" | "ugc" | "leads" | "fire" | "repost";

export interface Account { id: string; name: string; email: string; mobile: string; state: string; nick: string; photo: string | null; role: "member" | "admin"; suspended: boolean }
export interface Partner {
  id: string; ownerId: string | null; role: Role; name: string; city: string; niche: string; contacts: number; views: number; base: number;
  /** Null: the link-only price plus the extra in Settings. */
  photoRate: number | null; videoRate: number | null;
  rates: Record<DurationId, number>; portfolio: string; house: boolean; demo: boolean; tier: string; rating: string | null; photo: string | null; status: ApplicationStatus; createdAt: number;
}
export interface Brief { brand: string; objective: string; link: string; asset: string; file?: string; fileName?: string; phone?: string }
export type Selection =
  | { kind: "shoutout"; partnerId: string; format: FormatId }
  | { kind: "ugc"; partnerId: string; duration: DurationId }
  | { kind: "leads"; leadType: LeadTypeId; packageId: string; count: number }
  | { kind: "fire"; packageId: string };
export interface CartLine { id: string; selection: Selection; brief: Brief }
export interface Quote { title: string; detail: string; price: number }
export interface OrderItem extends Quote {
  id: string; orderId: string; business: string; kind: ItemKind; partnerId: string | null; reach: number; commission: number; fee: number;
  brief: Brief; status: ItemStatus; proofUrl: string | null; proofNote: string | null; contactPackage: string | null; quantity: number | null; createdAt: number;
}
export interface OrderRow { id: string; userId: string | null; business: string; email: string; paidAt: number | null; createdAt: number }
export interface Order extends OrderRow { items: OrderItem[] }
export interface Payout { id: string; userId: string | null; amount: number; source: "work" | "whatsappers"; status: PayoutStatus; bankName: string; accountNumber: string; accountName: string; transferReference: string | null; note: string; needsOtp: boolean; createdAt: number }
export interface Payment { reference: string; orderId: string; userId: string | null; amount: number; received: number | null; status: "Pending" | "Paid" | "Failed" | "Review" | "Duplicate"; channel: string | null; mode: "test" | "live"; createdAt: number }
export interface Refund { id: string; payment: string; itemId: string | null; userId: string | null; amount: number; status: "Processing" | "Needs attention" | "Failed" | "Refunded"; note: string; createdAt: number }
export interface BankAccount { userId: string; bankCode: string; bankName: string; accountNumber: string; accountName: string }
export interface Package { id: string; name: string; price: number; description: string; items: string[]; recommended: boolean; active: boolean; position: number }
/** `available` is what an admin put on sale, less what's been taken. `loaded` counts unsold numbers ready to hand over, which can be fewer. */
export interface ContactPackage { id: string; city: string; interest: string; rateFile: number; rateLink: number; minOrder: number; active: boolean; available: number; loaded: number }
/** A paid order for contacts: how many are ready, and whether the buyer may copy them. */
export interface ContactAccess { itemId: string; ready: number; copiesLeft: number; copiesMade: number; lastCopiedAt: number | null; requestedAt: number | null; requestNote: string; declined: boolean }
export interface LogEntry { id: number; actor: string; action: string; target: string; createdAt: number }
export interface Reposter { userId: string; name: string; channels: string; audience: number; status: ApplicationStatus; createdAt: number }
export interface Campaign {
  id: string; orderId: string; itemId: string; userId: string | null; brand: string; title: string; caption: string; asset: string; offer: string; nextUrl: string;
  fee: number; slots: number; bonus: number; maxSignups: number; commission: number; joined: number; status: "Awaiting payment" | "In review" | "Live" | "Ended" | "Cancelled"; createdAt: number;
}
export interface Repost {
  id: string; code: string; campaignId: string; userId: string | null; name: string; status: "Joined" | "In review" | "Approved" | "Rejected" | "Expired"; fee: number; commission: number;
  proof: string | null; proofViews: number | null; proofNote: string; reviewNote: string; clicks: number; signups: number; actions: number; bonusPaid: number; gross: number; net: number; joinedAt: number;
}
/** One person's journey from a reposter's link. Contact details are loaded separately, for the brand and admins only. */
export interface Prospect { id: string; campaignId: string; repostId: string; clickedAt: number; signedUpAt: number | null; actedAt: number | null; bonus: number; bonusStatus: "None" | "Pending" | "Approved" | "Rejected" }
export interface Contact { prospectId: string; name: string; phone: string; email: string; flag: string }
export interface Message { id: string; room: RoomId; userId: string | null; nick: string; text: string; system: boolean; guest: boolean; hidden: boolean; photo: string | null; at: number }
/** Someone tagged you in chat. */
export interface Mention { messageId: string; room: RoomId; seen: boolean }
export interface Report { messageId: string; userId: string }
/** WhatsAppers: an admin declares a pot, and each approved referral earns a fixed reward from it. */
export interface Round { id: string; name: string; pot: number; reward: number; minOrder: number; endsAt: number | null; closedAt: number | null; createdAt: number }
export interface Leader { id: string; nick: string; photo: string | null; count: number; earned: number; total: number }
/** Public, worked out by the database: approved referrals and money actually sent. */
export interface Board {
  round: { id: string; name: string; pot: number; left: number; reward: number; minOrder: number; endsAt: number | null; open: boolean } | null;
  leaders: Leader[]; allTime: Leader[]; members: number; paidOut: number; recent: { id: string; nick: string; amount: number }[];
}
export interface Whatsapper { userId: string; code: string; clicks: number; joinedAt: number }
export interface Referral { id: string; referrerId: string | null; roundId: string | null; status: "Signed up" | "Pending" | "Approved" | "Rejected"; reward: number; via: "order" | "repost" | null; note: string; joinedAt: number; qualifiedAt: number | null }
/** For admins only: who was referred, and anything that looks odd. */
export interface ReferralDetail { referralId: string; userId: string | null; orderId: string | null; flag: string }
/** Quests: a target an admin sets for a brand. WhatsAppers opt in and are paid for each result an admin confirms. */
export type QuestKind = "orders" | "signups" | "members" | "bookings" | "deals";
export interface Quest {
  id: string; kind: QuestKind; title: string; brand: string; brief: string; offer: string; reward: number; target: number; bonus: number;
  /** Above 1, the target restarts every week, counted from the day each person joined. */
  weeks: number; places: number; joined: number; endsAt: number;
  /** Where customers finish signing up or joining, if the brand has a page for it. */
  link: string; status: "Draft" | "Live" | "Ended"; createdAt: number;
}
export interface QuestTime { id: string; questId: string; startsAt: number; capacity: number }
export interface QuestEntry { id: string; questId: string; userId: string | null; code: string; clicks: number; joinedAt: number }
export interface QuestResult { id: string; entryId: string; week: number; timeId: string | null; startsAt: number | null; status: "New" | "Attended" | "Approved" | "Rejected"; reward: number; bonus: number; note: string; createdAt: number }
/** For admins only. */
export interface QuestCustomer { resultId: string; questId: string; name: string; phone: string; request: string; flag: string }
export interface Settings { support: string; influencerCommission: number; ugcCommission: number; photoExtra: number; videoExtra: number; leadFileRate: number; leadLinkRate: number; repostCommission: number; repostMinFee: number; repostMinBonus: number; affiliateMinWithdrawal: number; guestChat: boolean; rules: string; mutedRooms: RoomId[] }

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
  contactPackages: ContactPackage[];
  contactAccess: ContactAccess[];
  log: LogEntry[];
  reposters: Reposter[];
  campaigns: Campaign[];
  reposts: Repost[];
  /** The 1,000 most recent. Totals are on each repost. */
  prospects: Prospect[];
  contacts: Contact[];
  messages: Message[];
  reports: Report[];
  visitorDays: { day: string; visitors: number }[];
  mentions: Mention[];
  board: Board;
  rounds: Round[];
  whatsappers: Whatsapper[];
  referrals: Referral[];
  referralDetails: ReferralDetail[];
  quests: Quest[];
  questTimes: QuestTime[];
  questEntries: QuestEntry[];
  questResults: QuestResult[];
  questCustomers: QuestCustomer[];
  settings: Settings;
}
export const emptyState: AppState = {
  status: "loading", userId: null, accounts: [], partners: [], cart: [], orders: [], items: [], payouts: [], payments: [], refunds: [], banks: [], packages: [], contactPackages: [], contactAccess: [], log: [], reposters: [], campaigns: [], reposts: [], prospects: [], contacts: [], messages: [], reports: [], visitorDays: [], mentions: [], rounds: [], whatsappers: [], referrals: [], referralDetails: [], quests: [], questTimes: [], questEntries: [], questResults: [], questCustomers: [],
  board: { round: null, leaders: [], allTime: [], members: 0, paidOut: 0, recent: [] },
  settings: { support: "", influencerCommission: 25, ugcCommission: 20, photoExtra: 0, videoExtra: 0, leadFileRate: 0, leadLinkRate: 0, repostCommission: 20, repostMinFee: 0, repostMinBonus: 0, affiliateMinWithdrawal: 0, guestChat: false, rules: "", mutedRooms: [] },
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

export const adRate = (p: Pick<Partner, "base" | "photoRate" | "videoRate">, format: FormatId, s: Settings) =>
  format === "photo" ? p.photoRate ?? p.base + s.photoExtra : format === "video" ? p.videoRate ?? p.base + s.videoExtra : p.base;
/** The smallest order, or whatever is left when that's less. */
export const contactMin = (p: ContactPackage) => Math.min(p.minOrder, p.available);
export const contactRate = (p: ContactPackage, type: LeadTypeId) => (type === "file" ? p.rateFile : p.rateLink);
/** Paid orders waiting for an admin to add more numbers. */
export const shortOrders = (s: AppState) => s.items.filter((i) => isLive(i) && s.contactAccess.some((a) => a.itemId === i.id && a.ready < (i.quantity ?? 0)));
export const activePackages = (s: AppState) => s.packages.filter((p) => p.active);

/** The price to show. Checkout re-prices in the database and refuses if it differs. */
export function quote(s: AppState, sel: Selection): Quote | null {
  if (sel.kind === "shoutout") {
    const p = listInfluencers(s).find((x) => x.id === sel.partnerId), f = FORMATS.find((x) => x.id === sel.format);
    return p && f ? { title: `${p.name} · WhatsApp Ad`, detail: `${f.label} · 24-hour Status · ${p.city}`, price: adRate(p, f.id, s.settings) } : null;
  }
  if (sel.kind === "ugc") {
    const c = listCreators(s).find((x) => x.id === sel.partnerId), d = DURATIONS.find((x) => x.id === sel.duration);
    return c && d ? { title: `${c.name} · UGC Video`, detail: `${d.label} · ${c.tier}`, price: c.rates[d.id] } : null;
  }
  if (sel.kind === "leads") {
    const t = LEAD_TYPES.find((x) => x.id === sel.leadType), p = s.contactPackages.find((x) => x.id === sel.packageId && x.active);
    return t && p && sel.count > 0 && sel.count >= contactMin(p) && sel.count <= p.available ? { title: "WhatsApp Contacts", detail: `${sel.count} · ${t.label} · ${p.city} · ${p.interest}`, price: contactRate(p, t.id) * sel.count } : null;
  }
  const p = activePackages(s).find((x) => x.id === sel.packageId);
  return p ? { title: `${p.name} Fire Campaign`, detail: p.items.join(" · "), price: p.price } : null;
}
export const myCart = (s: AppState) => s.cart.map((line) => ({ ...line, quote: quote(s, line.selection) }));
export const cartTotal = (s: AppState) => sum(myCart(s).map((l) => l.quote?.price ?? 0));

export const unseenMentions = (s: AppState, room?: RoomId) => s.mentions.filter((m) => !m.seen && (!room || m.room === room)).length;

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
export const myPayouts = (s: AppState, source: Payout["source"]) => s.payouts.filter((w) => w.source === source && w.userId !== null && w.userId === s.userId);
export function myEarnings(s: AppState) {
  const jobs = myJobs(s), completed = jobs.filter((i) => i.status === "Completed"), reposts = myReposts(s);
  const lifetime = sum(completed.map(net)) + sum(reposts.map((r) => r.net));
  return {
    lifetime, completed: completed.length + reposts.filter((r) => r.status === "Approved").length,
    available: lifetime - sum(myPayouts(s, "work").filter((w) => w.status !== "Rejected").map((w) => w.amount)),
    pending: sum(jobs.filter((i) => isLive(i) && i.status !== "Completed").map(net)) + sum(reposts.map((r) => pendingOn(s, r))),
  };
}

/* ---------- Reposts ---------- */

/** A reposter's share of an amount, after commission. */
export const share = (amount: number, commission: number) => amount - Math.round((amount * commission) / 100);
export const myReposter = (s: AppState) => s.reposters.find((r) => r.userId === s.userId) ?? null;
export const myReposts = (s: AppState) => s.reposts.filter((r) => r.userId !== null && r.userId === s.userId);
export const myCampaigns = (s: AppState) => s.campaigns.filter((c) => c.userId !== null && c.userId === s.userId);
export const campaignCost = (c: { fee: number; slots: number; bonus: number; maxSignups: number }) => c.fee * c.slots + c.bonus * c.maxSignups;
/** What a reposter could still get for proof and sign-ups already sent in. */
const pendingOn = (s: AppState, r: Repost) =>
  share((r.status === "In review" ? r.fee : 0) + sum(s.prospects.filter((p) => p.repostId === r.id && p.bonusStatus === "Pending").map((p) => p.bonus)), r.commission);

/* ---------- WhatsAppers ---------- */

export const myWhatsapper = (s: AppState) => s.whatsappers.find((w) => w.userId === s.userId) ?? null;
export const myReferrals = (s: AppState) => s.referrals.filter((r) => r.referrerId !== null && r.referrerId === s.userId);
export function myWallet(s: AppState) {
  const mine = myReferrals(s), total = (status: Referral["status"]) => sum(mine.filter((r) => r.status === status).map((r) => r.reward));
  const quests = myQuests(s).flatMap((x) => x.results.map((r) => ({ ...r, kind: x.quest.kind })));
  const earned = total("Approved") + sum(quests.map(paidFor));
  return { earned, pending: total("Pending") + sum(quests.filter((r) => r.kind !== "deals" && needsDecision(r)).map((r) => r.reward)), available: earned - sum(myPayouts(s, "whatsappers").filter((w) => w.status !== "Rejected").map((w) => w.amount)) };
}

/* ---------- Quests ---------- */

/** `books`: the customer picks a time. `cta` and `verb` go in the WhatsApper's post. */
interface QuestWords { label: string; one: string; many: string; books: boolean; means: string; cta: string; verb: string; when: string; checking: string; confirm: string }
export const QUEST_KINDS: Record<QuestKind, QuestWords> = {
  orders: { label: "Orders", one: "order", many: "orders", books: false, means: "the customer buys from the brand", cta: "Order here", verb: "order", when: "Ordered", checking: "Orders being checked", confirm: "Pass each order to the brand, then confirm it once the customer has paid them." },
  signups: { label: "Sign-ups", one: "sign-up", many: "sign-ups", books: false, means: "a new person registers with the brand", cta: "Sign up here", verb: "sign up", when: "Signed up", checking: "Sign-ups being checked", confirm: "Check each person with the brand, then confirm once they’ve registered." },
  members: { label: "Members", one: "new member", many: "new members", books: false, means: "a new person joins the brand’s group, club or plan", cta: "Join here", verb: "join", when: "Joined", checking: "Members being checked", confirm: "Check each person with the brand, then confirm once they’ve joined." },
  bookings: { label: "Bookings", one: "attended booking", many: "attended bookings", books: true, means: "the customer picks a time and attends", cta: "Book a time here", verb: "book", when: "Booked for", checking: "Booked or being checked", confirm: "Pass each booking to the brand, then confirm it once the customer has attended." },
  deals: { label: "Deals", one: "closed deal", many: "closed deals", books: true, means: "an inspection or meeting that ends in a sale or rental", cta: "Book a time here", verb: "book", when: "Booked for", checking: "Booked or being checked", confirm: "Pass each booking to the brand. Mark who attended, then confirm when the deal closes." },
};
export const questOpen = (q: Quest) => q.status === "Live" && q.endsAt > Date.now();
export const openQuests = (s: AppState) => s.quests.filter(questOpen);
/** The most one person can earn, if they reach every target. */
export const questMost = (q: Pick<Quest, "reward" | "target" | "bonus" | "weeks">) => (q.reward * q.target + q.bonus) * q.weeks;
export const paidFor = (r: QuestResult) => (r.status === "Approved" ? r.reward + r.bonus : 0);
/** An order to confirm, or a booking whose time has come. */
export const needsDecision = (r: QuestResult) => r.status === "New" && (r.startsAt === null || r.startsAt <= Date.now());
const WEEK = 7 * 864e5;
export const myQuests = (s: AppState) => s.questEntries.filter((e) => e.userId !== null && e.userId === s.userId).flatMap((entry) => {
  const quest = s.quests.find((q) => q.id === entry.questId);
  if (!quest) return [];
  const results = s.questResults.filter((r) => r.entryId === entry.id), week = quest.weeks === 1 ? 0 : Math.floor((Date.now() - entry.joinedAt) / WEEK);
  const now = results.filter((r) => r.week === week), done = now.filter((r) => r.status === "Approved").length;
  // The same rule as private.open_quest in the database.
  const open = questOpen(quest) && week < quest.weeks, full = now.filter((r) => r.status === "Approved" || (quest.kind !== "deals" && r.status !== "Rejected")).length >= quest.target;
  return [{ quest, entry, results, week: Math.min(week, quest.weeks - 1), done, open, full }];
});
export type MyQuest = ReturnType<typeof myQuests>[number];

const LEVELS = [{ at: 0, name: "Matchstick" }, { at: 1, name: "Spark" }, { at: 5, name: "Blaze" }, { at: 15, name: "Inferno" }, { at: 40, name: "Wildfire" }, { at: 100, name: "Legend" }];
/** Levels come from all approved referrals, so they carry over between rounds. */
export function level(total: number) {
  const index = LEVELS.filter((l) => total >= l.at).length - 1, next = LEVELS[index + 1] ?? null;
  return { index, name: LEVELS[index]!.name, next, progress: next ? (total - LEVELS[index]!.at) / (next.at - LEVELS[index]!.at) : 1 };
}

/** Ended repost campaigns return what wasn't spent, so count only what was kept. */
const kept = (s: AppState, i: OrderItem) => i.price - sum(s.refunds.filter((r) => r.itemId === i.id).map((r) => r.amount));
export function adminTotals(s: AppState) {
  const live = s.items.filter(isLive);
  return {
    sales: sum(live.map((i) => kept(s, i))), commission: sum(live.map((i) => i.fee)) + sum(s.reposts.map((r) => r.gross - r.net)),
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
