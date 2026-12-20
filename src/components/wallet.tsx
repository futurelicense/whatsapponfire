import { useEffect, useState, type FormEvent } from "react";
import { requestPayout } from "@/lib/api";
import type { BankAccount, Payout } from "@/lib/domain";
import { money } from "@/lib/format";
import { fetchBanks, lookUpBankAccount, saveBankAccount } from "@/lib/payments";
import { UserError } from "@/lib/api";
import { Modal } from "./ui";
import { useUi } from "./ui-provider";

export function WithdrawModal({ bank, available, least = 1, source, onClose }: { bank: BankAccount; available: number; least?: number; source: Payout["source"]; onClose: () => void }) {
  const { run, busy } = useUi();
  async function withdraw(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const amount = Number(new FormData(e.currentTarget).get("amount"));
    if (await run(() => requestPayout(amount, source), "Request sent. Our team will review and pay it.")) onClose();
  }
  return (
    <Modal label="Withdraw balance" onClose={onClose}>
      <h2>Withdraw balance</h2>
      <p>Available: {money(available)}. This sends a request to our team. Once approved, it’s paid to {bank.accountName}, {bank.bankName} {bank.accountNumber}.</p>
      <form className="fields gap" onSubmit={withdraw}>
        <label className="field">Amount (₦)<input type="number" name="amount" min={least} max={available} step={1} required defaultValue={available} /></label>
        <button type="submit" disabled={busy} className="button primary">Request withdrawal</button>
      </form>
    </Modal>
  );
}

type Lookup = { state: "idle" | "looking" } | { state: "found"; name: string; proof: string } | { state: "failed"; why: string };
/** Number and bank in, account name out. The name always comes from the bank. */
export function BankModal({ onClose }: { onClose: () => void }) {
  const { run, busy } = useUi();
  const [banks, setBanks] = useState<{ code: string; name: string }[] | null>(null);
  const [number, setNumber] = useState(""), [code, setCode] = useState("");
  const [result, setResult] = useState<Lookup>({ state: "idle" });
  const [again, setAgain] = useState(0);
  useEffect(() => { void run(async () => setBanks(await fetchBanks())).then((ok) => { if (!ok) onClose(); }); }, []);
  useEffect(() => {
    if (number.length !== 10 || !code) return setResult({ state: "idle" });
    let stale = false;
    setResult({ state: "looking" });
    lookUpBankAccount(code, number).then(
      (found) => { if (!stale) setResult({ state: "found", ...found }); },
      (error) => { if (!stale) setResult({ state: "failed", why: error instanceof UserError ? error.message : "We couldn’t check that account. Check your connection and try again." }); },
    );
    return () => { stale = true; };
  }, [number, code, again]);
  async function save(e: FormEvent) {
    e.preventDefault();
    if (result.state === "found" && await run(() => saveBankAccount(code, number, result.name, result.proof), "Bank account saved")) onClose();
  }
  return (
    <Modal label="Bank account" onClose={onClose}>
      <h2>Bank account</h2>
      <p>Enter your account number and choose your bank. We’ll find the account name.</p>
      {!banks ? <p role="status">Loading banks…</p> : (
        <form className="fields gap" onSubmit={save}>
          <label className="field">Account number<input required inputMode="numeric" maxLength={10} autoComplete="off" placeholder="10 digits" value={number} onChange={(e) => setNumber(e.target.value.replace(/\D/g, ""))} /></label>
          <label className="field">Bank<select required value={code} onChange={(e) => setCode(e.target.value)}><option value="">Select your bank</option>{banks.map((b) => <option key={b.code} value={b.code}>{b.name}</option>)}</select></label>
          <div role="status">
            {result.state === "looking" && <p className="meta">Finding the account name…</p>}
            {result.state === "found" && <div className="info"><span className="meta">Account name</span><br /><strong>{result.name}</strong></div>}
            {result.state === "failed" && <p className="warn">{result.why} <button type="button" className="textbtn" onClick={() => setAgain((n) => n + 1)}>Try again</button></p>}
          </div>
          <button className="button primary" type="submit" disabled={busy || result.state !== "found"}>Save this account</button>
        </form>
      )}
    </Modal>
  );
}
