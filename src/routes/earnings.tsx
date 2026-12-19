import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { RequireAccount } from "@/components/RequireAccount";
import { DataTable, Modal, PageHead, pageTitle, Row, SafeLink, SectionHead, Stat, StatusChip } from "@/components/ui";
import { useUi } from "@/components/ui-provider";
import { requestPayout, startJob, submitProof } from "@/lib/api";
import { isPartner, myEarnings, myJobs, myPayouts, net } from "@/lib/domain";
import { date, money } from "@/lib/format";
import { fetchBanks, saveBankAccount } from "@/lib/payments";
import { useStore } from "@/lib/store";

export const Route = createFileRoute("/earnings")({ head: () => pageTitle("Jobs & earnings"), component: Earnings });

function Earnings() {
  return (
    <>
      <PageHead tag="Partner workspace" title="Make your work pay.">Deliver your bookings and track what you’ve earned.</PageHead>
      <RequireAccount reason="Jobs and earnings are private to each partner.">{(account) => <Workspace key={account.id} />}</RequireAccount>
    </>
  );
}

function Workspace() {
  const { run, busy } = useUi();
  const partner = useStore(isPartner);
  const jobs = useStore(myJobs);
  const balance = useStore(myEarnings);
  const payouts = useStore(myPayouts);
  const bank = useStore((s) => s.banks.find((b) => b.userId === s.userId));
  const [editingBank, setEditingBank] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [withdrawing, setWithdrawing] = useState(false);
  const job = jobs.find((j) => j.id === openId);

  async function deliver(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const url = String(form.get("url")), note = String(form.get("note"));
    if (await run(() => submitProof(openId!, url, note), "Delivery submitted for review")) setOpenId(null);
  }
  async function withdraw(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const amount = Number(new FormData(e.currentTarget).get("amount"));
    if (await run(() => requestPayout(amount), "Withdrawal requested")) setWithdrawing(false);
  }

  if (!partner)
    return (
      <div className="card empty">
        <h3>You’re not a listed partner yet</h3>
        <p>Apply as an influencer or creator. Jobs appear here once you’re approved and booked.</p>
        <div className="actions centered"><Link className="button primary" to="/earn">Become a partner</Link></div>
      </div>
    );
  return (
    <>
      <div className="grid four stats">
        <Stat label="Available balance" value={money(balance.available)} sub="Ready to withdraw" />
        <Stat label="Pending" value={money(balance.pending)} sub="Awaiting delivery or review" />
        <Stat label="Lifetime earnings" value={money(balance.lifetime)} sub="After commission" />
        <Stat label="Completed jobs" value={balance.completed} sub="Approved deliveries" />
      </div>
      <div className="callout">
        <div><h3>Request a withdrawal</h3><p>{bank ? `Paid to ${bank.accountName}, ${bank.bankName} ••••${bank.accountNumber.slice(-4)}.` : "Add the bank account you want to be paid into."}</p></div>
        <div className="rowactions">
          <button className={`button ${bank ? "outline" : "primary"}`} onClick={() => setEditingBank(true)}>{bank ? "Change bank" : "Add bank account"}</button>
          {bank && <button className="button primary" disabled={balance.available <= 0} onClick={() => setWithdrawing(true)}>Withdraw balance</button>}
        </div>
      </div>
      <SectionHead title="Your jobs" sub="Start a booking, then submit a delivery link for review." />
      <DataTable
        head={["Job", "Client", "You earn", "Status", "Action"]}
        empty="No bookings yet."
        rows={jobs.map((item) => ({
          key: item.id,
          cells: [item.title, item.business, money(net(item)), <StatusChip status={item.status} />, <button className="button outline small" onClick={() => setOpenId(item.id)} aria-label={`Open job ${item.title} for ${item.business}`}>Open job</button>],
        }))}
      />
      <p className="meta gap">Repost fees and bonuses are included in your balance. <Link className="green" to="/reposter">Open reposter hub</Link></p>
      <SectionHead title="Payouts" sub="Our team reviews each request." />
      <DataTable head={["Reference", "Requested", "Amount", "Account", "Status"]} empty="No payouts requested yet." rows={payouts.map((w) => ({ key: w.id, cells: [w.id, date(w.createdAt), money(w.amount), `${w.bankName} ••••${w.accountNumber.slice(-4)}`, <StatusChip status={w.status} />] }))} />

      {job && (
        <Modal label="Job details" onClose={() => setOpenId(null)}>
          <div className="eyebrow">Job</div>
          <h2>{job.title}</h2>
          <p>{job.detail}</p>
          <Row label="Status">{job.status}</Row>
          <Row label="Brand">{job.brief.brand}</Row>
          <Row label="Brief">{job.brief.objective}</Row>
          <Row label="Link"><SafeLink url={job.brief.link} /></Row>
          {job.brief.asset && <Row label="Asset"><SafeLink url={job.brief.asset} /></Row>}
          <Row label="Price">{money(job.price)}</Row>
          <Row label={`Commission (${job.commission}%)`}>{money(-job.fee)}</Row>
          <Row label="You earn">{money(net(job))}</Row>
          {job.proofUrl && <Row label="Delivery"><SafeLink url={job.proofUrl} /></Row>}
          <div className="divider" />
          {job.status === "Confirmed" && <button className="button primary wide" disabled={busy} onClick={() => void run(() => startJob(job.id), "Job started")}>Start job</button>}
          {job.status === "In progress" && (
            <form className="fields" onSubmit={deliver}>
              <label className="field">Delivery link<input type="url" name="url" required placeholder="https://example.com/proof" /></label>
              <label className="field">Note (optional)<input name="note" maxLength={300} placeholder="e.g. 1,512 views after 24 hours" /></label>
              <button className="button primary" type="submit" disabled={busy}>Submit delivery</button>
            </form>
          )}
          {job.status === "In review" && <p className="info">Our team is reviewing your delivery. Payment is released once it’s completed.</p>}
        </Modal>
      )}
      {editingBank && <BankModal onClose={() => setEditingBank(false)} />}
      {withdrawing && bank && (
        <Modal label="Withdraw balance" onClose={() => setWithdrawing(false)}>
          <h2>Withdraw balance</h2>
          <p>Available: {money(balance.available)}. We’ll send it to {bank.accountName}, {bank.bankName} {bank.accountNumber}.</p>
          <form className="fields gap" onSubmit={withdraw}>
            <label className="field">Amount (₦)<input type="number" name="amount" min={1} max={balance.available} step={1} required defaultValue={balance.available} /></label>
            <button type="submit" disabled={busy} className="button primary">Request withdrawal</button>
          </form>
        </Modal>
      )}
    </>
  );
}

function BankModal({ onClose }: { onClose: () => void }) {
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
