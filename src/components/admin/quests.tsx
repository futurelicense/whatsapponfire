import { useState, type FormEvent } from "react";
import { questGoal } from "@/components/quests";
import { DataTable, Modal, Row, SafeLink, Segmented, StatusChip } from "@/components/ui";
import { useUi } from "@/components/ui-provider";
import { admin } from "@/lib/api";
import { needsDecision, paidFor, QUEST_KINDS, questMost, questOpen, type Quest, type QuestKind, type QuestResult } from "@/lib/domain";
import { count, date, dayTime, money } from "@/lib/format";
import { useStore } from "@/lib/store";
import { Field, Panel, values } from "./shared";

const statusOf = (q: Quest) => (q.status === "Live" && !questOpen(q) ? "Ended" : q.status);
/** Times are typed and shown in Lagos time, which is always an hour ahead of UTC. */
const lagosDay = (at: number) => new Date(at).toLocaleDateString("en-CA", { timeZone: "Africa/Lagos" });

export function Quests() {
  const s = useStore((x) => x);
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState<Quest | "new" | null>(null);
  const quests = [...s.quests].sort((a, b) => b.createdAt - a.createdAt), open = quests.find((q) => q.id === openId);
  const results = (q: Quest) => { const ids = new Set(s.questEntries.filter((e) => e.questId === q.id).map((e) => e.id)); return s.questResults.filter((r) => ids.has(r.entryId)); };
  return (
    <>
      {open ? <Detail quest={open} results={results(open)} back={() => setOpenId(null)} edit={() => setEditing(open)} /> : (
        <Panel title="Quests" sub="Set a target for a brand. WhatsAppers opt in and you confirm what they bring." action={<button className="button primary small" onClick={() => setEditing("new")}>Create a quest</button>}>
          <DataTable head={["Quest", "Pays", "Joined", "To confirm", "Confirmed", "Paid into wallets", "Status", ""]} empty="No quests yet." rows={quests.map((q) => {
            const all = results(q);
            return { key: q.id, cells: [<><strong>{q.title}</strong><br /><span className="meta">{q.brand} · {questGoal(q)}</span></>, `${money(q.reward)}${q.bonus ? ` + ${money(q.bonus)} bonus` : ""}`, `${count(q.joined)} of ${count(q.places)}`, count(all.filter((r) => needsDecision(r) || r.status === "Attended").length), count(all.filter((r) => r.status === "Approved").length), money(all.reduce((a, r) => a + paidFor(r), 0)), <StatusChip status={statusOf(q)} />, <button className="button outline" aria-label={`Open ${q.title}`} onClick={() => setOpenId(q.id)}>Open</button>] };
          })} />
        </Panel>
      )}
      {editing && <Editor quest={editing === "new" ? null : editing} onClose={() => setEditing(null)} onMade={(id) => { setEditing(null); setOpenId(id); }} />}
    </>
  );
}

