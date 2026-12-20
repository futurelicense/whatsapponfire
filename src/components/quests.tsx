import { Link } from "@tanstack/react-router";
import { CalendarClock, Handshake, ShoppingBag, UserPlus, Users } from "lucide-react";
import { joinQuest } from "@/lib/api";
import { currentAccount, QUEST_KINDS, questMost, type Quest } from "@/lib/domain";
import { count, date, money } from "@/lib/format";
import { useStore } from "@/lib/store";
import { Chip, Row } from "./ui";
import { useUi } from "./ui-provider";

const ICONS = { orders: ShoppingBag, signups: UserPlus, members: Users, bookings: CalendarClock, deals: Handshake };
/** "10 attended bookings a week for 4 weeks" */
export const questGoal = (q: Pick<Quest, "kind" | "target" | "weeks">) => {
  const k = QUEST_KINDS[q.kind];
  return `${count(q.target)} ${q.target === 1 ? k.one : k.many}${q.weeks > 1 ? ` a week for ${q.weeks} weeks` : ""}`;
};

export function QuestCard({ quest: q }: { quest: Quest }) {
  const { run, busy, signIn } = useUi();
  const account = useStore(currentAccount);
  const joined = useStore((s) => s.questEntries.some((e) => e.questId === q.id && e.userId === s.userId));
  const Icon = ICONS[q.kind], left = q.places - q.joined;
  const take = () => run(() => joinQuest(q.id), "Quest taken. Your link is ready.");
  return (
    <article className="card questcard">
      <div className="questtop"><div className="tileicon"><Icon size={23} /></div><Chip neutral>{QUEST_KINDS[q.kind].label}</Chip></div>
      <div><h3>{q.title}</h3><p className="meta">For {q.brand}</p></div>
      <div><div className="potvalue small">{money(q.reward)}</div><p className="meta">for each {QUEST_KINDS[q.kind].one}</p></div>
      <div>
        <Row label="Target">{questGoal(q)}</Row>
        {q.bonus > 0 && <Row label={q.weeks > 1 ? "Bonus each week you reach it" : "Bonus for reaching it"}>{money(q.bonus)}</Row>}
        <Row label="You could earn">up to {money(questMost(q))}</Row>
        <Row label="Ends">{date(q.endsAt)}</Row>
      </div>
      <details><summary>What to do</summary><p className="offertext">{q.brief}</p></details>
      <div className="cardfoot">
        {joined ? <Link className="button outline wide" to="/quests" hash="mine">You’re on this quest</Link>
          : <button className="button primary wide" disabled={busy || left < 1} onClick={() => (account ? void take() : signIn(() => void take()))}>{left < 1 ? "All places taken" : "Take this quest"}</button>}
        <p className="tiny">{left < 1 ? `${count(q.places)} of ${count(q.places)} taken.` : `${count(left)} of ${count(q.places)} places left.`}</p>
      </div>
    </article>
  );
}
