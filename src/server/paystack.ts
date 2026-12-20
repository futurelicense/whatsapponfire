/** Runs on the web server only: holds the Paystack secret key. Import it only from server functions and API routes. */
import { createHmac, timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const secret = () => process.env.PAYSTACK_SECRET_KEY ?? "";
const serverToken = () => process.env.PAYMENTS_SERVER_TOKEN ?? "";
const base = () => process.env.PAYSTACK_BASE_URL ?? "https://api.paystack.co";

export type PaymentMode = "off" | "test" | "live";
export function mode(): PaymentMode {
  if (!serverToken()) return "off";
  return secret().startsWith("sk_live_") ? "live" : secret().startsWith("sk_test_") ? "test" : "off";
}

/** Paystack answered and said no. Anything else (timeout, 5xx) means we don't know what happened. */
export class PaystackRefusal extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}
async function paystack(path: string, body?: unknown): Promise<any> {
  const response = await fetch(base() + path, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${secret()}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  const json = await response.json().catch(() => null);
  if (response.ok && json?.status) return json;
  if (response.status >= 400 && response.status < 500 && ![401, 408, 429].includes(response.status))
    throw new PaystackRefusal(json?.message ?? "Paystack refused the request", response.status);
  throw new Error(`Paystack ${response.status}: ${json?.message ?? "no answer"}`);
}

/** Supabase as this user, or with no user for the server_* functions. */
export const database = (accessToken?: string) =>
  createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: accessToken ? { headers: { Authorization: `Bearer ${accessToken}` } } : {},
  });
async function rpc<T>(db: ReturnType<typeof database>, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw error;
  return data as T;
}

/* ---------- Payments ---------- */

export const isReference = (value: unknown): value is string => typeof value === "string" && /^PAY-[A-Z0-9]{16}$/.test(value);

/** Ask Paystack what happened to a payment and record the answer. Never trusts the browser or a webhook body. */
export async function settle(reference: string): Promise<string> {
  let data: any;
  try {
    ({ data } = await paystack(`/transaction/verify/${reference}`));
  } catch (error) {
    if (!(error instanceof PaystackRefusal)) throw error;
    data = { status: "failed" }; // Paystack has no such transaction, so it was never paid.
  }
  if (data.reference && data.reference !== reference) throw new Error("Paystack answered about a different payment");
  return rpc<string>(database(), "server_settle", {
    p_token: serverToken(), p_reference: reference, p_status: data.status, p_kobo: data.amount ?? null, p_currency: data.currency ?? null, p_channel: data.channel ?? null,
  });
}

export async function start(accessToken: string, orderId: string, origin: string): Promise<{ paid: true } | { url: string }> {
  const db = database(accessToken);
  // An earlier attempt may have gone through without us hearing. Check before taking money again.
  const { data: earlier, error } = await db.from("payments").select("reference").eq("order_id", orderId).in("status", ["Pending", "Failed"]);
  if (error) throw error;
  for (const { reference } of earlier) if ((await settle(reference)) === "Paid") return { paid: true };
  const payment = await rpc<{ reference: string; amount: number; email: string }>(db, "start_payment", { p_order: orderId, p_mode: mode() });
  const { data } = await paystack("/transaction/initialize", {
    email: payment.email, amount: payment.amount * 100, currency: "NGN", reference: payment.reference, callback_url: `${origin}/payment`,
    metadata: { order_id: orderId, cancel_action: `${origin}/dashboard?order=${encodeURIComponent(orderId)}` },
  });
  return { url: data.authorization_url };
}

/* ---------- Refunds ---------- */

