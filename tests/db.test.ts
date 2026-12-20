// Runs against the real database inside transactions that are always rolled back.
// Skipped when .env.local has no database password.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const on = Boolean(process.env.SUPABASE_DB_PASSWORD);
const db = new pg.Client({ host: process.env.SUPABASE_DB_HOST, user: process.env.SUPABASE_DB_USER, password: process.env.SUPABASE_DB_PASSWORD, database: "postgres", port: 5432, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 25_000 });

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
const brief = { brand: "B", objective: "O", link: "https://x.test", phone: "0803 000 0000" };
const add = "select public.add_to_cart($1, $2)", pay = "select public.checkout('Biz', 'a@b.co', $1)";
const TOKEN = "test-token";
const settle = "select public.server_settle($1, $2, $3, $4, 'NGN', 'card')";
const application = { role: "influencer", name: "Zed", city: "Lagos", niche: "Tech", contacts: 900, views: 400, base: 1000 };

describe.skipIf(!on)("database", () => {
  let pending: string[] = [];
  beforeAll(async () => {
    await db.connect();
    // Cancel blocked SQL on the server before Vitest times out and queues more work on this connection.
    await db.query("set statement_timeout = '25s'; set lock_timeout = '10s'");
    const done = new Set((await rows("select version from supabase_migrations.schema_migrations")).map((r) => r.version));
    pending = readdirSync("supabase/migrations").filter((f) => f.endsWith(".sql") && !done.has(f.split("_")[0])).sort().map((f) => readFileSync(`supabase/migrations/${f}`, "utf8"));
  }, 30_000);
  afterAll(() => db.end());
  beforeEach(async () => {
    await db.query("begin");
    // Exercise pending schema changes inside each rolled-back transaction, without deploying them.
    for (const sql of pending) await db.query(sql);
    await user(A, "Ada Buyer"); await user(P, "Ada Partner"); await user(ADMIN, "FireTeam Boss");
    await db.query("update public.profiles set role = 'admin' where id = $1", [ADMIN]);
    await db.query("update public.settings set influencer_commission = 25, ugc_commission = 20, repost_commission = 20"); // Admins change the real ones.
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
  const sample = () => value("insert into public.partners (demo, house, role, name, city, niche, contacts, views, base, status) values (true, true, 'influencer', 'Sample', 'Lagos', 'Tech', 10, 5, 500, 'Approved') returning id");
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
    expect(fns).toHaveLength(48);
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

  it("flags overpayments, including fractional naira, for review and a refund", async () => {
    const { reference } = await booking(false);
    expect(await report(reference, "success", 100_001)).toBe("Review");
    expect(await statuses()).toEqual(["Awaiting payment"]);
    await as(ADMIN);
    expect(await value("select public.admin_start_refund(null, $1, '')", [reference])).toMatchObject({ amount: 1000.01 });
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

  it("allocates one reference for a failed refund retry and ignores stale attempt updates", async () => {
    const { item, reference } = await booking();
    await as(ADMIN);
    const job = await value("select public.admin_start_refund($1, null, '')", [item]) as { id: string; reference: string };
    await as(null);
    await refused("select public.server_retry_failed_refund('wrong', $1, $2)", [job.id, job.reference], /Not allowed/);
    await value("select public.server_record_refund($1, $2, 'failed')", [TOKEN, job.reference]);
    const retry = "select public.server_retry_failed_refund($1, $2, $3)";
    const next = await value(retry, [TOKEN, job.id, job.reference]) as { reference: string };
    expect(next.reference).toBe(`${job.reference}-2`);
    expect(await value(retry, [TOKEN, job.id, job.reference])).toMatchObject({ reference: next.reference });
    expect(await value("select public.server_open_refunds($1, $2)", [TOKEN, reference])).toBe(next.reference);
    expect(await value("select public.server_record_refund($1, $2, 'failed')", [TOKEN, job.reference])).toBe("Unknown");
    expect(await value("select public.server_record_refund($1, $2, 'processed')", [TOKEN, next.reference])).toBe("Refunded");
    await refused(retry, [TOKEN, job.id, next.reference], /already complete/);
  });

  it("marks a payout paid by hand only with a reference, then locks it", async () => {
    const { item } = await booking();
    await as(P); await db.query("select public.save_bank_account($1, '058', 'GTBank', '0001234567', 'ADA PARTNER')", [TOKEN]);
    await as(ADMIN); await db.query("select public.admin_set_item_status($1, 'Completed')", [item]);
    await as(P); await db.query("select public.request_payout(750)");
    await db.query("select public.save_bank_account($1, '044', 'Access', '9999999999', 'SOMEONE ELSE')", [TOKEN]);
    const set = "select public.admin_set_payout_status((select id from public.payouts), $1, $2)";
    await as(ADMIN);
    expect(await value("select account_number from public.payouts")).toBe("0001234567"); // as requested, not as edited since
    await refused(set, ["Paid", " "], /reference/);
    await db.query(set, ["Paid", "REF"]);
    await refused(set, ["Rejected", null], /can’t be changed/);
    await as(A); expect(await value("select count(*)::int from public.bank_accounts")).toBe(0);
  });

  it("sends a withdrawal through Paystack once, and tries again only when the last try is known to have failed", async () => {
    const { item } = await booking();
    await as(P); await db.query("select public.save_bank_account($1, '058', 'GTBank', '0001234567', 'ADA PARTNER')", [TOKEN]);
    await as(ADMIN); await db.query("select public.admin_set_item_status($1, 'Completed')", [item]);
    await as(P); await db.query("select public.request_payout(750)"); const id = await value("select id from public.payouts") as string;
    const begin = "select public.admin_start_transfer($1)", said = async (ref: string, status: string, token = TOKEN) => { await as(null); return value("select public.server_record_transfer($1, $2, $3, 'TRF_1', 'Low balance', false)", [token, ref, status]); };
    const payout = async () => { await as(ADMIN); return (await rows("select status, note, needs_otp, transfer_reference from public.payouts where id = $1", [id]))[0]; };
    await refused(begin, [id], /Only admins/);
    await as(ADMIN); const first = await value(begin, [id]) as { reference: string }; expect(first).toMatchObject({ reference: `wof-${id.toLowerCase()}-1`, amount: 750, bankCode: "058", accountNumber: "0001234567" });
    await refused(begin, [id], /already been dealt with/); for (const s of ["Rejected", "Paid", "Requested"]) await refused("select public.admin_set_payout_status($1, $2, 'X')", [id, s], /already sending/); await refused("select public.admin_delete_user($1)", [P], /money owed/);
    await as(null); await refused("select public.server_record_transfer('wrong', $1, 'success', null, '', false)", [first.reference], /Not allowed/);
    expect(await said(first.reference, "otp")).toBe("Sending"); expect((await payout()).needs_otp).toBe(true);
    // Never reached Paystack: the same reference again. Failed there: a new one.
    expect(await said(first.reference, "missing")).toBe("Requested"); expect((await payout()).note).toBe("Low balance"); expect((await value(begin, [id]) as { reference: string }).reference).toBe(first.reference);
    expect(await said(first.reference, "failed")).toBe("Requested"); await as(ADMIN); const second = await value(begin, [id]) as { reference: string }; expect(second.reference).toMatch(/-2$/);
    expect(await said(first.reference, "success")).toBe("Unknown"); expect(await said(second.reference, "pending")).toBe("Sending"); expect(await said(second.reference, "success")).toBe("Paid"); expect(await said(second.reference, "failed")).toBe("Paid");
    expect(await payout()).toMatchObject({ status: "Paid", transfer_reference: second.reference }); await refused(begin, [id], /already been dealt with/);
    await as(P); await refused("select public.request_payout(1)", [], /more than/); expect(await said(second.reference, "reversed")).toBe("Requested"); expect((await payout()).note).toMatch(/sent the money back/);
    await as(P); for (let i = 0; i < 15; i++) expect(await value("select public.start_bank_lookup()")).toBe(P); await refused("select public.start_bank_lookup()", [], /too many accounts/);
  });

  it("keeps brief files private to the buyer, the booked partner and admins", async () => {
    const path = `${A}/ad.pdf`, put = "insert into storage.objects (bucket_id, name) values ('briefs', $1)", sees = async (who: string | null) => { await as(who); return (await rows("select name from storage.objects where bucket_id = 'briefs' and name = $1", [path])).length; };
    await as(P); await db.query("select public.apply_as_partner($1)", [application]); const partner = await value("select id from public.partners where owner_id = $1", [P]); await as(ADMIN); await db.query("select public.admin_set_partner_status($1, 'Approved')", [partner]);
    const ad = { kind: "shoutout", partnerId: partner, format: "link" };
    await as(P); await refused(put, [path], /row-level security/);
    await as(A); await refused(add, [ad, { ...brief, phone: "" }], /contact number/); await refused(add, [ad, { ...brief, phone: "123" }], /valid brand contact/); await refused(add, [ad, { ...brief, file: path }], /didn’t upload/); await refused(add, [ad, { ...brief, file: `${P}/x.pdf` }], /didn’t upload/);
    await db.query(put, [path]); await db.query(add, [ad, { ...brief, file: path, fileName: "My ad.pdf" }]); const order = await value(pay, [1000]);
    expect([await sees(A), await sees(P), await sees(ADMIN), await sees(null)]).toEqual([1, 0, 1, 0]);
    await report(await start(order), "success", 100_000); expect(await sees(P)).toBe(1);
    await as(ADMIN); const item = await value("select id from public.order_items where order_id = $1", [order]); await db.query("select public.admin_update_brief($1, $2)", [item, { brand: "New", objective: "O", link: "https://x.test", phone: "08030000001" }]);
    expect(await value("select brief from public.order_items where id = $1", [item])).toMatchObject({ brand: "New", file: path, fileName: "My ad.pdf", phone: "2348030000001" });
  });

  it("lets a buyer take the last contacts even below the smallest order", async () => {
    const pool = await stock(60); await as(A); await refused(add, [contacts(pool, 49), brief], /no longer available/); await db.query(add, [contacts(pool, 55), brief]); await db.query(pay, [2750]);
    await refused(add, [contacts(pool, 4), brief], /no longer available/); await db.query(add, [contacts(pool, 5), brief]); await db.query(pay, [250]); await refused(add, [contacts(pool, 0), brief], /no longer available/);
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
    const partnerId = await sample(); await as(A);
    await db.query(add, [{ kind: "shoutout", partnerId, format: "link" }, brief]);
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
    await system(); await db.query("update public.order_items set held_at = now() - interval '2 hours'");
    await as(P); expect(await free()).toBe(101); const second = await value(pay, [3000]);
    await as(A); await refused("select public.start_payment($1, 'test')", [order], /Only 41/);
    // The first buyer's payment lands anyway, so the second gets what's left, and the rest as soon as there is more.
    expect(await report(late, "success", 300_000)).toBe("Paid");
    await as(A); expect(await value("select ready from public.contact_access")).toBe(60); expect(await free()).toBe(0);
    await system(); await db.query("update public.order_items set status = 'Confirmed' where order_id = $1", [second]);
    await as(P); expect(await value("select ready from public.contact_access")).toBe(41);
    const unready = await value("select id from public.order_items where order_id = $1", [second]); await refused("select public.copy_contacts($1)", [unready], /still being completed/);
    await as(ADMIN); await db.query("select public.admin_add_contacts($1, $2)", [pool, Array.from({ length: 30 }, (_, i) => `0805${String(i).padStart(7, "0")}`)]);
    await as(P); expect(await value("select ready from public.contact_access")).toBe(60); expect(await free()).toBe(11);
    await system(); expect(await value("select count(*)::int from (select phone from public.package_contacts where item_id is not null group by phone having count(*) > 1) x")).toBe(0);
  });

  it("sells the number of contacts an admin typed, and completes paid lists as numbers are loaded", async () => {
    const save = "select public.admin_save_contact_package($1, $2)", p = { city: "Jos", interest: "Typed", rateFile: 50, rateLink: 80, minOrder: 10, active: true };
    await as(ADMIN); await refused(save, [null, { ...p, available: -1 }], /between 0 and/);
    const pool = await value(save, [null, { ...p, available: 500 }]), left = async () => (await rows("select available, loaded from public.contact_stock() where package_id = $1", [pool]))[0];
    const load = (from: number, n: number) => db.query("select public.admin_add_contacts($1, $2)", [pool, Array.from({ length: n }, (_, i) => `0806${String(from + i).padStart(7, "0")}`)]);
    await load(0, 20); expect(await left()).toEqual({ available: 500, loaded: 20 });
    await as(A); await refused(add, [contacts(pool, 501), brief], /no longer available/); await db.query(add, [contacts(pool, 100), brief]); const order = await value(pay, [5000]); expect(await left()).toEqual({ available: 400, loaded: 20 });
    expect(await report(await start(order), "success", 500_000)).toBe("Paid"); await as(A); expect(await value("select ready from public.contact_access")).toBe(20);
    const item = await value("select id from public.order_items where order_id = $1", [order]); await refused("select public.copy_contacts($1)", [item], /still being completed/);
    await as(ADMIN); await load(20, 90); expect(await left()).toEqual({ available: 400, loaded: 10 }); // Buyers first.
    await db.query(save, [pool, { ...p, minOrder: 5 }]); expect(await left()).toEqual({ available: 400, loaded: 10 }); await db.query(save, [pool, { ...p, available: 10 }]); expect(await left()).toEqual({ available: 10, loaded: 10 });
    await db.query("select public.admin_remove_contact($1)", ["08060000105"]); expect(await left()).toEqual({ available: 9, loaded: 9 }); await load(200, 30); expect(await left()).toEqual({ available: 39, loaded: 39 });
    await db.query("select public.admin_clear_contacts($1)", [pool]); expect(await left()).toEqual({ available: 0, loaded: 0 });
    await as(A); expect(await value("select public.copy_contacts($1)", [item])).toHaveLength(100);
  });

  it("charges an influencer's own photo and video rates, or the usual extra when not set", async () => {
    const save = "select public.admin_save_partner($1, $2)", p = { role: "influencer", name: "Own Rates", city: "Lagos", niche: "Tech", contacts: 900, views: 400, base: 1000 };
    await as(ADMIN); const id = await value(save, [null, { ...p, photoRate: 1700, videoRate: 2600 }]); await refused(save, [id, { ...p, photoRate: 5, videoRate: 2600 }], /at least ₦100/);
    await as(A); for (const format of ["link", "photo", "video"]) await db.query(add, [{ kind: "shoutout", partnerId: id, format }, brief]); await db.query(pay, [5300]);
    await system(); await db.query("update public.settings set photo_extra = 700"); await as(ADMIN); await db.query(save, [id, p]);
    await as(A); await db.query(add, [{ kind: "shoutout", partnerId: id, format: "photo" }, brief]); await db.query(pay, [1700]);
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
    const set = `select public.admin_set_partner_photo('${await sample()}', $1)`;
    const put = "insert into storage.objects (bucket_id, name) values ('avatars', 'x/y.jpg')";
    await as(A); await refused(put, [], /row-level security/); await refused(set, ["x/y.jpg"], /Only admins/);
    await as(ADMIN); await refused(set, ["x/y.jpg"], /didn’t upload/); await db.query(put); await db.query(set, ["x/y.jpg"]);
    await as(null); expect(await value("select count(*)::int from public.partners where photo = 'x/y.jpg'")).toBe(1);
  });

  /** P is a WhatsApper in an open round (pot ₦1,000, ₦500 each, orders from ₦1,000). */
  const round = { name: "Test round", pot: 1000, reward: 500, minOrder: 1000, endsAt: "" };
  const save = "select public.admin_save_round($1, $2)", decideRef = "select public.admin_decide_referrals($1, $2, $3)", board = "select public.whatsapper_board()";
  const friend = (n: number) => `00000000-0000-4000-8000-00000000010${n}`;
  async function whatsapper() {
    await system(); await db.query("update public.affiliate_rounds set closed_at = now() where closed_at is null"); // Only inside this rolled-back test.
    await as(P); await db.query("select public.join_whatsappers()"); await db.query("select public.join_whatsappers()");
    const code = await value("select code from public.whatsappers");
    await as(ADMIN); const id = await value(save, [null, round]);
    return { code, id };
  }
  const invite = async (n: number, ref: unknown, mobile = `0809000000${n}`) => { await system(); await db.query("insert into auth.users (id, email, raw_user_meta_data, aud, role) values ($1, $2, $3, 'authenticated', 'authenticated')", [friend(n), `friend${n}@example.invalid`, { name: `Friend ${n}`, mobile, state: "Lagos", ref }]); return friend(n); };
  /** This person buys a Fire package priced at the given amount. */
  async function buys(who: string, price: number, mode = "live") {
    await system(); await db.query("update public.packages set price = $1 where id = 'spark'", [price]);
    await as(who); await db.query(add, [{ kind: "fire", packageId: "spark" }, brief]); const order = await value(pay, [price]);
    const { reference } = await value("select public.start_payment($1, $2)", [order, mode]) as { reference: string };
    expect(await report(reference, "success", price * 100)).toBe("Paid");
    return { order, reference };
  }
  const referrals = async () => { await as(P); return rows("select status, reward, via from public.referrals order by joined_at, qualified_at nulls last, id"); };

  it("counts a referral on the first real order, never on sign-up, and never past the pot", async () => {
    const { code, id } = await whatsapper();
    await as(ADMIN); await refused(save, [null, round], /Close the open round/); await refused(save, [id, { ...round, pot: 900 }], /only go up/);
    await as(A); await refused(save, [null, round], /Only admins/); await refused("select * from private.whatsapper_clicks", [], /permission denied/);
    const track = "select public.track_invite($1, $2)";
    await as(null); for (const n of [1, 1, 2]) expect(await value(track, [code, person(n)])).toBe("clicked"); expect(await value(track, ["nope", person(1)])).toBe("closed");
    expect(await value("select public.whatsapper_invite($1)", [code])).toHaveProperty("nick");
    await as(P); expect(await value(track, [code, person(3)])).toBe("own"); expect(await value("select clicks from public.whatsappers")).toBe(2);
    const one = await invite(1, code), two = await invite(2, code), three = await invite(3, code); await invite(4, "no-such-code");
    expect(await referrals()).toHaveLength(3); expect((await referrals()).every((r) => r.status === "Signed up" && r.reward === 0)).toBe(true);
    await as(P); expect(await rows("select * from public.referral_details")).toHaveLength(0); expect(await rows("select * from public.affiliate_rounds")).toHaveLength(0);
    await buys(one, 900); expect((await referrals()).filter((r) => r.status === "Pending")).toHaveLength(0); // too small
    await buys(one, 1000); await buys(one, 1000); expect((await referrals()).filter((r) => r.status === "Pending")).toEqual([{ status: "Pending", reward: 500, via: "order" }]); // once only
    await buys(two, 2000); await buys(three, 5000); // the pot is empty by now
    expect((await referrals()).filter((r) => r.status === "Pending")).toHaveLength(2);
    await as(null); expect(await value(board)).toMatchObject({ round: { pot: 1000, left: 0, open: true }, leaders: [] }); // nothing shown until approved
    // Raising the pot lets the third person count on their next order.
    await as(ADMIN); await db.query(save, [id, { ...round, pot: 1500 }]); await buys(three, 1000);
    expect((await referrals()).filter((r) => r.status === "Pending")).toHaveLength(3);
    await as(ADMIN); await refused("select public.admin_delete_user($1)", [P], /waiting for a decision/);
    await db.query("select public.admin_close_round($1)", [id]); await refused(save, [id, { ...round, pot: 9000 }], /has ended/);
    const late = await invite(5, code); await buys(late, 5000); expect((await referrals()).filter((r) => r.status === "Pending")).toHaveLength(3);
    await as(null); expect(await value(board)).toMatchObject({ round: { open: false } });
  });

  it("keeps referral money in its own wallet, with a minimum, and undoes refunded orders", async () => {
    const { code } = await whatsapper();
    await system(); await db.query("update public.settings set affiliate_min_withdrawal = 500");
    const one = await invite(1, code), two = await invite(2, code, "08012345678"); // two has P's own number
    const first = await buys(one, 1000), second = await buys(two, 1000, "test");
    await as(ADMIN);
    const all = await rows("select r.id, d.flag, d.user_id from public.referrals r join public.referral_details d on d.referral_id = r.id where r.status = 'Pending'");
    expect(all.find((x) => x.user_id === one).flag).toBe(""); expect(all.find((x) => x.user_id === two).flag).toMatch(/Test payment · Same phone as the referrer/);
    const ids = { one: all.find((x) => x.user_id === one).id, two: all.find((x) => x.user_id === two).id };
    // Refunded before a decision: the reward returns to the pot.
    const refund = async (order: unknown) => { await as(ADMIN); const item = await value("select id from public.order_items where order_id = $1", [order]); return value("select public.admin_start_refund($1, null, '')", [item]); };
    await refund(second.order); expect(await value("select status from public.referrals where id = $1", [ids.two])).toBe("Signed up"); expect(await value(board)).toMatchObject({ round: { left: 500 } });
    await as(P); await refused(decideRef, [[ids.one], true, ""], /Only admins/);
    await as(ADMIN); await refused(decideRef, [[ids.one], false, " "], /reason/); await db.query(decideRef, [[ids.one], true, ""]); await refused(decideRef, [[ids.one], true, ""], /already been decided/);
    await as(null); expect(await value(board)).toMatchObject({ leaders: [{ id: P, count: 1, earned: 500, total: 1 }], paidOut: 0 });
    const cash = "select public.request_payout($1, 'whatsappers')";
    await as(P); await db.query("select public.save_bank_account($1, '058', 'GTBank', '0001234567', 'P')", [TOKEN]);
    await refused(cash, [499], /smallest WhatsAppers withdrawal is ₦500/); await refused(cash, [501], /more than/); await refused("select public.request_payout(1)", [], /more than/); // not partner money
    await db.query(cash, [500]); await refused(cash, [500], /more than/);
    // Refunded after approval: marked, and it can't be taken back while a withdrawal holds it.
    await refund(first.order); expect(await value("select flag from public.referral_details where referral_id = $1", [ids.one])).toBe("The order was refunded");
    const reverse = "select public.admin_reverse_referral($1, 'Refunded')"; await refused(reverse, [ids.one], /Reject their payout first/);
    const wdr = await value("select id from public.payouts where source = 'whatsappers' and user_id = $1", [P]), set = "select public.admin_set_payout_status($1, $2, $3)";
    await db.query(set, [wdr, "Rejected", null]); await db.query(set, [wdr, "Requested", null]); await db.query(set, [wdr, "Rejected", null]);
    await db.query(reverse, [ids.one]); await refused(set, [wdr, "Requested", null], /no longer have enough/);
    await as(P); await refused(cash, [500], /more than/); await as(null); expect(await value(board)).toMatchObject({ leaders: [] });
  });

  it("counts an approved repost, and shows a paid cash-out publicly", async () => {
    const { code } = await whatsapper(); // P refers a friend who becomes a reposter for A's campaign
    const one = await invite(1, code);
    await as(one); await db.query("select public.apply_as_partner($1)", [application]);
    await as(ADMIN); await db.query("select public.admin_set_partner_status((select id from public.partners where owner_id = $1), 'Approved')", [one]);
    await as(one); await db.query("select public.apply_as_reposter('Status', 400)"); await as(ADMIN); await db.query("select public.admin_set_reposter_status($1, 'Approved')", [one]);
    await as(A); const order = await value(create, [campaign, 1200]), id = await value("select id from public.repost_campaigns"); await report(await start(order), "success", 120_000);
    await as(ADMIN); await db.query("select public.admin_launch_campaign($1)", [id]);
    await as(one); await db.query(join, [id]); const repost = await value("select id from public.reposts"), shot = `${one}/s.jpg`;
    await system(); await db.query("insert into storage.objects (bucket_id, name) values ('proofs', $1)", [shot]);
    await as(one); await db.query("select public.submit_repost_proof($1, $2, 30, '')", [repost, shot]);
    expect((await referrals())[0].status).toBe("Signed up");
    await as(ADMIN); await db.query("select public.admin_decide_repost($1, 'Approved', '')", [repost]);
    expect((await referrals())[0]).toEqual({ status: "Pending", reward: 500, via: "repost" });
    await system(); await db.query("update public.settings set affiliate_min_withdrawal = 100");
    await as(ADMIN); await db.query(decideRef, [await (async () => [await value("select id from public.referrals where status = 'Pending' and referrer_id = $1", [P])])(), true, ""]);
    await as(P); await db.query("select public.save_bank_account($1, '058', 'GTBank', '0001234567', 'P')", [TOKEN]); await db.query("select public.request_payout(300, 'whatsappers')");
    const wdr = await value("select id from public.payouts"); await as(null); expect((await value(board) as { recent: unknown[] }).recent).toEqual([]);
    await as(ADMIN); for (const st of ["Approved", "Paid"]) await db.query("select public.admin_set_payout_status($1, $2, 'T1')", [wdr, st]);
    await as(null); expect(await value(board)).toMatchObject({ paidOut: 300, recent: [{ amount: 300 }] });
  });

  it("lets members change only their own picture", async () => {
    const put = "insert into storage.objects (bucket_id, name) values ('avatars', $1)", set = "select public.set_my_photo($1)";
    await as(A); await refused(put, [`${P}/x.jpg`], /row-level security/); await refused(set, [`${P}/x.jpg`], /didn’t upload/); await refused(set, [`${A}/x.jpg`], /didn’t upload/);
    await db.query(put, [`${A}/x.jpg`]); await db.query(set, [`${A}/x.jpg`]);
    await as(null); await refused(put, [`${A}/y.jpg`], /row-level security|permission denied/); expect(await rows("select * from public.member_photos($1)", [[A]])).toEqual([]); // hasn't chatted
    await as(A); await db.query("select public.post_message('general', 'hi')"); await as(null); expect(await rows("select photo from public.member_photos($1)", [[A, P]])).toEqual([{ photo: `${A}/x.jpg` }]);
    await as(A); await db.query(put, [`${A}/0.jpg`]); for (let i = 1; i < 9; i++) await db.query(put, [`${A}/${i}.jpg`]); await refused(put, [`${A}/10.jpg`], /row-level security/);
    await as(ADMIN); await db.query("select public.admin_remove_user_photo($1)", [A]); await as(A); expect(await value("select photo from public.profiles")).toBeNull();
  });

  describe("quests", () => {
    const base = { kind: "orders", title: "Sell 2 cakes", brand: "Cake Co", brief: "Find people who want cake.", offer: "Fresh cakes, delivered in Lagos.", reward: 1000, target: 2, bonus: 500, weeks: 1, places: 1, endsAt: new Date(Date.now() + 9 * 864e5).toISOString() };
    const save = "select public.admin_save_quest($1, $2)", status = "select public.admin_set_quest_status($1, $2)", signUp = "select public.quest_sign_up($1, $2, $3, $4, $5, $6, $7)", decide = "select public.admin_decide_quest_results($1, $2, $3)", takeUp = "select public.join_quest($1)";
    const v = (n: number) => `00000000-0000-4000-9000-0000000001${String(n).padStart(2, "0")}`;
    const buy = async (code: unknown, n: number, time: unknown = null, mobile = `0701000000${n}`) => { await as(null); await db.query(signUp, [code, v(n), `Cust ${n}`, mobile, "A cake", time, true]); };
    const wallet = async () => { await system(); return Number(await value("select private.whatsapper_balance($1)", [P])); };
    const results = async () => { await as(ADMIN); return rows("select r.id, r.status, r.bonus, r.starts_at, c.flag from public.quest_results r join public.quest_customers c on c.result_id = r.id join public.quest_entries e on e.id = r.entry_id where e.user_id = $1 order by c.name", [P]); };
    /** A live quest that P has taken. */
    async function quest(over = {}, times: string[] = []) {
      await as(ADMIN); const id = await value(save, [null, { ...base, ...over }]);
      if (times.length) await db.query("select public.admin_add_quest_times($1, $2, 1)", [id, times]);
      await db.query(status, [id, "Live"]); await as(P); await db.query(takeUp, [id]);
      return { id, code: await value("select code from public.quest_entries where quest_id = $1", [id]), entry: await value("select id from public.quest_entries where quest_id = $1", [id]) };
    }

    it("runs sign-up and member quests without booking times, and hands over the brand's link only after the details", async () => {
      await as(ADMIN); await refused(save, [null, { ...base, kind: "signups", link: "javascript:1" }], /http/); await refused(save, [null, { ...base, kind: "followers" }], /Check the details/);
      for (const [kind, link] of [["signups", "https://brand.test/join"], ["members", ""]]) {
        const { id, code } = await quest({ kind, link, title: `Get ${kind}`, target: 1 });
        await as(ADMIN); await refused("select public.admin_add_quest_times($1, $2, 1)", [id, [new Date(Date.now() + 864e5).toISOString()]], /doesn’t take bookings/);
        await as(null); const offer = await value("select public.quest_offer($1)", [code]); expect(offer).toMatchObject({ kind, times: [] }); expect(offer).not.toHaveProperty("link");
        expect(await value(signUp, [code, v(1), "Cy", "07010000001", "", null, true])).toBe(link); expect(await value("select public.quest_offer($1)", [code])).toBeNull();
        await as(ADMIN); await db.query(decide, [[await value("select r.id from public.quest_results r join public.quest_entries e on e.id = r.entry_id where e.quest_id = $1", [id])], "Approved", ""]);
      }
      expect(await wallet()).toBe(2 * 1500);
    });

    it("pays per confirmed order plus a bonus at the target, and keeps customers private", async () => {
      await as(A); await refused(save, [null, base], /Only admins/);
      await as(ADMIN); const draft = await value(save, [null, base]); await refused(save, [null, { ...base, places: 1000, reward: 1000000 }], /Check the details/);
      await as(null); expect(await rows("select id from public.quests where id = $1", [draft])).toHaveLength(0);
      await as(P); await refused(takeUp, [draft], /has ended/);
      const { id, code, entry } = await quest();
      await as(A); await refused(takeUp, [id], /places on this quest are taken/); expect(await rows("select * from public.quest_entries where quest_id = $1", [id])).toHaveLength(0);
      await as(ADMIN); await refused(save, [id, { ...base, reward: 1 }], /can’t change/); await refused("select public.admin_delete_quest($1)", [id], /End it instead/);
      await as(null); expect(await value("select public.quest_offer($1)", [code])).toMatchObject({ brand: "Cake Co", times: [] }); for (const n of [1, 1]) expect(await value("select public.track_quest($1, $2)", [code, v(n)])).toBe("clicked");
      await refused(signUp, [code, v(1), "Cy", "0701", "cake", null, true], /valid phone/); await refused(signUp, [code, v(1), "Cy", "07010000001", "cake", null, false], /Tick the box/); await refused(signUp, [code, v(1), "Cy", "07010000001", " ", null, true], /like to order/);
      await as(P); expect(await value("select public.track_quest($1, $2)", [code, v(1)])).toBe("own"); await refused(signUp, [code, v(1), "Cy", "07010000001", "x", null, true], /own quest link/);
      await buy(code, 1); await buy(code, 2, null, "08012345678");
      await as(null); await refused(signUp, [code, v(3), "Cy", "07010000003", "x", null, true], /has ended/); expect(await value("select public.quest_offer($1)", [code])).toBeNull(); // both places to earn are in use
      await as(P); expect(await rows("select clicks from public.quest_entries where id = $1", [entry])).toEqual([{ clicks: 1 }]); expect(await rows("select status from public.quest_results")).toHaveLength(2); expect(await rows("select name from public.quest_customers")).toHaveLength(0); await refused("select public.leave_quest($1)", [entry], /can’t leave/);
      const [one, two] = await results(); expect([one.flag, two.flag]).toEqual(["", "WhatsApper’s own number"]); expect(await wallet()).toBe(0);
      await as(ADMIN); await refused("select public.admin_delete_user($1)", [P], /quest results waiting/); await refused(decide, [[one.id], "Rejected", ""], /reason/);
      await db.query(decide, [[one.id], "Approved", ""]); expect(await wallet()).toBe(1000);
      await as(ADMIN); await refused(decide, [[one.id], "Approved", ""], /already been decided/); await db.query(decide, [[two.id], "Approved", ""]); expect(await wallet()).toBe(2500);
      // Taking one back takes the bonus too, unless the money has gone.
      await system(); await db.query("update public.settings set affiliate_min_withdrawal = 500"); await as(P); await db.query("select public.save_bank_account($1, '058', 'GTBank', '0001234567', 'P')", [TOKEN]); await db.query("select public.request_payout(2000, 'whatsappers')");
      await as(ADMIN); await refused(decide, [[one.id], "Rejected", "Refunded"], /already withdrawn/); await db.query("select public.admin_set_payout_status((select id from public.payouts where user_id = $1), 'Rejected')", [P]);
      await db.query(decide, [[one.id], "Rejected", "Refunded"]); expect(await wallet()).toBe(1000);
      await buy(code, 3); const third = (await results())[2]; await as(ADMIN); await db.query(decide, [[third.id], "Approved", ""]); expect(await wallet()).toBe(2500);
      await as(ADMIN); await db.query(status, [id, "Ended"]); await refused(status, [id, "Live"], /can’t change to that/); await as(null); expect(await value("select public.track_quest($1, $2)", [code, v(5)])).toBe("closed");
    });

    it("books each time once, moves bookings, and pays only after they happen", async () => {
      const at = [2, 3].map((d) => new Date(Date.now() + d * 864e5).toISOString());
      await as(ADMIN); const bare = await value(save, [null, { ...base, kind: "bookings" }]); await refused(status, [bare, "Live"], /Add times/);
      const { id, code } = await quest({ kind: "bookings" }, at);
      await as(null); const { times } = await value("select public.quest_offer($1)", [code]) as { times: { id: string }[] }; expect(times).toHaveLength(2);
      await refused(signUp, [code, v(1), "Cy", "07010000001", "", null, true], /just been taken/);
      await buy(code, 1, times[0]!.id); await as(null); await refused(signUp, [code, v(2), "Cy", "07010000002", "", times[0]!.id, true], /just been taken/);
      const [b] = await results(); await as(ADMIN); await refused(decide, [[b.id], "Approved", ""], /hasn’t happened/); await refused("select public.admin_remove_quest_time($1)", [times[0]!.id], /has booked/);
      await db.query("select public.admin_move_booking($1, $2)", [b.id, times[1]!.id]); await db.query("select public.admin_remove_quest_time($1)", [times[0]!.id]); await refused("select public.admin_move_booking($1, $2)", [b.id, times[1]!.id], /isn’t free/);
      await as(A); await refused("select public.admin_move_booking($1, $2)", [b.id, times[1]!.id], /Only admins/); expect(await rows("select * from public.quest_times")).toHaveLength(0);
      await system(); await db.query("update public.quest_results set starts_at = now() - interval '1 hour' where id = $1", [b.id]);
      await as(ADMIN); await refused(decide, [[b.id], "Attended", ""], /already been decided/); await db.query(decide, [[b.id], "Approved", ""]); expect(await wallet()).toBe(1000); expect(id).toBeTruthy();
    });

    it("keeps a deal link open until the target closes, and restarts weekly targets", async () => {
      const soon = [1, 2, 3].map((d) => new Date(Date.now() + d * 864e5).toISOString());
      const { code } = await quest({ kind: "deals", target: 1, bonus: 0 }, soon);
      await as(null); const { times } = await value("select public.quest_offer($1)", [code]) as { times: { id: string }[] };
      await buy(code, 1, times[0]!.id); await buy(code, 2, times[1]!.id);
      await system(); await db.query("update public.quest_results set starts_at = now() - interval '1 hour'"); const [one, two] = await results();
      await as(ADMIN); await db.query(decide, [[one.id, two.id], "Attended", ""]); expect(await wallet()).toBe(0);
      await as(null); expect(await value("select public.quest_offer($1)", [code])).not.toBeNull();
      await as(ADMIN); await db.query(decide, [[one.id], "Approved", ""]); expect(await wallet()).toBe(1000); await as(null); expect(await value("select public.quest_offer($1)", [code])).toBeNull();

      const weekly = await quest({ target: 1, weeks: 2 }); await buy(weekly.code, 3); await as(null); expect(await value("select public.quest_offer($1)", [weekly.code])).toBeNull();
      await system(); await db.query("update public.quest_entries set joined_at = now() - interval '8 days' where id = $1", [weekly.entry]); await buy(weekly.code, 4);
      await as(ADMIN); await db.query(decide, [(await rows("select id from public.quest_results where entry_id = $1", [weekly.entry])).map((r) => r.id), "Approved", ""]); expect(await wallet()).toBe(1000 + 2 * 1500);
      await system(); await db.query("update public.quest_entries set joined_at = now() - interval '15 days' where id = $1", [weekly.entry]); await as(null); expect(await value("select public.quest_offer($1)", [weekly.code])).toBeNull();
      const spare = await quest({ title: "Nobody came" }); await as(P); await db.query("select public.leave_quest($1)", [spare.entry]); await as(ADMIN); expect(await value("select joined from public.quests where id = $1", [spare.id])).toBe(0); await db.query("select public.admin_delete_quest($1)", [spare.id]);
    });
  });

  it("sends a live update for every table the app reads", async () => {
    const store = readFileSync("src/lib/store.ts", "utf8"), list = (name: string) => [...store.match(new RegExp(`const ${name}: Table\\[\\] = \\[([^\\]]+)\\]`))![1]!.matchAll(/"(\w+)"/g)].map((m) => m[1]!);
    await system(); const pinged = new Set((await rows("select distinct c.relname t from pg_trigger g join pg_class c on c.oid = g.tgrelid where g.tgname = 'ping' and g.tgenabled <> 'D'")).map((x) => x.t));
    expect([...list("PUBLIC"), ...list("PRIVATE")].filter((t) => t !== "whatsapper_board" && !pinged.has(t))).toEqual([]);
  });

  it("counts each visitor who confirms their age once, for admins only", async () => {
    const total = async () => Number(await value("select coalesce(sum(visitors), 0) from public.visitor_days")), v = "00000000-0000-4000-9000-0000000000aa";
    await as(ADMIN); const before = await total();
    await as(null); await db.query("select public.confirm_age($1)", [v]); await db.query("select public.confirm_age($1)", [v]); await db.query("select public.confirm_age(null)");
    await refused("select * from public.visitor_days", [], /permission denied/);
    await as(A); expect(await total()).toBe(0); await refused("insert into public.visitor_days values ('2020-01-01', 9)", [], /permission denied/);
    await as(ADMIN); expect(await total()).toBe(before + 1);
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
