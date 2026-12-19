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
      id: p.id, ownerId: p.owner_id, role: p.role, name: p.name, city: p.city, niche: p.niche, contacts: p.contacts, views: p.views, base: p.base,
      rates: { "45": p.rate45, "60": p.rate60, "120": p.rate120 }, portfolio: p.portfolio, house: p.house, demo: p.demo, tier: p.tier, rating: p.rating, status: p.status, createdAt: ms(p.created_at),
    })),
  }),
  settings: async () => {
    const { data: r, error } = await supabase.from("settings").select("*").single();
    if (error) throw error;
    return { settings: { support: r.support, influencerCommission: r.influencer_commission, ugcCommission: r.ugc_commission, photoExtra: r.photo_extra, videoExtra: r.video_extra, leadFileRate: r.lead_file_rate, leadLinkRate: r.lead_link_rate, rules: r.rules, mutedRooms: r.muted_rooms } };
  },
  messages: async () => {
    const { data, error } = await supabase.from("messages").select("*").order("created_at", { ascending: false }).limit(300);
    if (error) throw error;
    return { messages: data.reverse().map((m) => ({ id: m.id, room: m.room, userId: m.user_id, nick: m.nick, text: m.body, system: m.system, hidden: m.hidden, at: ms(m.created_at) })) };
  },
  profiles: async () => ({ accounts: await all("profiles", "id, name, email, mobile, state, nick, role, suspended", ["created_at", "id"]) }),
  cart_lines: async () => ({ cart: await all("cart_lines", "id, selection, brief", ["created_at", "id"]) }),
  orders: async () => ({ orders: (await all("orders", "id, user_id, business, email, paid_at, created_at", ["-created_at", "id"])).map((o) => ({ id: o.id, userId: o.user_id, business: o.business, email: o.email, paidAt: o.paid_at ? ms(o.paid_at) : null, createdAt: ms(o.created_at) })) }),
  order_items: async () => ({
    items: (await all("order_items", "*", ["-created_at", "order_id", "position"])).map((i) => ({
      id: i.id, orderId: i.order_id, business: i.business, kind: i.kind, title: i.title, detail: i.detail, price: i.price, partnerId: i.partner_id, reach: i.reach,
      commission: i.commission, fee: i.fee, brief: i.brief, status: i.status, proofUrl: i.proof_url, proofNote: i.proof_note, createdAt: ms(i.created_at),
    })),
  }),
  payouts: async () => ({ payouts: (await all("payouts", "*", ["-created_at", "id"])).map((w) => ({ id: w.id, userId: w.user_id, amount: w.amount, status: w.status, bankName: w.bank_name, accountNumber: w.account_number, accountName: w.account_name, transferReference: w.transfer_reference, createdAt: ms(w.created_at) })) }),
  payments: async () => ({ payments: (await all("payments", "*", ["-created_at", "reference"])).map((p) => ({ reference: p.reference, orderId: p.order_id, userId: p.user_id, amount: p.amount, received: p.received, status: p.status, channel: p.channel, mode: p.mode, createdAt: ms(p.created_at) })) }),
  refunds: async () => ({ refunds: (await all("refunds", "*", ["-created_at", "id"])).map((r) => ({ id: r.id, payment: r.payment_reference, itemId: r.item_id, userId: r.user_id, amount: r.amount, status: r.status, note: r.note, createdAt: ms(r.created_at) })) }),
  bank_accounts: async () => ({ banks: (await all("bank_accounts", "*", ["user_id"])).map((b) => ({ userId: b.user_id, bankCode: b.bank_code, bankName: b.bank_name, accountNumber: b.account_number, accountName: b.account_name })) }),
  packages: async () => ({ packages: await all("packages", "id, name, price, description, items, recommended, active, position", ["position", "id"]) }),
  admin_log: async () => {
    const { data, error } = await supabase.from("admin_log").select("*").order("id", { ascending: false }).limit(300);
    if (error) throw error;
    return { log: data.map((l) => ({ id: l.id, actor: l.actor, action: l.action, target: l.target, createdAt: ms(l.created_at) })) };
  },
  reports: async () => ({ reports: (await all("reports", "*", ["message_id", "user_id"])).map((r) => ({ messageId: r.message_id, userId: r.user_id })) }),
} satisfies Record<string, () => Promise<Partial<AppState>>>;
export type Table = keyof typeof loaders;
const PUBLIC: Table[] = ["partners", "settings", "messages", "packages"];
const PRIVATE: Table[] = ["profiles", "cart_lines", "orders", "order_items", "payouts", "payments", "refunds", "bank_accounts", "reports", "admin_log"];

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
  set({ ...emptyState, partners: state.partners, settings: state.settings, messages: state.messages, packages: state.packages, userId });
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
