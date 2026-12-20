/**
 * One in-memory copy of everything this user may see. Pages read it with useStore.
 * Changes go through api.ts, which calls the database and then reloads the affected tables.
 * Everyone else's open app is told which table changed and reloads it too.
 */
import type { RealtimeChannel } from "@supabase/supabase-js";
import { useSyncExternalStore } from "react";
import { currentAccount, emptyState, type AppState } from "./domain";
import { supabase } from "./supabase";

let state = emptyState;
const listeners = new Set<() => void>();
function set(patch: Partial<AppState>) {
  state = { ...state, ...patch };
  listeners.forEach((notify) => notify());
}
export const getState = () => state;

/* ---------- Reading tables ---------- */

const PAGE = 1000;
/** Reads every row: PostgREST returns at most 1,000 at a time, and totals must not stop there. */
async function all(table: string, columns: string, order: string[]): Promise<any[]> {
  const rows: any[] = [];
  for (;;) {
    let query = supabase.from(table).select(columns);
    for (const key of order) query = query.order(key.replace("-", ""), { ascending: !key.startsWith("-") });
    const { data, error } = await query.range(rows.length, rows.length + PAGE - 1);
    if (error) throw error;
    rows.push(...data);
    if (data.length < PAGE) return rows;
  }
}
const ms = (value: string) => Date.parse(value);