interface RefundJob { id: string; reference: string; payment: string; amount: number }
interface ProviderRefund { id: number; reference: string; status: string }
export interface RefundTarget { itemId?: string; payment?: string; refundId?: string; note?: string; retry?: boolean; bankCode?: string; accountNumber?: string }
const record = (id: string, status: string) => rpc<string>(database(), "server_record_refund", { p_token: serverToken(), p_refund: id, p_status: status });
async function lookUp(id: string): Promise<ProviderRefund | null> {
  const { data } = await paystack(`/refund?reference=${id}`);
  return data.find((r: ProviderRefund) => r.reference.toLowerCase() === id.toLowerCase()) ?? null;
}
/** One provider reference per attempt: repeating an ambiguous request cannot refund twice. */
async function send(job: RefundJob): Promise<{ status: string; reason?: string }> {
  try {
    const { data } = await paystack("/refund", { transaction: job.payment, amount: Math.round(job.amount * 100), reference: job.reference });
    return { status: await record(job.reference, data.status) };
  } catch (error) {
    if (!(error instanceof PaystackRefusal)) return { status: "Processing", reason: "Paystack didn’t answer. Use “Check with Paystack” in a minute." };
    if (error.status === 409) return { status: await record(job.reference, (await lookUp(job.reference))?.status ?? "pending") };
    return { status: await record(job.reference, "failed"), reason: error.message };
  }
}
export async function refund(accessToken: string, target: RefundTarget) {
  const db = database(accessToken);
  if (target.refundId) {
    let job = await rpc<RefundJob>(db, "admin_retry_refund", { p_refund: target.refundId });
    const known = await lookUp(job.reference);
    if (!known) return send(job); // A timed-out initial request may never have reached Paystack.
    const status = await record(job.reference, known.status);
    if (status === "Unknown" || status === "Refunded") return { status };
    if (known.status === "failed") {
      if (!target.retry) return { status, reason: "Paystack confirmed this attempt failed. Choose Retry refund to send a new attempt." };
      job = await rpc<RefundJob>(database(), "server_retry_failed_refund", { p_token: serverToken(), p_refund: job.id, p_previous: job.reference });
      return send(job);
    }
    if (known.status === "needs-attention") {
      if (!target.retry) return { status, reason: "Paystack needs the customer’s bank details. Choose Provide bank details to continue." };
      if (!/^\d{10}$/.test(target.accountNumber ?? "")) throw new PaystackRefusal("Enter the customer’s 10-digit account number.", 422);
      const bank = (await listBanks()).find((b) => b.code === target.bankCode);
      if (!bank?.id) throw new PaystackRefusal("Choose the customer’s bank from the list.", 422);
      // Reserve the recovery before money moves; a refund returned manually in the meantime stays closed.
      const preparing = await record(job.reference, "processing");
      if (preparing !== "Processing") return { status: preparing };
      try {
        const { data } = await paystack(`/refund/retry_with_customer_details/${known.id}`, {
          refund_account_details: { currency: "NGN", account_number: target.accountNumber, bank_id: String(bank.id) },
        });
        return { status: await record(job.reference, data.status) };
      } catch (error) {
        if (error instanceof PaystackRefusal) return { status: await record(job.reference, known.status), reason: error.message };
        return { status: preparing, reason: "Paystack didn’t answer. Check with Paystack before trying again." };
      }
    }
    return { status };
  }
  const job = await rpc<RefundJob | null>(db, "admin_start_refund", { p_item: target.itemId ?? null, p_payment: target.payment ?? null, p_note: target.note ?? "" });
  return job ? send(job) : { status: "nothing left to return" }; // A repost campaign that spent its whole budget.
}
async function refreshRefunds(payment: string) {
  for (const id of await rpc<string[]>(database(), "server_open_refunds", { p_token: serverToken(), p_payment: payment })) {
    const status = await lookUp(id);
    if (status) await record(id, status.status);
  }
}

/* ---------- Bank accounts ---------- */

export interface Bank { id: number; code: string; name: string }
let banks: { at: number; list: Bank[] } | undefined;
export async function listBanks(): Promise<Bank[]> {
  if (banks && Date.now() - banks.at < 86_400_000) return banks.list;
  const found = new Map<string, Bank>();
  let next: string | null = "";
  for (let page = 0; next !== null && page < 20; page++) {
    const answer: any = await paystack(`/bank?country=nigeria&currency=NGN&use_cursor=true&perPage=100${next ? `&next=${encodeURIComponent(next)}` : ""}`);
    for (const b of answer.data) if (b.active !== false && !b.is_deleted) found.set(b.code, { id: b.id, code: b.code, name: b.name });
    next = answer.meta?.next ?? null;
  }
  const list = [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
  banks = { at: Date.now(), list };
  return list;
}
/** Proves that a name came from the bank, so saving needn't look it up again. */
const proofOf = (user: string, code: string, number: string, name: string) => createHmac("sha256", serverToken()).update(JSON.stringify(["bank", user, code, number, name])).digest("hex");
export async function lookUpAccount(accessToken: string, code: string, number: string): Promise<{ name: string; proof: string }> {
  const user = await rpc<string>(database(accessToken), "start_bank_lookup", {});
  const { data } = await paystack(`/bank/resolve?account_number=${number}&bank_code=${encodeURIComponent(code)}`);
  return { name: data.account_name, proof: proofOf(user, code, number, data.account_name) };
}
export async function saveBank(accessToken: string, code: string, number: string, name: string, proof: string): Promise<void> {
  const db = database(accessToken);
  const { data: user } = await db.auth.getUser(accessToken);
  if (!user.user) throw Object.assign(new Error("Sign in to continue."), { code: "P0001" });
  const bank = (await listBanks()).find((b) => b.code === code);
  if (!bank) throw new PaystackRefusal("Choose a bank from the list.", 422);
  const expected = Buffer.from(proofOf(user.user.id, code, number, name)), given = Buffer.from(proof);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) throw new PaystackRefusal("Check the account again before saving.", 422);
  await rpc(db, "save_bank_account", { p_token: serverToken(), p_bank_code: code, p_bank_name: bank.name, p_number: number, p_account_name: name });
}

