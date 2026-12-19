// Runs against the real database inside transactions that are always rolled back.
// Skipped when .env.local has no database password.
import { existsSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const on = Boolean(process.env.SUPABASE_DB_PASSWORD);
const db = new pg.Client({ host: process.env.SUPABASE_DB_HOST, user: process.env.SUPABASE_DB_USER, password: process.env.SUPABASE_DB_PASSWORD, database: "postgres", port: 5432, ssl: { rejectUnauthorized: false } });

const A = "00000000-0000-4000-8000-00000000000a", P = "00000000-0000-4000-8000-00000000000b", ADMIN = "00000000-0000-4000-8000-00000000000c";
const rows = async (sql: string, args: unknown[] = []) => (await db.query(sql, args)).rows;
const value = async (sql: string, args: unknown[] = []) => Object.values((await rows(sql, args))[0] ?? {})[0];
const system = () => db.query("reset role");
/** Act as this user (null: a visitor). One round trip, as the database is far away. */
async function as(user: string | null) {
  const claims = JSON.stringify(user ? { sub: user, role: "authenticated" } : { role: "anon" });
  await db.query(`reset role; select set_config('request.jwt.claims', '${claims}', true); set local role ${user ? "authenticated" : "anon"}`);
}
/** Expect a failure without aborting the surrounding transaction. */
async function refused(sql: string, args: unknown[], message: RegExp) {
  await db.query("savepoint s");
  await expect(db.query(sql, args)).rejects.toThrow(message);
  await db.query("rollback to savepoint s");
}
const user = (id: string, name: string) => db.query(
  "insert into auth.users (id, email, raw_user_meta_data, aud, role) values ($1, $2, $3, 'authenticated', 'authenticated')",
  [id, `${id}@example.invalid`, { name, mobile: "08012345678", state: "Lagos", role: "admin" }]);
const brief = { brand: "B", objective: "O", link: "https://x.test" };
const add = "select public.add_to_cart($1, $2)", pay = "select public.checkout('Biz', 'a@b.co', $1)";
const TOKEN = "test-token";
const settle = "select public.server_settle($1, $2, $3, $4, 'NGN', 'card')";
const application = { role: "influencer", name: "Zed", city: "Lagos", niche: "Tech", contacts: 900, views: 400, base: 1000 };

describe.skipIf(!on)("database", () => {
  beforeAll(async () => { await db.connect(); }, 30_000);
  afterAll(() => db.end());
  beforeEach(async () => {
    await db.query("begin");
    await user(A, "Ada Buyer"); await user(P, "Ada Partner"); await user(ADMIN, "FireTeam Boss");
    await db.query("update public.profiles set role = 'admin' where id = $1", [ADMIN]);
    await db.query("insert into private.server_key values (1, sha256(convert_to($1, 'UTF8'))) on conflict (id) do update set token_hash = excluded.token_hash", [TOKEN]);
  });
  afterEach(async () => { await db.query("rollback"); });

  /** Start paying for an order as A, then act as the web server reporting what Paystack said. */
  const start = async (order: unknown) => { await as(A); return (await value("select public.start_payment($1, 'test')", [order]) as { reference: string }).reference; };
  const report = async (reference: string, status: string, kobo: number) => { await as(null); return value(settle, [TOKEN, reference, status, kobo]); };
  const statuses = async () => { await system(); return (await rows("select i.status from public.order_items i join public.orders o on o.id = i.order_id where o.user_id = $1 order by i.position", [A])).map((x) => x.status); };

  /** A contact package holding this many unsold numbers, at ₦50 (₦80 with links), smallest order 50. */
  async function stock(n: number) {
    await as(ADMIN);
    const id = await value("select public.admin_save_contact_package(null, $1)", [{ city: "Jos", interest: "Test stock", rateFile: 50, rateLink: 80, minOrder: 50, active: true }]);
    await db.query("select public.admin_add_contacts($1, $2)", [id, Array.from({ length: n }, (_, i) => `0803${String(i).padStart(7, "0")}`)]);
    return id;
  }
  const contacts = (packageId: unknown, count: number, leadType = "file") => ({ kind: "leads", leadType, packageId, count });

  /** A books P's approved listing for ₦1,000 and pays. Returns the order item. */
  async function booking(paid = true) {
    await as(P); await db.query("select public.apply_as_partner($1)", [application]);
    const partner = await value("select id from public.partners where owner_id = $1", [P]);
    await as(A); await refused(add, [{ kind: "shoutout", partnerId: partner, format: "link" }, brief], /no longer available/);
    await as(ADMIN); await db.query("select public.admin_set_partner_status($1, 'Approved')", [partner]);
    await as(P); await refused(add, [{ kind: "shoutout", partnerId: partner, format: "link" }, brief], /own profile/);
    await as(A); await db.query(add, [{ kind: "shoutout", partnerId: partner, format: "link" }, brief]); const order = await value(pay, [1000]);
    const item = await value("select id from public.order_items");
    const reference = await start(order);
    if (paid) expect(await report(reference, "success", 100_000)).toBe("Paid");
    return { partner, item, order, reference };
  }

  it("creates profiles safely: no self-made admins, no moderator name, unique nicknames", async () => {
    const p = await rows("select id, nick, role from public.profiles where id = any($1) order by id", [[A, P, ADMIN]]);
    expect(p.map((x) => x.role)).toEqual(["member", "member", "admin"]);
    expect(p[0].nick).not.toBe(p[1].nick);
    expect(p[2].nick).toMatch(/^Member/);
    await as(A);
    await refused("select public.set_nick('Fire_Team')", [], /reserved/);
    await refused("select public.set_nick($1)", [p[1].nick], /taken/);
  });

  it("blocks direct writes and admin calls by members and visitors", async () => {
    for (const who of [A, null]) {
      await as(who);
      await refused("update public.profiles set role = 'admin'", [], /permission denied/);
      await refused("insert into public.messages (room, nick, body) values ('general', 'x', 'x')", [], /permission denied/);
      await refused("select private.balance($1)", [P], /permission denied/);
      await refused("select public.admin_set_suspended($1, true)", [P], who ? /Only admins/ : /permission denied/);
    }
    await refused("select * from public.profiles", [], /permission denied/);
  });

  it("every admin function checks for admin", async () => {
    const fns = await rows("select prosrc from pg_proc where pronamespace = 'public'::regnamespace and proname like 'admin_%'");
    expect(fns).toHaveLength(34);
    fns.forEach((f) => expect(f.prosrc).toContain("private.require_admin()"));
  });

  it("shows people only their own data", async () => {
    await booking();
    await as(A); expect([await value("select count(*)::int from public.profiles"), await value("select count(*)::int from public.orders")]).toEqual([1, 1]);
    // The partner sees the job and the business name, never the order or billing email.
    await as(P); expect([await value("select count(*)::int from public.orders"), await value("select business from public.order_items")]).toEqual([0, "Biz"]);
    await as(ADMIN); expect(await value("select count(*)::int from public.profiles where id = any($1)", [[A, P, ADMIN]])).toBe(3);
  });

  it("runs delivery, earnings and payouts without ever going negative", async () => {
    const { item, partner } = await booking();
    await as(A); await refused("select public.start_job($1)", [item], /another partner/);
    await as(ADMIN); await db.query("select public.admin_save_settings($1)", [{ support: "s@x.co", rules: "", influencerCommission: 50, ugcCommission: 20, photoExtra: 500, videoExtra: 1000, leadFileRate: 50, leadLinkRate: 80 }]);
    await as(P);
    await refused("select public.submit_proof($1, 'https://p.test', '')", [item], /Start the job/);
    await db.query("select public.start_job($1)", [item]);
    await refused("select public.submit_proof($1, 'javascript:alert(1)', '')", [item], /http/);
    await db.query("select public.submit_proof($1, 'https://p.test', '')", [item]);
    await refused("select public.request_payout(1)", [], /more than/);
    await as(ADMIN); await db.query("select public.admin_set_item_status($1, 'Completed')", [item]);
    await as(P);
    await refused("select public.request_payout(750)", [], /bank account/);
    await refused("select public.save_bank_account('wrong', '058', 'GTBank', '0001234567', 'ADA PARTNER')", [], /Not allowed/);
    await db.query("select public.save_bank_account($1, '058', 'GTBank', '0001234567', 'ADA PARTNER')", [TOKEN]);
    await refused("select public.request_payout(751)", [], /more than/); // 25% as booked, not the new 50%
    await db.query("select public.request_payout(750)");
    await as(ADMIN);
    await refused("select public.admin_set_item_status($1, 'Cancelled')", [item], /Cancel and refund/);
    await refused("select public.admin_start_refund($1, null, '')", [item], /already withdrawn/);
    await refused("select public.admin_set_item_status($1, 'In review')", [item], /already withdrawn/);
    const first = await value("select id from public.payouts");
    await db.query("select public.admin_set_payout_status($1, 'Rejected')", [first]);
    await as(P); await db.query("select public.request_payout(750)");
    await as(ADMIN); await refused("select public.admin_set_payout_status($1, 'Approved')", [first], /enough balance/);
    await db.query("select public.admin_set_suspended($1, true)", [P]);
    await as(null); expect(await value("select count(*)::int from public.partners where id = $1", [partner])).toBe(0);
    await as(P); await refused("select public.post_message('general', 'hi')", [], /suspended/);
  });

  it("hides unpaid work from partners and confirms it once Paystack says it's paid", async () => {
    const { order, item, reference } = await booking(false);
    await as(P); expect(await value("select count(*)::int from public.order_items")).toBe(0);
    await refused("select public.start_job($1)", [item], /./);
    await as(ADMIN); await refused("select public.admin_set_item_status($1, 'Confirmed')", [item], /paid/);
    await as(P); await refused("select public.start_payment($1, 'test')", [order], /not found/);
    await as(A); await refused(settle, ["guess", reference, "success", 100_000], /Not allowed/);
    expect(await report(reference, "ongoing", 100_000)).toBe("Pending");
    expect(await report(reference, "abandoned", 100_000)).toBe("Failed");
    expect(await report(reference, "success", 100_000)).toBe("Paid"); // paid late, on the same page
    expect(await report(reference, "success", 100_000)).toBe("Paid"); // webhook repeated
    expect(await report(reference, "failed", 0)).toBe("Paid"); // never goes backwards
    expect(await report("PAY-NOPE", "success", 1)).toBe("Unknown");
    await as(P); expect(await value("select count(*)::int from public.order_items")).toBe(1);
    await as(A); await refused("select public.start_payment($1, 'test')", [order], /already paid/);
    await refused("select public.cancel_order($1)", [order], /paid/);
  });

  it("flags short and repeated payments instead of accepting them", async () => {
    const { order, reference } = await booking(false);
    expect(await report(reference, "success", 99_900)).toBe("Review");
    expect(await statuses()).toEqual(["Awaiting payment"]);
    const second = await start(order), third = await start(order);
    expect(await report(second, "success", 100_000)).toBe("Paid");
    expect(await report(third, "success", 100_000)).toBe("Duplicate");
    await as(ADMIN);
    await refused("select public.admin_start_refund(null, $1, '')", [second], /as a whole/);
    expect(await value("select public.admin_start_refund(null, $1, '')", [third])).toMatchObject({ payment: third, amount: 1000 });
    await refused("select public.admin_start_refund(null, $1, '')", [third], /already exists/);
    expect(await value("select public.admin_start_refund(null, $1, '')", [reference])).toMatchObject({ amount: 999 });
    expect(await statuses()).toEqual(["Confirmed"]); // the real order is untouched
  });

  it("honours a payment that lands after the buyer cancelled, but only for what it covered", async () => {
    const pool = await stock(60);
    await as(A);
    await db.query(add, [{ kind: "fire", packageId: "spark" }, brief]);
    await db.query(add, [contacts(pool, 50), brief]);
    const order = await value(pay, [20500]);
    await as(ADMIN); await db.query("select public.admin_set_item_status((select id from public.order_items where order_id = $1 and kind = 'fire'), 'Cancelled')", [order]);
    const reference = await start(order);
    await as(A); await db.query("select public.cancel_order($1)", [order]);
    await refused("select public.start_payment($1, 'test')", [order], /cancelled/);
    expect(await report(reference, "success", 250_000)).toBe("Paid");
    expect((await statuses()).sort()).toEqual(["Cancelled", "Confirmed"]);
  });

  it("refunds one item once, and finishes only when the money is back", async () => {
    const { item, reference } = await booking();
    await as(A); await refused("select public.admin_start_refund($1, null, '')", [item], /Only admins/);
    await as(ADMIN);
    const job = await value("select public.admin_start_refund($1, null, 'Partner ill')", [item]) as { id: string };
    expect(job).toMatchObject({ payment: reference, amount: 1000 });
    expect(job.id).toMatch(/^[A-Za-z0-9_-]{8,64}$/); // Paystack's rule for refund references
    expect(await statuses()).toEqual(["Cancelled"]);
    await as(ADMIN); await refused("select public.admin_start_refund($1, null, '')", [item], /already/);
    await refused("select public.admin_mark_refunded($1, 'bank')", [job.id], /failed or stuck/);
    await as(null);
    expect(await value("select public.server_record_refund($1, $2, 'failed')", [TOKEN, job.id])).toBe("Failed");
    expect(await value("select public.server_record_refund($1, $2, 'processed')", [TOKEN, job.id])).toBe("Refunded");
    expect(await value("select public.server_record_refund($1, $2, 'failed')", [TOKEN, job.id])).toBe("Refunded");
    await as(ADMIN); await refused("select public.admin_retry_refund($1)", [job.id], /complete/);
    await as(A); expect(await value("select status from public.refunds")).toBe("Refunded");
    await as(P); expect(await value("select count(*)::int from public.refunds")).toBe(0);
  });

  it("marks a payout paid only after approval and with a reference, then locks it", async () => {
    const { item } = await booking();
    await as(P); await db.query("select public.save_bank_account($1, '058', 'GTBank', '0001234567', 'ADA PARTNER')", [TOKEN]);
    await as(ADMIN); await db.query("select public.admin_set_item_status($1, 'Completed')", [item]);
    await as(P); await db.query("select public.request_payout(750)");
    await db.query("select public.save_bank_account($1, '044', 'Access', '9999999999', 'SOMEONE ELSE')", [TOKEN]);
    const set = "select public.admin_set_payout_status((select id from public.payouts), $1, $2)";
    await as(ADMIN);
    expect(await value("select account_number from public.payouts")).toBe("0001234567"); // as requested, not as edited since
    await refused(set, ["Paid", "REF"], /Approve/);
    await db.query(set, ["Approved", null]);
    await refused(set, ["Paid", " "], /reference/);
    await db.query(set, ["Paid", "REF"]);
    await refused(set, ["Rejected", null], /can’t be changed/);
    await as(A); expect(await value("select count(*)::int from public.bank_accounts")).toBe(0);
  });

  it("lets admins manage partners, packages and prices, and logs it", async () => {
    await as(ADMIN);
    await db.query("select public.admin_save_partner(null, $1)", [{ ...application, name: "House Ada" }]);
    const house = await value("select id from public.partners where name = 'House Ada'");
    await refused("select public.admin_save_partner($1, $2)", [house, { ...application, base: 5 }], /₦100/);
    await db.query("select public.admin_save_partner($1, $2)", [house, { ...application, name: "House Ada", base: 2000 }]);
    const pack = { name: "Mega Blast", price: 5000, description: "", items: ["One", " "], recommended: false, active: true, position: 9 };
    await db.query("select public.admin_save_package(null, $1)", [pack]);
    await refused("select public.admin_save_package(null, $1)", [pack], /already exists/);
    await refused("select public.admin_save_package(null, $1)", [{ ...pack, name: "X2", items: [] }], /1 to 10/);
    const settings = { support: "s@x.co", rules: "", influencerCommission: 25, ugcCommission: 20, photoExtra: 700, videoExtra: 1000, leadFileRate: 60, leadLinkRate: 80 };
    await db.query("select public.admin_save_settings($1)", [settings]);
    await refused("select public.admin_save_settings($1)", [{ ...settings, leadFileRate: 0 }], /Check the amounts/);
    await as(A);
    await db.query(add, [{ kind: "shoutout", partnerId: house, format: "photo" }, brief]);
    await db.query(add, [{ kind: "fire", packageId: "mega-blast" }, brief]);
    await db.query(pay, [2700 + 5000]);
    await as(ADMIN);
    await refused("select public.admin_delete_partner($1)", [house], /bookings/);
    await db.query("select public.admin_delete_package('mega-blast')");
    expect(await value("select count(*)::int from public.admin_log where actor_id = $1", [ADMIN])).toBe(5);
    for (const who of [A, null]) { await as(who); if (who) expect(await value("select count(*)::int from public.admin_log")).toBe(0); else await refused("select * from public.admin_log", [], /permission denied/); }
  });

  it("protects live buyers from sample profiles", async () => {
    await as(A);
    await db.query(add, [{ kind: "shoutout", partnerId: await value("select id from public.partners where demo and role = 'influencer' limit 1"), format: "link" }, brief]);
    const order = await value("select public.checkout('Biz', 'a@b.co', (select base from public.partners where id = (select (selection->>'partnerId')::uuid from public.cart_lines)))");
    await refused("select public.start_payment($1, 'live')", [order], /sample profile/);
    await as(ADMIN); await db.query("select public.admin_delete_order($1)", [order]);
    expect(await value("select count(*)::int from public.orders where id = $1", [order])).toBe(0);
  });

  it("edits and deletes users without losing money records", async () => {
    const { item, order } = await booking();
    const edit = "select public.admin_update_user($1, 'New Name', '+2348011112222', 'Edo', $2, $3)", remove = "select public.admin_delete_user($1)";
    await as(ADMIN);
    await refused(edit, [ADMIN, "BossOne", "member"], /your own admin/);
    await refused(edit, [A, "fireteam", "member"], /reserved/);
    await db.query(edit, [A, "AdaNew", "admin"]); await db.query(edit, [A, "AdaNew", "member"]);
    await refused(remove, [ADMIN], /your own/);
    await refused(remove, [A], /open work/); await refused(remove, [P], /open work/);
    await db.query("select public.admin_set_item_status($1, 'Completed')", [item]);
    await refused(remove, [P], /money owed/);
    await db.query(remove, [A]);
    expect(await value("select user_id from public.orders where id = $1", [order])).toBeNull();
    expect(await value("select count(*)::int from public.payments where order_id = $1", [order])).toBe(1);
    await refused("select public.admin_delete_order($1)", [order], /kept as records/);
  });

  it("refuses checkout when the total differs from what the buyer saw", async () => {
    const pool = await stock(120);
    await as(A);
    await db.query(add, [contacts(pool, 100, "link"), brief]);
    await db.query(add, [{ kind: "fire", packageId: "spark" }, brief]);
    await refused(pay, [1], /cart changed/);
    await db.query(pay, [26000]);
    await refused(pay, [0], /empty/);
    await refused(add, [contacts(pool, -5), brief], /no longer available/);
    await refused(add, [{ kind: "fire", packageId: "spark" }, { ...brief, link: "javascript:1" }], /http/);
  });

  it("sells each contact once, and never more than there are", async () => {
    const pool = await stock(100);
    expect(await value("select public.admin_add_contacts($1, $2)", [pool, ["+234 803 000 0000", "8030000001", "12", "07011112222"]])).toEqual({ added: 1, repeated: 2, invalid: 1 });
    const free = () => value("select available from public.contact_stock() where package_id = $1", [pool]);
    await as(A); expect(await free()).toBe(101);
    await refused(add, [contacts(pool, 49), brief], /no longer available/); await refused(add, [contacts(pool, 102), brief], /no longer available/);
    for (const who of [A, ADMIN]) { await as(who); await refused("select * from public.package_contacts", [], /permission denied/); }
    await as(P); await db.query(add, [contacts(pool, 60), brief]);
    await as(A); await db.query(add, [contacts(pool, 60), brief]); const order = await value(pay, [3000]);
    expect(await free()).toBe(41);
    await as(P); await refused(pay, [3000], /unavailable/);
    const late = await start(order);
    // An unpaid hold lapses after an hour, and someone else buys them.
    await system(); await db.query("update public.package_contacts set reserved_at = now() - interval '2 hours' where item_id is not null");
    await as(P); expect(await free()).toBe(101); await db.query(pay, [3000]);
    await as(A); await refused("select public.start_payment($1, 'test')", [order], /Only 41/);
    // The first buyer's payment lands anyway: they get what's left, and the rest as soon as there is more.
    expect(await report(late, "success", 300_000)).toBe("Paid");
    const item = await (async () => { await system(); return value("select id from public.order_items where order_id = $1", [order]); })();
    await as(A); expect(await value("select ready from public.contact_access")).toBe(41);
    await refused("select public.copy_contacts($1)", [item], /still being completed/);
    await as(ADMIN); await db.query("select public.admin_add_contacts($1, $2)", [pool, Array.from({ length: 30 }, (_, i) => `0805${String(i).padStart(7, "0")}`)]);
    await as(A); expect(await value("select ready from public.contact_access")).toBe(60); expect(await free()).toBe(11);
    await system(); expect(await value("select count(*)::int from (select phone from public.package_contacts where item_id is not null group by phone having count(*) > 1) x")).toBe(0);
  });

  it("lets a buyer copy paid contacts once, then only with permission", async () => {
    const pool = await stock(50);
    await as(A); await db.query(add, [contacts(pool, 50), brief]); const order = await value(pay, [2500]);
    const item = await value("select id from public.order_items where order_id = $1", [order]), copy = "select public.copy_contacts($1)", ask = "select public.request_contacts_again($1, $2)";
    await refused(copy, [item], /isn’t paid/);
    expect(await report(await start(order), "success", 250_000)).toBe("Paid");
    await as(P); await refused(copy, [item], /not found/); expect(await value("select count(*)::int from public.contact_access")).toBe(0);
    await as(A); await refused(ask, [item, "x"], /can’t ask/);
    expect(await value(copy, [item])).toHaveLength(50);
    expect(await statuses()).toEqual(["Completed"]);
    await as(A); await refused(copy, [item], /already copied/); await refused(ask, [item, " "], /why/);
    await db.query(ask, [item, "Lost my phone"]); await refused(copy, [item], /already copied/);
    await refused("select public.admin_decide_copy($1, true)", [item], /Only admins/);
    await as(ADMIN); await db.query("select public.admin_decide_copy($1, true)", [item]); await refused("select public.admin_decide_copy($1, true)", [item], /no request/);
    await as(A); expect(await value(copy, [item])).toHaveLength(50); await refused(copy, [item], /already copied/);
    await as(ADMIN); await db.query("select public.admin_start_refund($1, null, '')", [item]);
    await refused("select public.admin_delete_contact_package($1)", [pool], /has orders/);
    await as(A); expect(await value("select available from public.contact_stock() where package_id = $1", [pool])).toBe(0); // seen, so not resold
    await refused(copy, [item], /isn’t paid/);
  });

  /** A's paid, live repost campaign: ₦500 × 2 reposts + ₦100 × 2 sign-ups. P is an approved reposter who has joined. */
  const campaign = { brand: "Acme", email: "a@b.co", title: "Shoe sale", caption: "Big shoe sale this week", asset: "", offer: "Sign up for 20% off shoes", nextUrl: "https://acme.test", fee: 500, slots: 2, bonus: 100, maxSignups: 2 };
  const create = "select public.create_repost_campaign($1, $2)", click = "select public.track_click($1, $2)", join = "select public.join_repost($1)";
  const sign = "select public.sign_up_prospect($1, $2, $3, $4, '', $5)";
  const person = (n: number) => `00000000-0000-4000-9000-00000000000${n}`;
  async function reposting() {
    await as(P); await refused("select public.apply_as_reposter('Status', 100)", [], /approved creator/);
    await db.query("select public.apply_as_partner($1)", [application]);
    await as(ADMIN); await db.query("select public.admin_set_partner_status((select id from public.partners where owner_id = $1), 'Approved')", [P]);
    await as(P); await db.query("select public.apply_as_reposter('WhatsApp Status', 400)");
    await as(A); await refused(create, [{ ...campaign, fee: 10 }, 220], /at least ₦500/); await refused(create, [campaign, 1], /total changed/);
    const order = await value(create, [campaign, 1200]), id = await value("select id from public.repost_campaigns");
    await as(ADMIN); await refused("select public.admin_launch_campaign($1)", [id], /paid/);
    expect(await report(await start(order), "success", 120_000)).toBe("Paid");
    await as(P); await refused(join, [id], /Enroll/);
    await as(ADMIN); await db.query("select public.admin_set_reposter_status($1, 'Approved')", [P]);
    await as(P); expect(await value("select count(*)::int from public.repost_campaigns")).toBe(0); await refused(join, [id], /isn’t open/);
    await as(ADMIN);
    const edit = "select public.admin_update_campaign($1, $2)";
    await refused(edit, [id, { ...campaign, fee: 600 }], /more than the ₦1200/); await db.query(edit, [id, { ...campaign, title: "Shoe sale!" }]);
    await db.query("select public.admin_launch_campaign($1)", [id]);
    await as(P); await db.query(join, [id]); await refused(join, [id], /already joined/);
    const { code, id: repost } = (await rows("select id, code from public.reposts"))[0];
    await system(); const item = await value("select item_id from public.repost_campaigns where id = $1", [id]);
    return { id, order, item, code, repost };
  }

  it("follows prospects from click to sign-up to action, showing each side only its part", async () => {
    const { code, repost } = await reposting();
    await as(null);
    expect(await value("select public.repost_offer($1)", [code])).toMatchObject({ brand: "Acme", title: "Shoe sale!" });
    expect(await value("select public.repost_offer('nope')")).toBeNull();
    expect([await value(click, [code, person(1)]), await value(click, [code, person(1)]), await value(click, [code, person(2)])]).toEqual(["clicked", "clicked", "clicked"]);
    await as(P); expect(await value(click, [code, person(9)])).toBe("own"); await refused(sign, [code, person(9), "Me", "08099999999", true], /own campaign/);
    await as(null);
    await refused(sign, [code, person(1), "Zoe", "0803", true], /valid phone/); await refused(sign, [code, person(1), "Zoe", "08031112222", false], /agree/);
    expect(await value(sign, [code, person(1), "Zoe", "08031112222", true])).toBe("https://acme.test");
    await db.query(sign, [code, person(1), "Zoe", "08031112222", true]); // pressed twice
    await db.query(sign, [code, person(3), "Zoe again", "+2348031112222", true]); // same number, another browser
    await db.query(sign, [code, person(4), "Pat", "08012345678", true]); // the reposter's own number
    for (const t of ["prospects", "prospect_contacts", "reposts"]) await refused(`select * from public.${t}`, [], /permission denied/);
    await as(P);
    expect((await rows("select clicks, signups, actions from public.reposts"))[0]).toEqual({ clicks: 4, signups: 1, actions: 0 });
    expect(await value("select count(*)::int from public.prospect_contacts")).toBe(0);
    await refused("select network from public.prospects", [], /permission denied/);
    const zoe = await value("select id from public.prospects where bonus_status = 'Pending'");
    await refused("select public.mark_action($1, true)", [zoe], /not found/);
    await as(A);
    expect((await rows("select phone, flag from public.prospect_contacts order by name")).map((x) => x.flag)).toEqual(["Reposter’s own number", expect.any(String), "Number already signed up"]);
    await db.query("select public.mark_action($1, true)", [zoe]); await db.query("select public.mark_action($1, true)", [zoe]);
    expect(await value("select actions from public.reposts where id = $1", [repost])).toBe(1);
  });

  it("pays reposters for approved work only, and returns the rest of the budget", async () => {
    const { code, repost, id, item, order } = await reposting();
    await as(null); for (const n of [1, 2, 3]) await db.query(sign, [code, person(n), `N${n}`, `0803111222${n}`, true]);
    await as(P); expect((await rows("select bonus from public.prospects order by bonus desc")).map((x) => x.bonus)).toEqual([100, 100, 0]); // capped at what was paid for
    const send = "select public.submit_repost_proof($1, $2, 300, '')", path = `${P}/shot.jpg`;
    await refused(send, [repost, path], /Upload a screenshot/);
    await system(); await db.query("insert into storage.objects (bucket_id, name) values ('proofs', $1)", [path]);
    const proofs = () => value("select count(*)::int from storage.objects where bucket_id = 'proofs' and name = $1", [path]);
    await as(A); expect(await proofs()).toBe(0);
    await as(P); await db.query(send, [repost, path]); await refused("select public.request_payout(1)", [], /more than/);
    await as(A); expect(await proofs()).toBe(1); // the brand can see it once it's sent
    const decide = "select public.admin_decide_repost($1, $2, $3)", end = "select public.admin_start_refund($1, null, 'Done')";
    await as(ADMIN);
    await refused(end, [item], /Decide the waiting/); await refused(decide, [repost, "Rejected", ""], /reason/);
    await db.query(decide, [repost, "Joined", "Blurry"]);
    await as(P); await db.query(send, [repost, path]);
    await as(ADMIN); await db.query(decide, [repost, "Approved", ""]); await refused(decide, [repost, "Rejected", "x"], /already been decided/);
    await refused("select public.admin_delete_user($1)", [P], /./);
    const waiting = (await rows("select id from public.prospects where bonus_status = 'Pending' order by id")).map((x) => x.id);
    const bonuses = "select public.admin_decide_bonuses($1, $2)";
    await db.query(bonuses, [[waiting[0]], true]); await refused(bonuses, [[waiting[0]], true], /already been decided/); await db.query(bonuses, [[waiting[1]], false]);
    await as(P); expect(await value("select net from public.reposts")).toBe(480); // (500 + 100) less 20%
    await db.query("select public.save_bank_account($1, '058', 'GTBank', '0001234567', 'P')", [TOKEN]);
    await refused("select public.request_payout(481)", [], /more than/); await db.query("select public.request_payout(480)");
    await as(ADMIN); expect(await value(end, [item])).toMatchObject({ amount: 600 }); await refused(end, [item], /already ended/);
    await as(A); expect(await value("select status from public.repost_campaigns where id = $1", [id])).toBe("Ended"); expect(await value("select status from public.order_items where order_id = $1", [order])).toBe("Completed");
    await as(null); expect(await value("select public.repost_offer($1)", [code])).toBeNull(); expect(await value(click, [code, person(5)])).toBe("closed");
    await as(P); expect(await value("select net from public.reposts")).toBe(480);
  });

  it("gives unused repost places to someone else after 48 hours", async () => {
    const { id, repost } = await reposting();
    await system(); await db.query("update public.repost_campaigns set slots = 1 where id = $1", [id]);
    await db.query("insert into public.partners (owner_id, role, name, city, niche, contacts, views, base, status) values ($1, 'influencer', 'Boss', 'Lagos', 'Tech', 10, 5, 500, 'Approved')", [ADMIN]);
    await db.query("insert into public.reposters (user_id, name, channels, audience, status) values ($1, 'Boss', 'Status', 5, 'Approved')", [ADMIN]);
    await as(ADMIN); await refused(join, [id], /places/);
    await system(); await db.query("update public.reposts set joined_at = now() - interval '3 days' where id = $1", [repost]);
    await as(ADMIN); await db.query(join, [id]);
    await as(P); expect(await value("select status from public.reposts where id = $1", [repost])).toBe("Expired"); await refused(join, [id], /places/);
  });

  it("only lets admins change photos", async () => {
    const set = "select public.admin_set_partner_photo((select id from public.partners where demo limit 1), $1)";
    const put = "insert into storage.objects (bucket_id, name) values ('avatars', 'x/y.jpg')";
    await as(A); await refused(put, [], /row-level security/); await refused(set, ["x/y.jpg"], /Only admins/);
    await as(ADMIN); await refused(set, ["x/y.jpg"], /didn’t upload/); await db.query(put); await db.query(set, ["x/y.jpg"]);
    await as(null); expect(await value("select count(*)::int from public.partners where photo = 'x/y.jpg'")).toBe(1);
  });

  it("moderates chat and limits flooding", async () => {
    await as(A);
    for (let i = 0; i < 12; i++) await db.query("select public.post_message('general', $1)", [`m${i}`]);
    await refused("select public.post_message('general', 'x')", [], /too quickly/);
    const id = await value("select id from public.messages where user_id = $1 limit 1", [A]);
    await as(ADMIN); await db.query("select public.admin_set_hidden($1, true)", [id]); await db.query("select public.admin_set_muted('help', true)");
    await as(null); expect(await value("select count(*)::int from public.messages where id = $1", [id])).toBe(0);
    await as(P); await refused("select public.post_message('help', 'x')", [], /muted/);
  });

  it("lets guests chat within limits, without tags, links or members' names", async () => {
    const say = "select public.post_guest_message($1, $2, $3, $4)", g = "00000000-0000-4000-9000-000000000001";
    const nick = await value("select nick from public.profiles where id = $1", [P]);
    await as(null);
    await refused(say, ["general", g, nick, "hi"], /belongs to a member/); await refused(say, ["general", g, "Fire_Team", "hi"], /belongs to a member/);
    await refused(say, ["general", g, "Zed", `hi @${nick}`], /Sign in to tag/); await refused(say, ["general", g, "Zed", "see spam.com now"], /share links/);
    await refused(say, ["nowhere", g, "Zed", "hi"], /doesn’t exist/); await refused("select public.find_nicks('a')", [], /permission denied/);
    for (let i = 0; i < 6; i++) await db.query(say, ["general", g, "Zed", `Hello 🔥 ${i}`]);
    await refused(say, ["general", g, "Zed", "x"], /too quickly/);
    const id = await value("select id from public.messages where nick = 'Zed' and guest limit 1");
    await as(A); await refused("select public.admin_block_guest($1)", [id], /Only admins/);
    expect(await value("select public.find_nicks($1)", [(nick as string).slice(0, 2)])).toContain(nick);
    await db.query("select public.post_message('general', $1)", [`Hey @${nick} @${nick} @nobody`]);
    expect(await value("select count(*)::int from public.mentions")).toBe(0);
    await as(P); expect((await rows("select room, seen from public.mentions"))).toEqual([{ room: "general", seen: false }]);
    await db.query("select public.see_mentions('general')"); expect(await value("select seen from public.mentions")).toBe(true);
    await as(ADMIN); await db.query("select public.admin_block_guest($1)", [id]);
    await system(); await db.query("update private.guest_posts set created_at = now() - interval '1 hour'");
    await as(null); expect(await value("select count(*)::int from public.messages where nick = 'Zed' and guest")).toBe(0);
    await refused(say, ["general", g, "Zed", "back"], /can’t post right now/);
    // Others on the same network are only held for the first hour.
    const other = "00000000-0000-4000-9000-000000000002";
    await system(); await db.query("update private.guest_blocks set network = '\\x01'"); await db.query("select set_config('request.headers', '{\"x-forwarded-for\":\"203.0.113.9\"}', true)");
    await db.query("update private.guest_blocks set network = private.network()");
    await as(null); await refused(say, ["general", other, "Yan", "hi"], /can’t post right now/);
    await system(); await db.query("update private.guest_blocks set until = until - interval '2 hours'");
    await as(null); await db.query(say, ["general", other, "Yan", "hi"]); await refused(say, ["general", g, "Zed", "back"], /can’t post right now/);
  });

  it("only lets people listen to their own live updates", async () => {
    const can = async (who: string | null, topic: string) => {
      await system(); await db.query("select set_config('realtime.topic', $1, true)", [topic]);
      await db.query("insert into realtime.messages (topic, extension, event, payload, private) values ($1, 'broadcast', 'changed', '{}', true)", [topic]);
      await as(who);
      return (await value("select count(*)::int from realtime.messages where topic = $1", [topic]) as number) > 0;
    };
    expect([await can(null, "wof:public"), await can(null, "wof:admin"), await can(A, "wof:admin"), await can(ADMIN, "wof:admin"), await can(A, `wof:user:${A}`), await can(A, `wof:user:${P}`)])
      .toEqual([true, false, false, true, true, false]);
  });
});