const loaders = {
  partners: async () => ({
    partners: (await all("partners", "*", ["created_at", "name", "id"])).map((p) => ({
      id: p.id, ownerId: p.owner_id, role: p.role, name: p.name, city: p.city, niche: p.niche, contacts: p.contacts, views: p.views, base: p.base, photoRate: p.photo_rate, videoRate: p.video_rate,
      rates: { "45": p.rate45, "60": p.rate60, "120": p.rate120 }, portfolio: p.portfolio, house: p.house, demo: p.demo, tier: p.tier, rating: p.rating, photo: p.photo, status: p.status, createdAt: ms(p.created_at),
    })),
  }),
  settings: async () => {
    const { data: r, error } = await supabase.from("settings").select("*").single();
    if (error) throw error;
    return { settings: { support: r.support, influencerCommission: r.influencer_commission, ugcCommission: r.ugc_commission, photoExtra: r.photo_extra, videoExtra: r.video_extra, leadFileRate: r.lead_file_rate, leadLinkRate: r.lead_link_rate, repostCommission: r.repost_commission, repostMinFee: r.repost_min_fee, repostMinBonus: r.repost_min_bonus, affiliateMinWithdrawal: r.affiliate_min_withdrawal, guestChat: r.guest_chat, rules: r.rules, mutedRooms: r.muted_rooms } };
  },
  messages: async () => {
    const { data, error } = await supabase.from("messages").select("*").order("created_at", { ascending: false }).limit(300);
    if (error) throw error;
    const people = [...new Set(data.map((m) => m.user_id).filter(Boolean))];
    // Pictures are a nicety: chat still loads without them.
    const photos = new Map(people.length ? ((await supabase.rpc("member_photos", { p_ids: people })).data as { id: string; photo: string }[] | null ?? []).map((p) => [p.id, p.photo]) : []);
    return { messages: data.reverse().map((m) => ({ id: m.id, room: m.room, userId: m.user_id, nick: m.nick, text: m.body, system: m.system, guest: m.guest, hidden: m.hidden, photo: photos.get(m.user_id) ?? null, at: ms(m.created_at) })) };
  },
  profiles: async () => ({ accounts: await all("profiles", "id, name, email, mobile, state, nick, photo, role, suspended", ["created_at", "id"]) }),
  cart_lines: async () => ({ cart: await all("cart_lines", "id, selection, brief", ["created_at", "id"]) }),
  orders: async () => ({ orders: (await all("orders", "id, user_id, business, email, paid_at, created_at", ["-created_at", "id"])).map((o) => ({ id: o.id, userId: o.user_id, business: o.business, email: o.email, paidAt: o.paid_at ? ms(o.paid_at) : null, createdAt: ms(o.created_at) })) }),
  order_items: async () => ({
    items: (await all("order_items", "*", ["-created_at", "order_id", "position"])).map((i) => ({
      id: i.id, orderId: i.order_id, business: i.business, kind: i.kind, title: i.title, detail: i.detail, price: i.price, partnerId: i.partner_id, reach: i.reach,
      commission: i.commission, fee: i.fee, brief: i.brief, status: i.status, proofUrl: i.proof_url, proofNote: i.proof_note, contactPackage: i.contact_package, quantity: i.quantity, createdAt: ms(i.created_at),
    })),
  }),
  payouts: async () => ({ payouts: (await all("payouts", "*", ["-created_at", "id"])).map((w) => ({ id: w.id, userId: w.user_id, amount: w.amount, source: w.source, status: w.status, bankName: w.bank_name, accountNumber: w.account_number, accountName: w.account_name, transferReference: w.transfer_reference, note: w.note, needsOtp: w.needs_otp, createdAt: ms(w.created_at) })) }),
  payments: async () => ({ payments: (await all("payments", "*", ["-created_at", "reference"])).map((p) => ({ reference: p.reference, orderId: p.order_id, userId: p.user_id, amount: p.amount, received: p.received, status: p.status, channel: p.channel, mode: p.mode, createdAt: ms(p.created_at) })) }),
  refunds: async () => ({ refunds: (await all("refunds", "*", ["-created_at", "id"])).map((r) => ({ id: r.id, payment: r.payment_reference, itemId: r.item_id, userId: r.user_id, amount: r.amount, status: r.status, note: r.note, createdAt: ms(r.created_at) })) }),
  bank_accounts: async () => ({ banks: (await all("bank_accounts", "*", ["user_id"])).map((b) => ({ userId: b.user_id, bankCode: b.bank_code, bankName: b.bank_name, accountNumber: b.account_number, accountName: b.account_name })) }),
  packages: async () => ({ packages: await all("packages", "id, name, price, description, items, recommended, active, position", ["position", "id"]) }),
  contact_packages: async () => {
    const [rows, { data: stock, error }] = await Promise.all([all("contact_packages", "*", ["city", "interest"]), supabase.rpc("contact_stock")]);
    if (error) throw error;
    const left = new Map((stock as { package_id: string; available: number; loaded: number }[]).map((x) => [x.package_id, x]));
    return { contactPackages: rows.map((p) => ({ id: p.id, city: p.city, interest: p.interest, rateFile: p.rate_file, rateLink: p.rate_link, minOrder: p.min_order, active: p.active, available: left.get(p.id)?.available ?? 0, loaded: left.get(p.id)?.loaded ?? 0 })) };
  },
  contact_access: async () => ({
    contactAccess: (await all("contact_access", "*", ["item_id"])).map((a) => ({
      itemId: a.item_id, ready: a.ready, copiesLeft: a.copies_left, copiesMade: a.copies_made, lastCopiedAt: a.last_copied_at ? ms(a.last_copied_at) : null,
      requestedAt: a.requested_at ? ms(a.requested_at) : null, requestNote: a.request_note, declined: a.declined_at !== null,
    })),
  }),
  reposters: async () => ({ reposters: (await all("reposters", "*", ["-created_at", "user_id"])).map((r) => ({ userId: r.user_id, name: r.name, channels: r.channels, audience: r.audience, status: r.status, createdAt: ms(r.created_at) })) }),
  repost_campaigns: async () => ({
    campaigns: (await all("repost_campaigns", "*", ["-created_at", "id"])).map((c) => ({
      id: c.id, orderId: c.order_id, itemId: c.item_id, userId: c.user_id, brand: c.brand, title: c.title, caption: c.caption, asset: c.asset, offer: c.offer, nextUrl: c.next_url,
      fee: c.fee, slots: c.slots, bonus: c.bonus, maxSignups: c.max_signups, commission: c.commission, joined: c.joined, status: c.status, createdAt: ms(c.created_at),
    })),
  }),
  reposts: async () => ({
    reposts: (await all("reposts", "*", ["-joined_at", "id"])).map((r) => ({
      id: r.id, code: r.code, campaignId: r.campaign_id, userId: r.user_id, name: r.name, status: r.status, fee: r.fee, commission: r.commission, proof: r.proof, proofViews: r.proof_views,
      proofNote: r.proof_note, reviewNote: r.review_note, clicks: r.clicks, signups: r.signups, actions: r.actions, bonusPaid: r.bonus_paid, gross: r.gross, net: r.net, joinedAt: ms(r.joined_at),
    })),
  }),
  prospects: async () => {
    const { data, error } = await supabase.from("prospects").select("id, campaign_id, repost_id, clicked_at, signed_up_at, acted_at, bonus, bonus_status")
      .order("signed_up_at", { ascending: false, nullsFirst: false }).order("clicked_at", { ascending: false }).limit(PAGE);
    if (error) throw error;
    return { prospects: data.map((p) => ({ id: p.id, campaignId: p.campaign_id, repostId: p.repost_id, clickedAt: ms(p.clicked_at), signedUpAt: p.signed_up_at ? ms(p.signed_up_at) : null, actedAt: p.acted_at ? ms(p.acted_at) : null, bonus: p.bonus, bonusStatus: p.bonus_status })) };
  },
  prospect_contacts: async () => {
    const { data, error } = await supabase.from("prospect_contacts").select("*").order("created_at", { ascending: false }).limit(PAGE);
    if (error) throw error;
    return { contacts: data.map((c) => ({ prospectId: c.prospect_id, name: c.name, phone: c.phone, email: c.email, flag: c.flag })) };
  },
  whatsapper_board: async () => {
    const { data: b, error } = await supabase.rpc("whatsapper_board");
    if (error) throw error;
    return { board: { ...b, round: b.round && { ...b.round, endsAt: b.round.endsAt ? ms(b.round.endsAt) : null } } as AppState["board"] };
  },
  affiliate_rounds: async () => ({ rounds: (await all("affiliate_rounds", "*", ["-created_at", "id"])).map((r) => ({ id: r.id, name: r.name, pot: r.pot, reward: r.reward, minOrder: r.min_order, endsAt: r.ends_at ? ms(r.ends_at) : null, closedAt: r.closed_at ? ms(r.closed_at) : null, createdAt: ms(r.created_at) })) }),
  whatsappers: async () => ({ whatsappers: (await all("whatsappers", "*", ["joined_at", "user_id"])).map((w) => ({ userId: w.user_id, code: w.code, clicks: w.clicks, joinedAt: ms(w.joined_at) })) }),
  referrals: async () => ({ referrals: (await all("referrals", "*", ["-joined_at", "id"])).map((r) => ({ id: r.id, referrerId: r.referrer_id, roundId: r.round_id, status: r.status, reward: r.reward, via: r.via, note: r.note, joinedAt: ms(r.joined_at), qualifiedAt: r.qualified_at ? ms(r.qualified_at) : null })) }),
  referral_details: async () => ({ referralDetails: (await all("referral_details", "*", ["referral_id"])).map((d) => ({ referralId: d.referral_id, userId: d.user_id, orderId: d.order_id, flag: d.flag })) }),
  quests: async () => ({ quests: (await all("quests", "*", ["ends_at", "id"])).map((q) => ({ id: q.id, kind: q.kind, title: q.title, brand: q.brand, brief: q.brief, offer: q.offer, link: q.link, reward: q.reward, target: q.target, bonus: q.bonus, weeks: q.weeks, places: q.places, joined: q.joined, endsAt: ms(q.ends_at), status: q.status, createdAt: ms(q.created_at) })) }),
  quest_times: async () => ({ questTimes: (await all("quest_times", "*", ["starts_at", "id"])).map((t) => ({ id: t.id, questId: t.quest_id, startsAt: ms(t.starts_at), capacity: t.capacity })) }),
  quest_entries: async () => ({ questEntries: (await all("quest_entries", "*", ["-joined_at", "id"])).map((e) => ({ id: e.id, questId: e.quest_id, userId: e.user_id, code: e.code, clicks: e.clicks, joinedAt: ms(e.joined_at) })) }),
  quest_results: async () => ({ questResults: (await all("quest_results", "*", ["-created_at", "id"])).map((r) => ({ id: r.id, entryId: r.entry_id, week: r.week, timeId: r.time_id, startsAt: r.starts_at ? ms(r.starts_at) : null, status: r.status, reward: r.reward, bonus: r.bonus, note: r.note, createdAt: ms(r.created_at) })) }),
  quest_customers: async () => ({ questCustomers: (await all("quest_customers", "result_id, quest_id, name, phone, request, flag", ["result_id"])).map((c) => ({ resultId: c.result_id, questId: c.quest_id, name: c.name, phone: c.phone, request: c.request, flag: c.flag })) }),
  admin_log: async () => {
    const { data, error } = await supabase.from("admin_log").select("*").order("id", { ascending: false }).limit(300);
    if (error) throw error;
    return { log: data.map((l) => ({ id: l.id, actor: l.actor, action: l.action, target: l.target, createdAt: ms(l.created_at) })) };
  },
  visitor_days: async () => ({ visitorDays: await all("visitor_days", "day, visitors", ["-day"]) }),
  mentions: async () => ({ mentions: (await all("mentions", "message_id, room, seen", ["-created_at", "message_id"])).map((m) => ({ messageId: m.message_id, room: m.room, seen: m.seen })) }),
  reports: async () => ({ reports: (await all("reports", "*", ["message_id", "user_id"])).map((r) => ({ messageId: r.message_id, userId: r.user_id })) }),
} satisfies Record<string, () => Promise<Partial<AppState>>>;
export type Table = keyof typeof loaders;
const PUBLIC: Table[] = ["partners", "settings", "messages", "packages", "contact_packages", "whatsapper_board", "quests"];
const PRIVATE: Table[] = ["profiles", "cart_lines", "orders", "order_items", "payouts", "payments", "refunds", "bank_accounts", "reports", "admin_log", "visitor_days", "reposters", "repost_campaigns", "reposts", "prospects", "prospect_contacts", "contact_access", "mentions", "affiliate_rounds", "whatsappers", "referrals", "referral_details", "quest_times", "quest_entries", "quest_results", "quest_customers"];

