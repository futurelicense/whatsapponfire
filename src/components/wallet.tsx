import { useEffect, useState, type FormEvent } from "react";
import { requestPayout } from "@/lib/api";
import type { BankAccount, Payout } from "@/lib/domain";
import { money } from "@/lib/format";
import { fetchBanks, saveBankAccount } from "@/lib/payments";
import { Modal } from "./ui";
import { useUi } from "./ui-provider";

export function WithdrawModal({ bank, available, least = 1, source, onClose }: { bank: BankAccount; available: number; least?: number; source: Payout["source"]; onClose: () => void }) {
  const { run, busy } = useUi();
  async function withdraw(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const amount = Number(new FormData(e.currentTarget).get("amount"));
    if (await run(() => requestPayout(amount, source), "Withdrawal requested")) onClose();
  }
  return (
    <Modal label="Withdraw balance" onClose={onClose}>
      <h2>Withdraw balance</h2>
      <p>Available: {money(available)}. We’ll send it to {bank.accountName}, {bank.bankName} {bank.accountNumber}.</p>
      <form className="fields gap" onSubmit={withdraw}>
        <label className="field">Amount (₦)<input type="number" name="amount" min={least} max={available} step={1} required defaultValue={available} /></label>
        <button type="submit" disabled={busy} className="button primary">Request withdrawal</button>
      </form>
    </Modal>
  );
}

export function BankModal({ onClose }: { onClose: () => void }) {
  const { run, busy, toast } = useUi();
  const [banks, setBanks] = useState<{ code: string; name: string }[] | null>(null);
  useEffect(() => { void run(async () => setBanks(await fetchBanks())).then((ok) => { if (!ok) onClose(); }); }, []);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    let name = "";
    if (await run(async () => { name = await saveBankAccount(String(form.get("code")), String(form.get("number"))); })) {
      toast(`Saved. Account name: ${name}`);
      onClose();
    }
  }
  return (
    <Modal label="Bank account" onClose={onClose}>
      <h2>Bank account</h2>
      <p>We check the account with your bank before saving it.</p>
      {!banks ? <p role="status">Loading banks…</p> : (
        <form className="fields gap" onSubmit={save}>
          <label className="field">Bank<select name="code" required defaultValue=""><option value="">Select your bank</option>{banks.map((b) => <option key={b.code} value={b.code}>{b.name}</option>)}</select></label>
          <label className="field">Account number<input name="number" required inputMode="numeric" pattern="[0-9]{10}" maxLength={10} title="10 digits" autoComplete="off" /></label>
          <button className="button primary" type="submit" disabled={busy}>{busy ? "Checking…" : "Check and save"}</button>
        </form>
      )}
    </Modal>
  );
}
