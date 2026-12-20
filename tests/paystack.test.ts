import { afterEach, beforeEach, expect, it, vi } from "vitest";
const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ rpc }) }));
import { refund } from "../src/server/paystack";

const job = { id: "RFD-ABCDEFGH", reference: "RFD-ABCDEFGH", payment: "PAY-ABCDEFGHABCDEFGH", amount: 1000 };
const fetcher = vi.fn();
const reply = (data: unknown, status = 200) => new Response(JSON.stringify({ status: status === 200, data }), { status });
function known(status: string) { fetcher.mockResolvedValueOnce(reply([{ id: 123, reference: job.reference, status }])); }
beforeEach(() => {
  vi.stubGlobal("fetch", fetcher);
  fetcher.mockReset();
  rpc.mockReset().mockImplementation(async (fn: string, args: Record<string, string>) => {
    if (fn === "admin_retry_refund" || fn === "admin_start_refund") return { data: job };
    if (fn === "server_retry_failed_refund") return { data: { ...job, reference: `${job.reference}-2` } };
    if (fn === "server_record_refund") return { data: ({ failed: "Failed", processed: "Refunded", "needs-attention": "Needs attention" } as Record<string, string>)[args.p_status!] ?? "Processing" };
    throw new Error(`Unexpected RPC: ${fn}`);
  });
});
afterEach(() => vi.unstubAllGlobals());

it("checks a failed refund without sending money", async () => {
  known("failed");
  expect(await refund("admin", { refundId: job.id })).toMatchObject({ status: "Failed", reason: expect.stringContaining("Retry refund") });
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(rpc.mock.calls.some(([fn]) => fn === "server_retry_failed_refund")).toBe(false);
});

it("uses a new database-controlled reference only after a confirmed failure", async () => {
  known("failed");
  fetcher.mockResolvedValueOnce(reply({ status: "pending" }));
  expect(await refund("admin", { refundId: job.id, retry: true })).toEqual({ status: "Processing" });
  expect(rpc).toHaveBeenCalledWith("server_retry_failed_refund", expect.objectContaining({ p_refund: job.id, p_previous: job.reference }));
  expect(JSON.parse(fetcher.mock.calls[1]![1].body)).toMatchObject({ transaction: job.payment, reference: `${job.reference}-2`, amount: 100000 });
  expect(rpc).toHaveBeenLastCalledWith("server_record_refund", expect.objectContaining({ p_refund: `${job.reference}-2`, p_status: "pending" }));
});

it.each(["pending", "processing", "processed"])("does not resubmit an existing %s refund", async (status) => {
  known(status);
  await refund("admin", { refundId: job.id, retry: true });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("asks for bank details before retrying a refund needing attention", async () => {
  known("needs-attention");
  expect(await refund("admin", { refundId: job.id })).toMatchObject({ status: "Needs attention", reason: expect.stringContaining("Provide bank details") });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("retries the existing provider refund with a bank ID, not its code", async () => {
  known("needs-attention");
  fetcher.mockResolvedValueOnce(reply([{ id: 9, code: "058", name: "Test Bank", active: true }]));
  fetcher.mockResolvedValueOnce(reply({ status: "processing" }));
  expect(await refund("admin", { refundId: job.id, retry: true, bankCode: "058", accountNumber: "0123456789" })).toEqual({ status: "Processing" });
  expect(fetcher.mock.calls[2]![0]).toContain("/refund/retry_with_customer_details/123");
  expect(JSON.parse(fetcher.mock.calls[2]![1].body)).toEqual({ refund_account_details: { currency: "NGN", bank_id: "9", account_number: "0123456789" } });
});

it("validates bank details before sending a retry", async () => {
  known("needs-attention");
  await expect(refund("admin", { refundId: job.id, retry: true, bankCode: "058", accountNumber: "short" })).rejects.toThrow("10-digit");
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("reuses the same reference when a previous attempt is missing after a timeout", async () => {
  fetcher.mockResolvedValueOnce(reply([])).mockResolvedValueOnce(reply({ status: "pending" }));
  await refund("admin", { refundId: job.id, retry: true });
  expect(JSON.parse(fetcher.mock.calls[1]![1].body).reference).toBe(job.reference);
});

it("keeps an ambiguous response pending instead of allocating another attempt", async () => {
  known("failed");
  fetcher.mockRejectedValueOnce(new Error("timeout"));
  expect(await refund("admin", { refundId: job.id, retry: true })).toMatchObject({ status: "Processing", reason: expect.stringContaining("didn’t answer") });
});

it("checks a duplicate reference instead of treating it as failure", async () => {
  fetcher.mockResolvedValueOnce(reply(null, 409)).mockResolvedValueOnce(reply([{ id: 123, reference: job.reference, status: "processed" }]));
  expect(await refund("admin", { payment: job.payment })).toEqual({ status: "Refunded" });
});

it("checks admin permissions before contacting Paystack", async () => {
  rpc.mockResolvedValueOnce({ error: new Error("Only admins can do this.") });
  await expect(refund("member", { refundId: job.id, retry: true })).rejects.toThrow("Only admins");
  expect(fetcher).not.toHaveBeenCalled();
});


it("stops a bank-details retry if the refund was returned manually in the meantime", async () => {
  known("needs-attention");
  fetcher.mockResolvedValueOnce(reply([{ id: 9, code: "058", name: "Test Bank", active: true }]));
  rpc.mockReset().mockResolvedValueOnce({ data: job }).mockResolvedValueOnce({ data: "Needs attention" }).mockResolvedValueOnce({ data: "Refunded" });
  expect(await refund("admin", { refundId: job.id, retry: true, bankCode: "058", accountNumber: "0123456789" })).toEqual({ status: "Refunded" });
  expect(fetcher.mock.calls.some(([url]) => String(url).includes("retry_with_customer_details"))).toBe(false);
});

it("preserves fractional naira when sending a refund", async () => {
  rpc.mockResolvedValueOnce({ data: { ...job, amount: 1000.01 } });
  fetcher.mockResolvedValueOnce(reply({ status: "pending" }));
  await refund("admin", { payment: job.payment });
  expect(JSON.parse(fetcher.mock.calls[0]![1].body).amount).toBe(100001);
});