/** Bumped when the user changes, so answers meant for the previous user are dropped. */
let epoch = 0;
const latest: Partial<Record<Table, number>> = {};
export async function reload(tables: Table[]): Promise<void> {
  const started = epoch;
  const wanted = tables.filter((t) => state.userId || PUBLIC.includes(t));
  const patches = await Promise.all(wanted.map(async (table) => {
    const turn = (latest[table] = (latest[table] ?? 0) + 1);
    const patch = await loaders[table]();
    return latest[table] === turn ? patch : {}; // A newer read of this table is already on its way.
  }));
  if (started === epoch) set(Object.assign({}, ...patches));
}

/* ---------- Live updates ---------- */

const pending = new Set<Table>();
let flushTimer: ReturnType<typeof setTimeout> | undefined;
function queue(tables: Table[]) {
  tables.forEach((t) => pending.add(t));
  flushTimer ??= setTimeout(() => {
    flushTimer = undefined;
    const tables = [...pending];
    pending.clear();
    // If this fails (say, offline) the reconnect below reloads everything anyway.
    reload(tables).catch(() => {});
  }, 120);
}
function listen(topic: string, tables: Table[]): RealtimeChannel {
  return supabase
    .channel(topic, { config: { private: true } })
    .on("broadcast", { event: "changed" }, ({ payload }) => { if (payload?.table in loaders) queue([payload.table]); })
    // On joining, and again after every reconnect, catch up on anything missed.
    .subscribe((status) => { if (status === "SUBSCRIBED") queue(tables); });
}
let privateChannels: RealtimeChannel[] = [];