/* ---------- Payouts ---------- */

interface Outcome { status: string; reason?: string }
const recordTransfer = (reference: string, status: string, code?: string, note = "") =>
  rpc<string>(database(), "server_record_transfer", { p_token: serverToken(), p_reference: reference, p_status: status, p_code: code ?? null, p_note: note, p_test: mode() === "test" });
/** Null when Paystack has no such transfer. */
async function findTransfer(reference: string): Promise<{ status: string; transfer_code?: string } | null> {
  try {
    return (await paystack(`/transfer/verify/${reference}`)).data;
  } catch (error) {
    if (error instanceof PaystackRefusal) return null;
    throw error;
  }
}
/** Pays one approved request. Moves real money with a live key. The reference is accepted by Paystack only once. */
export async function payOut(accessToken: string, payout: string): Promise<Outcome> {
  const job = await rpc<{ reference: string; amount: number; bankCode: string; accountNumber: string; accountName: string }>(database(accessToken), "admin_start_transfer", { p_payout: payout });
  let recipient: string;
  try {
    ({ data: { recipient_code: recipient } } = await paystack("/transferrecipient", { type: "nuban", name: job.accountName, account_number: job.accountNumber, bank_code: job.bankCode, currency: "NGN" }));
  } catch (error) { // Nothing has been sent yet.
    const reason = error instanceof PaystackRefusal ? error.message : "We couldn’t reach Paystack. Nothing was sent.";
    return { status: await recordTransfer(job.reference, "missing", undefined, reason), reason };
  }
  try {
    const { data } = await paystack("/transfer", { source: "balance", amount: Math.round(job.amount * 100), recipient, reference: job.reference, reason: "WhatsAppOnFire payout", currency: "NGN" });
    return { status: await recordTransfer(job.reference, data.status, data.transfer_code) };
  } catch (error) {
    const unsure = { status: "Sending", reason: "Paystack didn’t answer. Use “Check with Paystack” in a minute." };
    if (!(error instanceof PaystackRefusal)) return unsure;
    try { // A refusal can also mean it already has this reference.
      const known = await findTransfer(job.reference);
      return { status: await recordTransfer(job.reference, known?.status ?? "missing", known?.transfer_code, error.message), reason: known ? undefined : error.message };
    } catch { return unsure; }
  }
}
export async function checkPayout(accessToken: string, payout: string): Promise<Outcome> {
  const { reference } = await rpc<{ reference: string }>(database(accessToken), "admin_open_transfer", { p_payout: payout });
  const known = await findTransfer(reference);
  return { status: await recordTransfer(reference, known?.status ?? "missing", known?.transfer_code, "Paystack has no record of this transfer, so nothing was sent."), reason: known ? undefined : "Paystack has no record of this transfer. You can pay it again." };
}
export async function confirmPayout(accessToken: string, payout: string, otp: string): Promise<Outcome> {
  const { reference, code } = await rpc<{ reference: string; code: string | null }>(database(accessToken), "admin_open_transfer", { p_payout: payout });
  if (!code) throw new PaystackRefusal("Paystack isn’t waiting for a code. Check the payout instead.", 422);
  const { data } = await paystack("/transfer/finalize_transfer", { transfer_code: code, otp });
  return { status: await recordTransfer(reference, data.status, code) };
}

/* ---------- Webhook ---------- */

export async function webhook(request: Request): Promise<Response> {
  const body = await request.text();
  const expected = Buffer.from(createHmac("sha512", secret()).update(body).digest("hex"));
  const given = Buffer.from(request.headers.get("x-paystack-signature") ?? "");
  if (mode() === "off" || expected.length !== given.length || !timingSafeEqual(expected, given)) return new Response("Bad signature", { status: 401 });
  const event = JSON.parse(body);
  // If any of this throws we answer 500 and Paystack sends the event again later.
  if (event.event === "charge.success" && isReference(event.data?.reference)) await settle(event.data.reference);
  else if (String(event.event).startsWith("refund.") && isReference(event.data?.transaction_reference)) await refreshRefunds(event.data.transaction_reference);
  else if (String(event.event).startsWith("transfer.") && /^wof-wdr-[a-z0-9]+-\d+$/.test(event.data?.reference)) {
    const known = await findTransfer(event.data.reference);
    if (known) await recordTransfer(event.data.reference, known.status, known.transfer_code);
  }
  return new Response("ok");
}