function Detail({ quest: q, results, back, edit }: { quest: Quest; results: QuestResult[]; back: () => void; edit: () => void }) {
  const { run, busy, toast } = useUi();
  const s = useStore((x) => x);
  const [view, setView] = useState<"waiting" | "upcoming" | "decided">("waiting");
  const [moving, setMoving] = useState<QuestResult | null>(null);
  const kind = QUEST_KINDS[q.kind], books = kind.books, status = statusOf(q);
  const customers = new Map(s.questCustomers.map((c) => [c.resultId, c])), entries = new Map(s.questEntries.filter((e) => e.questId === q.id).map((e) => [e.id, e]));
  const times = s.questTimes.filter((t) => t.questId === q.id), taken = (id: string) => results.filter((r) => r.timeId === id && r.status !== "Rejected").length;
  const ahead = times.filter((t) => t.startsAt > Date.now());
  const groups = { waiting: results.filter((r) => needsDecision(r) || r.status === "Attended"), upcoming: results.filter((r) => r.status === "New" && !needsDecision(r)).sort((a, b) => a.startsAt! - b.startsAt!), decided: results.filter((r) => r.status === "Approved" || r.status === "Rejected") };
  const shown = groups[view];
  const reject = (r: QuestResult) => { const note = window.prompt(r.status === "Approved" ? `Take back ${money(paidFor(r))}? Give a reason. The WhatsApper will see it.` : "Why doesn’t this count? The WhatsApper will see this."); if (note) void run(() => admin.decideQuestResults([r.id], "Rejected", note), r.status === "Approved" ? "Reward taken back" : "Marked as not counted"); };
  const contact = (r: QuestResult) => { const c = customers.get(r.id); return c && `https://wa.me/${c.phone}?text=${encodeURIComponent(`Hello ${c.name}, this is about ${q.title} with ${q.brand}${r.startsAt ? `, booked for ${dayTime(r.startsAt)}` : ""}.`)}`; };
  async function addTimes(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget, v = values(form), hours = v.text("hours").split(/[,\s]+/).filter(Boolean), days = new Set(new FormData(form).getAll("days").map(Number)), list: string[] = [];
    if (hours.some((h) => !/^([01]?\d|2[0-3]):[0-5]\d$/.test(h))) return toast("Write times like 10:00, 14:30.");
    for (let d = Date.parse(`${v.text("from")}T00:00:00Z`); d <= Date.parse(`${v.text("to")}T00:00:00Z`) && list.length <= 500; d += 864e5)
      if (days.has(new Date(d).getUTCDay())) for (const h of hours) list.push(`${new Date(d).toISOString().slice(0, 10)}T${h.padStart(5, "0")}:00+01:00`);
    if (!list.length) return toast("Those dates and days don’t match any times.");
    let made = 0;
    if (await run(async () => { made = await admin.addQuestTimes(q.id, list, v.number("capacity")); })) toast(made ? `${count(made)} time${made === 1 ? "" : "s"} added` : "Nothing added. Those times exist already or have passed.");
  }
  const person = (r: QuestResult) => { const a = s.accounts.find((x) => x.id === entries.get(r.entryId)?.userId); return a ? `${a.name} (@${a.nick})` : "Deleted user"; };
  return (
    <>
      <button className="button outline small" onClick={back}>Back to all quests</button>
      <Panel title={q.title} sub={`${q.brand} · ${questGoal(q)} · ends ${date(q.endsAt)}`} action={<StatusChip status={status} />}>
        <Row label="Pays">{money(q.reward)} for each {kind.one}{q.bonus ? `, ${money(q.bonus)} bonus at the target` : ""}</Row>
        <Row label="Places taken">{count(q.joined)} of {count(q.places)}</Row>
        <Row label="Most it can cost you">{money(questMost(q) * q.places)}</Row>
        {q.link && <Row label="Customers finish at"><SafeLink url={q.link} /></Row>}
        <Row label="Paid into wallets so far">{money(results.reduce((a, r) => a + paidFor(r), 0))}</Row>
        {q.status === "Draft" && books && !ahead.length && <p className="info">Add times customers can book, then open the quest.</p>}
        <div className="rowactions gap">
          {q.status === "Draft" && <button className="button primary" disabled={busy || (books && !ahead.length)} onClick={() => { if (window.confirm(`Open this quest? It’s a public promise of up to ${money(questMost(q) * q.places)}.`)) void run(() => admin.setQuestStatus(q.id, "Live"), "The quest is live"); }}>Open to WhatsAppers</button>}
          {q.status !== "Ended" && <button className="button outline" onClick={edit}>Edit</button>}
          {q.status === "Live" && <button className="button danger" disabled={busy} onClick={() => { if (window.confirm("End this quest? Its links stop working now. You can still confirm customers already here.")) void run(() => admin.setQuestStatus(q.id, "Ended"), "Quest ended"); }}>End quest</button>}
          {q.joined === 0 && <button className="button danger" disabled={busy} onClick={() => { if (window.confirm("Delete this quest?")) void run(() => admin.deleteQuest(q.id), "Quest deleted").then((ok) => ok && back()); }}>Delete</button>}
        </div>
      </Panel>
      <Panel title="Customers" sub={kind.confirm}
        action={view === "waiting" && !books && groups.waiting.filter((r) => !customers.get(r.id)?.flag).length > 1 && <button className="button primary small" disabled={busy} onClick={() => { const ids = groups.waiting.filter((r) => !customers.get(r.id)?.flag).map((r) => r.id); if (window.confirm(`Confirm ${ids.length} unflagged ${kind.many}? This pays the WhatsAppers.`)) void run(() => admin.decideQuestResults(ids, "Approved"), `${kind.label} confirmed`); }}>Confirm all unflagged</button>}>
        <Segmented label="Customers to show" options={[{ id: "waiting", label: `To confirm (${groups.waiting.length})` }, ...(books ? [{ id: "upcoming" as const, label: `Upcoming (${groups.upcoming.length})` }] : []), { id: "decided", label: `Decided (${groups.decided.length})` }]} value={view} onChange={setView} />
        <DataTable head={["Customer", books ? "Booked for" : "Details", "Brought by", "Watch out", "Status", "Action"]} empty="Nobody here." rows={shown.map((r) => {
          const c = customers.get(r.id), name = c?.name ?? "this customer";
          return { key: r.id, cells: [
            <><strong>{c?.name}</strong><br /><a className="green" href={contact(r)} target="_blank" rel="noopener noreferrer">+{c?.phone}</a></>,
            <>{r.startsAt && dayTime(r.startsAt)}{c?.request && <div className="meta">{c.request}</div>}{!books && <div className="meta">{dayTime(r.createdAt)}</div>}</>, person(r), c?.flag ? <span className="warn">{c.flag}</span> : "None",
            <><StatusChip status={r.status === "Approved" ? "Approved" : r.status === "Rejected" ? "Not counted" : r.status} />{r.note && <span className="meta"> {r.note}</span>}</>,
            r.status === "Rejected" ? "–" : r.status === "Approved" ? <button className="button outline" disabled={busy} aria-label={`Take back reward for ${name}`} onClick={() => reject(r)}>Take back</button> : (
              <div className="rowactions">
                {view === "waiting" && q.kind === "deals" && r.status === "New" && <button className="button outline" disabled={busy} aria-label={`Mark ${name} as attended`} onClick={() => void run(() => admin.decideQuestResults([r.id], "Attended"), "Marked as attended")}>Attended</button>}
                {view === "waiting" && <button className="button primary" disabled={busy} aria-label={`Confirm ${name}`} onClick={() => void run(() => admin.decideQuestResults([r.id], "Approved"), `Confirmed. ${money(r.reward)} added to their wallet`)}>{q.kind === "deals" ? "Deal closed" : "Confirm"}</button>}
                {books && r.status === "New" && <button className="button outline" disabled={busy} aria-label={`Move ${name}`} onClick={() => setMoving(r)}>Move</button>}
                <button className="button outline" disabled={busy} aria-label={`Don’t count ${name}`} onClick={() => reject(r)}>{!books ? "Reject" : r.status === "Attended" ? "Didn’t close" : view === "waiting" ? "No-show" : "Cancel"}</button>
              </div>
            ),
          ] };
        })} />
      </Panel>
      {books && (
        <Panel title="Booking times" sub={`${count(ahead.length)} still to come. Customers pick from these, in Lagos time.`}>
          {q.status !== "Ended" && (
            <form className="fields gap" onSubmit={addTimes}>
              <div className="formrow"><Field label="From" name="from" type="date" required defaultValue={lagosDay(Date.now() + 864e5)} /><Field label="To" name="to" type="date" required defaultValue={lagosDay(Date.now() + 7 * 864e5)} /></div>
              <fieldset className="slots"><legend>On these days</legend><div className="rowactions">{["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d, i) => <label className="check" key={d}><input type="checkbox" name="days" value={i} defaultChecked={i > 0} /> {d}</label>)}</div></fieldset>
              <div className="formrow"><Field label="Times, separated by commas" name="hours" required defaultValue="10:00, 12:00, 14:00, 16:00" /><Field label="People at each time" name="capacity" type="number" required min={1} max={100} step={1} defaultValue={1} /></div>
              <button className="button primary" type="submit" disabled={busy}>Add times</button>
            </form>
          )}
          <div className="gap"><DataTable head={["Time", "Booked", "Action"]} empty="No times yet." rows={ahead.map((t) => ({ key: t.id, cells: [dayTime(t.startsAt), `${taken(t.id)} of ${t.capacity}`, taken(t.id) ? "–" : <button className="button outline" disabled={busy} aria-label={`Remove ${dayTime(t.startsAt)}`} onClick={() => void run(() => admin.removeQuestTime(t.id), "Time removed")}>Remove</button>] }))} /></div>
        </Panel>
      )}
      <Panel title="WhatsAppers on this quest" sub="Everyone who has taken it.">
        <DataTable head={["WhatsApper", "Joined", "Link opened by", "Customers", "Confirmed", "Earned"]} empty="Nobody yet." rows={[...entries.values()].map((e) => { const mine = results.filter((r) => r.entryId === e.id), a = s.accounts.find((x) => x.id === e.userId); return { key: e.id, cells: [a ? `${a.name} (@${a.nick})` : "Deleted user", date(e.joinedAt), count(e.clicks), count(mine.length), count(mine.filter((r) => r.status === "Approved").length), money(mine.reduce((x, r) => x + paidFor(r), 0))] }; })} />
      </Panel>
      {moving && (
        <Modal label="Move booking" onClose={() => setMoving(null)}>
          <h2>Move booking</h2>
          <p>Agree the new time with {customers.get(moving.id)?.name} first. They aren’t told automatically.</p>
          <form className="fields gap" onSubmit={(e) => { e.preventDefault(); const to = values(e.currentTarget).text("time"); void run(() => admin.moveBooking(moving.id, to), "Booking moved").then((ok) => ok && setMoving(null)); }}>
            <label className="field">New time<select name="time" required defaultValue=""><option value="">Choose a free time</option>{ahead.filter((t) => t.id !== moving.timeId && taken(t.id) < t.capacity).map((t) => <option key={t.id} value={t.id}>{dayTime(t.startsAt)}</option>)}</select></label>
            <button className="button primary" type="submit" disabled={busy}>Move booking</button>
          </form>
        </Modal>
      )}
    </>
  );
}

const links = (kind: QuestKind) => kind === "signups" || kind === "members";
const blank = { kind: "orders" as QuestKind, title: "", brand: "", brief: "", offer: "", reward: 1000, target: 50, bonus: 10000, weeks: 1, places: 10 };
function Editor({ quest, onClose, onMade }: { quest: Quest | null; onClose: () => void; onMade: (id: string) => void }) {
  const { run, busy } = useUi();
  const [q, setQ] = useState(quest ?? blank);
  const fixed = Boolean(quest?.joined), number = (key: "reward" | "target" | "bonus" | "weeks" | "places") => ({ name: key, type: "number", required: true, step: 1, value: Number.isNaN(q[key]) ? "" : q[key], onChange: (e: { target: HTMLInputElement }) => setQ({ ...q, [key]: e.target.valueAsNumber }) });
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const v = values(e.currentTarget);
    let id = "";
    if (await run(async () => { id = await admin.saveQuest(quest?.id ?? null, { kind: q.kind, title: v.text("title"), brand: v.text("brand"), brief: v.text("brief"), offer: v.text("offer"), link: v.text("link"), reward: q.reward, target: q.target, bonus: q.bonus, weeks: q.weeks, places: q.places, endsAt: `${v.text("ends")}T23:59:59+01:00` }); }, quest ? "Quest saved" : "Draft saved")) onMade(id);
  }
  const most = questMost(q);
  return (
    <Modal label="Quest" onClose={onClose}>
      <h2>{quest ? "Edit quest" : "Create a quest"}</h2>
      {fixed && <p>People have joined, so the type, target and rewards are fixed.</p>}
      <form className="fields gap" onSubmit={save}>
        <label className="field">What counts<select value={q.kind} disabled={fixed || quest?.status === "Live"} onChange={(e) => setQ({ ...q, kind: e.target.value as QuestKind })}>{(Object.keys(QUEST_KINDS) as QuestKind[]).map((k) => <option key={k} value={k}>{QUEST_KINDS[k].label}: {QUEST_KINDS[k].means}</option>)}</select></label>
        <div className="formrow"><Field label="Title" name="title" required minLength={3} maxLength={80} defaultValue={quest?.title} placeholder="Close 2 house rentals in Lekki" /><Field label="Brand" name="brand" required minLength={2} maxLength={60} defaultValue={quest?.brand} /></div>
        <label className="field">What customers see<textarea name="offer" rows={4} required minLength={10} maxLength={1500} defaultValue={quest?.offer} placeholder="What’s on offer, the price, and where." /></label>
        {links(q.kind) && <label className="field">{q.kind === "signups" ? "Sign-up page (optional)" : "Group or joining link (optional)"}<input name="link" type="url" maxLength={500} defaultValue={quest?.link} placeholder="https://" /><span className="meta">Customers get this after leaving their name and number. If it’s blank, the brand contacts them.</span></label>}
        <label className="field">Instructions for WhatsAppers<textarea name="brief" rows={3} required minLength={10} maxLength={1500} defaultValue={quest?.brief} placeholder="Who to look for, and what they may and may not say." /></label>
        <div className="formrow"><Field label={`Reward for each ${QUEST_KINDS[q.kind].one} (₦)`} {...number("reward")} min={1} disabled={fixed} /><Field label={q.weeks > 1 ? "Target each week" : "Target"} {...number("target")} min={1} max={1000} disabled={fixed} /></div>
        <div className="formrow"><Field label="Bonus for reaching the target (₦)" {...number("bonus")} min={0} disabled={fixed} /><Field label="Weeks to repeat (1 = one target)" {...number("weeks")} min={1} max={12} disabled={fixed} /></div>
        <div className="formrow"><Field label="Places for WhatsAppers" {...number("places")} min={Math.max(1, quest?.joined ?? 1)} max={1000} /><Field label="Last day" name="ends" type="date" required min={lagosDay(Date.now())} defaultValue={quest ? lagosDay(quest.endsAt) : undefined} /></div>
        <p className="info">{Number.isFinite(most * q.places) ? `Each person can earn up to ${money(most)}. With every place full, this could cost you ${money(most * q.places)}.` : "Fill in every number to see the cost."}{q.kind === "deals" && " Deals already in progress when someone reaches the target still pay if you confirm them."}</p>
        {q.kind === "deals" && <p className="tiny">For property, check the owner or agent yourself before opening the quest.</p>}
        <button className="button primary" type="submit" disabled={busy}>{quest ? "Save quest" : "Save draft"}</button>
      </form>
    </Modal>
  );
}
