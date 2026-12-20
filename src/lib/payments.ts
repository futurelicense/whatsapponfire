/** The browser's side of payments. Handlers run on the web server; their bodies are not sent to browsers. */
import { createServerFn } from "@tanstack/react-start";
import { getRequestHeader } from "@tanstack/react-start/server";
import { checkPayout, confirmPayout, isReference, listBanks, lookUpAccount, mode, payOut, PaystackRefusal, refund, saveBank, settle, start, type RefundTarget } from "@/server/paystack";
import { UserError } from "./api";
import { reload, type Table } from "./store";
import { supabase } from "./supabase";

type Answer<T> = { ok: true; data: T } | { ok: false; message: string };
/** Turns expected refusals into messages for the user. Everything else is logged and kept vague. */
async function answer<T>(work: () => Promise<T>): Promise<Answer<T>> {
  if (mode() === "off") return { ok: false, message: "Payments aren’t switched on yet." };
  try {
    return { ok: true, data: await work() };
  } catch (error) {
    if ((error as { code?: string }).code === "P0001" || error instanceof PaystackRefusal) return { ok: false, message: (error as Error).message };
    console.error("Payment request failed:", error);
    return { ok: false, message: "We couldn’t reach the payment service. Try again in a moment." };
  }
}
function text(input: unknown, ...keys: string[]): Record<string, string> {
  const source = (input ?? {}) as Record<string, unknown>;
  return Object.fromEntries(keys.map((k) => {
    const value = source[k];
    if (typeof value !== "string" || value.length > 5000) throw new Error(`Bad ${k}`);
    return [k, value];
  }));
}

export const getPaymentMode = createServerFn({ method: "GET" }).handler(async () => mode());

const startFn = createServerFn({ method: "POST" })
  .validator((d: { accessToken: string; orderId: string }) => text(d, "accessToken", "orderId") as typeof d)
  .handler(({ data }) => answer(() => {
    const origin = process.env.SITE_URL ?? getRequestHeader("origin");
    if (!origin) throw new Error("No SITE_URL or Origin header");
    return start(data.accessToken, data.orderId, origin.replace(/\/$/, ""));
  }));
const confirmFn = createServerFn({ method: "POST" })
  .validator((d: { reference: string }) => text(d, "reference") as typeof d)
  .handler(({ data }) => answer(async () => (isReference(data.reference) ? settle(data.reference) : "Unknown")));
const refundFn = createServerFn({ method: "POST" })
  .validator((d: { accessToken: string; itemId: string; payment: string; refundId: string; note: string; retry: string; bankCode: string; accountNumber: string }) => text(d, "accessToken", "itemId", "payment", "refundId", "note", "retry", "bankCode", "accountNumber") as typeof d)
  .handler(({ data }) => answer(() => refund(data.accessToken, { itemId: data.itemId || undefined, payment: data.payment || undefined, refundId: data.refundId || undefined, note: data.note, retry: data.retry === "yes", bankCode: data.bankCode, accountNumber: data.accountNumber })));
const banksFn = createServerFn({ method: "GET" }).handler(() => answer(listBanks));
const lookUpFn = createServerFn({ method: "POST" })
  .validator((d: { accessToken: string; code: string; number: string }) => text(d, "accessToken", "code", "number") as typeof d)
  .handler(({ data }) => answer(async () => {
    if (!/^\d{10}$/.test(data.number)) throw new PaystackRefusal("Enter a 10-digit account number.", 422);
    return lookUpAccount(data.accessToken, data.code, data.number);
  }));
const saveBankFn = createServerFn({ method: "POST" })
  .validator((d: { accessToken: string; code: string; number: string; name: string; proof: string }) => text(d, "accessToken", "code", "number", "name", "proof") as typeof d)
  .handler(({ data }) => answer(() => saveBank(data.accessToken, data.code, data.number, data.name, data.proof)));
const payoutFn = createServerFn({ method: "POST" })
  .validator((d: { accessToken: string; payout: string; step: string; otp: string }) => text(d, "accessToken", "payout", "step", "otp") as typeof d)
  .handler(({ data }) => answer(() => (data.step === "pay" ? payOut(data.accessToken, data.payout) : data.step === "confirm" ? confirmPayout(data.accessToken, data.payout, data.otp) : checkPayout(data.accessToken, data.payout))));

async function accessToken(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw new UserError("Sign in to continue.");
  return data.session.access_token;
}
async function unwrap<T>(result: Promise<Answer<T>>, changes: Table[]): Promise<T> {
  const value = await result;
  if (changes.length) await reload(changes).catch(() => {});
  if (!value.ok) throw new UserError(value.message);
  return value.data;
}

/** Sends the buyer to Paystack. Resolves to true if it turned out to be paid already. */
export async function payForOrder(orderId: string): Promise<boolean> {
  const result = await unwrap(startFn({ data: { accessToken: await accessToken(), orderId } }), ["orders", "order_items", "payments"]);
  if ("paid" in result) return true;
  window.location.assign(result.url);
  return false;
}
export const confirmPayment = (reference: string) => unwrap(confirmFn({ data: { reference } }), ["orders", "order_items", "payments"]);
export const fetchBanks = () => unwrap(banksFn(), []);
export const lookUpBankAccount = async (code: string, number: string) => unwrap(lookUpFn({ data: { accessToken: await accessToken(), code, number } }), []);
export const saveBankAccount = async (code: string, number: string, name: string, proof: string) => unwrap(saveBankFn({ data: { accessToken: await accessToken(), code, number, name, proof } }), ["bank_accounts"]);
/** Admins only, checked by the database. "pay" sends the money. */
export const sendPayout = async (step: "pay" | "check" | "confirm", payout: string, otp = "") =>
  unwrap(payoutFn({ data: { accessToken: await accessToken(), payout, step, otp } }), ["payouts", "whatsapper_board", "admin_log"]);
export const sendRefund = async (target: RefundTarget) =>
  unwrap(refundFn({ data: { accessToken: await accessToken(), itemId: "", payment: "", refundId: "", note: "", bankCode: "", accountNumber: "", ...target, retry: target.retry ? "yes" : "" } }), ["order_items", "payments", "refunds", "admin_log", "repost_campaigns", "reposts"]);