/* ---------- Session ---------- */

let sessionWork: Promise<void> | null = null;
/** Load everything for this user (or a visitor). Repeat calls for the same user share one load. */
export function openSession(userId: string | null): Promise<void> {
  if (sessionWork && state.userId === userId && state.status !== "error") return sessionWork;
  epoch += 1;
  set({ ...emptyState, partners: state.partners, settings: state.settings, messages: state.messages, packages: state.packages, contactPackages: state.contactPackages, board: state.board, quests: state.quests, userId });
  return (sessionWork = (async () => {
    const mine = epoch;
    privateChannels.forEach((c) => void supabase.removeChannel(c));
    privateChannels = [];
    try {
      await reload([...PUBLIC, ...PRIVATE]);
    } catch {
      if (mine === epoch) set({ status: "error" });
      return;
    }
    if (mine !== epoch) return;
    set({ status: "ready" });
    if (!userId) return;
    privateChannels.push(listen(`wof:user:${userId}`, [...PUBLIC, ...PRIVATE]));
    if (currentAccount(state)?.role === "admin") privateChannels.push(listen("wof:admin", PRIVATE));
  })());
}
export const retry = () => openSession(state.userId);

let started = false;
/** True after a password-reset link is opened. */
let recovering = false;
export const isRecovering = () => recovering;
function start() {
  if (started) return;
  started = true;
  supabase.auth.onAuthStateChange((event, session) => {
    if (event === "PASSWORD_RECOVERY") recovering = true;
    // Deferred: calling Supabase inside this callback would deadlock its session lock.
    setTimeout(() => void openSession(session?.user.id ?? null).then(() => { if (event === "PASSWORD_RECOVERY") set({}); }), 0);
  });
  listen("wof:public", PUBLIC);
  // Phones pause background tabs, and pings sent meanwhile are lost.
  document.addEventListener("visibilitychange", () => { if (!document.hidden && state.status === "ready") queue([...PUBLIC, ...PRIVATE]); });
}

function subscribe(notify: () => void) {
  start();
  listeners.add(notify);
  return () => void listeners.delete(notify);
}
/** Subscribe to the shared data. Selectors may build new objects; they rerun when the data changes. */
export const useStore = <T,>(select: (s: AppState) => T): T => select(useSyncExternalStore(subscribe, getState, () => emptyState));
