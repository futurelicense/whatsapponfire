import { useState, type FormEvent } from "react";
import { DataTable, Modal, Row, Stat, StatusChip } from "@/components/ui";
import { useUi } from "@/components/ui-provider";
import { PotMeter } from "@/components/whatsappers";
import { admin } from "@/lib/api";
import type { Referral } from "@/lib/domain";
import { count, date, money } from "@/lib/format";
import { useStore } from "@/lib/store";
import { Field, Panel, values } from "./shared";

export function Whatsappers() {
  const { run, busy } = useUi();
  const s = useStore((x) => x);
  const current = s.board.round?.open ? s.board.round : null;
  const [editing, setEditing] = useState<"new" | "open" | null>(null);
  const [showAll, setShowAll] = useState(false);
  const details = new Map(s.referralDetails.map((d) => [d.referralId, d]));
  const person = (id: string | null | undefined) => s.accounts.find((a) => a.id === id);
  const pending = s.referrals.filter((r) => r.status === "Pending"), clean = pending.filter((r) => !details.get(r.id)?.flag);
  const rest = s.referrals.filter((r) => r.status !== "Pending");

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const v = values(e.currentTarget), ends = v.text("endsAt");
    const ok = await run(() => admin.saveRound(editing === "open" ? current!.id : null, {
      name: v.text("name"), pot: v.number("pot"), reward: current?.reward ?? v.number("reward"), minOrder: current?.minOrder ?? v.number("minOrder"), endsAt: ends ? new Date(ends).toISOString() : "",
    }), editing === "open" ? "Round updated" : "The pot is live");
    if (ok) setEditing(null);
  }
  const refuse = (r: Referral) => { const note = window.prompt("Why doesn’t this referral count? The WhatsApper will see this."); if (note) void run(() => admin.decideReferrals([r.id], false, note), "Referral rejected"); };
  const takeBack = (r: Referral) => { const note = window.prompt(`Take back ${money(r.reward)}? Give a reason. The WhatsApper will see it.`); if (note) void run(() => admin.reverseReferral(r.id, note), "Reward taken back"); };
  const row = (r: Referral) => {
    const d = details.get(r.id), by = person(r.referrerId);
    return [by ? `${by.name} (@${by.nick})` : "Deleted user", person(d?.userId)?.name ?? "Deleted user", r.via === "repost" ? "Approved repost" : d?.orderId ? `Order ${d.orderId}` : "Nothing yet", r.reward ? money(r.reward) : "–", d?.flag ? <span className="warn">{d.flag}</span> : "None"];
  };
  const local = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  return (
    <>
      <div className="grid stats">
        <Stat label="WhatsAppers" value={count(s.whatsappers.length)} sub="Members with a link" />
        <Stat label="People they brought" value={count(s.referrals.length)} sub={`${count(s.referrals.filter((r) => r.status === "Approved").length)} approved`} />
        <Stat label="Sent to WhatsAppers" value={money(s.board.paidOut)} sub="Withdrawals marked as paid" />
      </div>
      <Panel title={current ? current.name : "No open round"} sub={current ? `${money(current.reward)} per referral · counts on a first order of ${money(current.minOrder)} or more, or an approved repost${current.endsAt ? ` · ends ${new Date(current.endsAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}` : ""}` : "Declare a pot to start one. It shows on the landing page straight away."}
        action={current ? <div className="rowactions"><button className="button outline small" onClick={() => setEditing("open")}>Edit round</button><button className="button danger small" disabled={busy} onClick={() => { if (window.confirm("Close this round? No more referrals will count. Those already waiting can still be approved.")) void run(() => admin.closeRound(current.id), "Round closed"); }}>Close round</button></div> : <button className="button primary small" onClick={() => setEditing("new")}>Declare a pot</button>}>
        {current && <PotMeter round={current} />}
      </Panel>
      <Panel title="Referrals to check" sub="Approving adds the reward to the WhatsApper’s wallet." action={clean.length > 0 && <button className="button primary small" disabled={busy} onClick={() => void run(() => admin.decideReferrals(clean.map((r) => r.id), true), "Referrals approved")}>Approve {clean.length} unflagged</button>}>
        <DataTable head={["WhatsApper", "Brought", "Counted for", "Reward", "Watch out", "Action"]} empty="Nothing to check." rows={pending.map((r) => ({
          key: r.id, cells: [...row(r), <div className="rowactions"><button className="button primary" disabled={busy} aria-label={`Approve referral of ${person(details.get(r.id)?.userId)?.name}`} onClick={() => void run(() => admin.decideReferrals([r.id], true), "Referral approved")}>Approve</button><button className="button outline" disabled={busy} aria-label={`Reject referral of ${person(details.get(r.id)?.userId)?.name}`} onClick={() => refuse(r)}>Reject</button></div>],
        }))} />
      </Panel>
      <Panel title="All other referrals" sub="Signed up but not counted yet, approved and rejected.">
        <DataTable head={["WhatsApper", "Brought", "Counted for", "Reward", "Watch out", "Status", "Action"]} empty="No referrals yet." rows={(showAll ? rest : rest.slice(0, 25)).map((r) => ({
          key: r.id, cells: [...row(r), <StatusChip status={r.status} />, r.status === "Approved" ? <button className="button outline" disabled={busy} aria-label={`Take back reward for ${person(details.get(r.id)?.userId)?.name}`} onClick={() => takeBack(r)}>Take back</button> : r.note || "–"],
        }))} />
        {!showAll && rest.length > 25 && <button className="button outline small gap" onClick={() => setShowAll(true)}>Show all {count(rest.length)}</button>}
      </Panel>
      <Panel title="Past rounds" sub="Unspent money in a closed pot isn’t carried over.">
        <DataTable head={["Round", "Opened", "Pot", "Reward", "Set aside or paid"]} empty="None yet." rows={s.rounds.filter((r) => r.id !== current?.id).map((r) => ({ key: r.id, cells: [r.name, date(r.createdAt), money(r.pot), money(r.reward), money(s.referrals.filter((x) => x.roundId === r.id && (x.status === "Approved" || x.status === "Pending")).reduce((a, x) => a + x.reward, 0))] }))} />
      </Panel>
      {editing && (
        <Modal label="WhatsAppers round" onClose={() => setEditing(null)}>
          <h2>{editing === "open" ? "Edit round" : "Declare a pot"}</h2>
          <p>{editing === "open" ? "People are already playing for this pot, so it can only go up." : "This is a public promise. Declare only what you’re ready to pay."}</p>
          <form className="fields gap" onSubmit={save}>
            <Field label="Round name" name="name" required minLength={2} maxLength={60} placeholder="January Fire" defaultValue={editing === "open" ? current?.name : undefined} />
            <Field label="Pot (₦)" name="pot" type="number" required min={editing === "open" ? current?.pot : 1} step={1} defaultValue={editing === "open" ? current?.pot : undefined} />
            {editing === "open" ? <><Row label="Reward per referral">{money(current!.reward)}</Row><Row label="Smallest first order">{money(current!.minOrder)}</Row></> : (
              <div className="formrow">
                <Field label="Reward per referral (₦)" name="reward" type="number" required min={1} step={1} defaultValue={500} />
                <Field label="Smallest first order that counts (₦)" name="minOrder" type="number" required min={0} step={1} defaultValue={5000} />
              </div>
            )}
            <Field label="Ends (optional, your local time)" name="endsAt" type="datetime-local" defaultValue={editing === "open" && current?.endsAt ? local(current.endsAt) : undefined} />
            <p className="tiny">Set the smallest order high enough that your commission on it covers the reward.</p>
            <button className="button primary" type="submit" disabled={busy}>{editing === "open" ? "Save round" : "Go live"}</button>
          </form>
        </Modal>
      )}
    </>
  );
}
