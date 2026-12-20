import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { values } from "@/components/admin/shared";
import { useUi } from "@/components/ui-provider";
import { questSignUp, trackQuest, UserError } from "@/lib/api";
import { BRAND } from "@/lib/catalog";
import { QUEST_KINDS, type QuestKind } from "@/lib/domain";
import { dayTime, time } from "@/lib/format";
import { supabase } from "@/lib/supabase";
import { visitor } from "@/lib/visitor";

interface Offer { kind: QuestKind; title: string; brand: string; offer: string; times: { id: string; at: string }[] }
async function readOffer(code: string) {
  const { data, error } = await supabase.rpc("quest_offer", { p_code: code });
  if (error) throw error;
  return data as Offer | null;
}

/** Where a quest link leads: customers order, sign up, join, or pick a time. */
export const Route = createFileRoute("/q/$code")({
  loader: ({ params }) => readOffer(params.code),
  head: ({ loaderData: o }) => ({
    meta: o
      ? [{ title: `${o.title} | ${o.brand}` }, { name: "description", content: o.offer.slice(0, 160) }, { property: "og:title", content: `${o.title} | ${o.brand}` }, { property: "og:description", content: o.offer.slice(0, 160) }, { name: "robots", content: "noindex" }]
      : [{ title: BRAND.full }, { name: "robots", content: "noindex" }],
  }),
  component: QuestOffer,
  errorComponent: () => <div className="card empty"><h1>We couldn’t load this offer</h1><p>Check your connection and reload the page.</p></div>,
});

const visit = { ask: "Anything we should know? (optional)", send: "Book this time", hear: "before your visit", finish: "" };
const WORDS: Record<QuestKind, typeof visit> = {
  orders: { ask: "What would you like to order?", send: "Send my order request", hear: "to confirm your order", finish: "Continue" },
  signups: { ask: "Email or username you’ll sign up with (optional)", send: "Sign me up", hear: "to finish signing up", finish: "Finish signing up" },
  members: { ask: "Anything we should know? (optional)", send: "I want to join", hear: "to finish joining", finish: "Join now" },
  bookings: visit, deals: visit,
};
const day = (at: string) => dayTime(Date.parse(at)).split(",").slice(0, 1)[0]!;

function QuestOffer() {
  const offer = Route.useLoaderData();
  const { code } = Route.useParams();
  const { run, busy } = useUi();
  const [stage, setStage] = useState("clicked");
  const [times, setTimes] = useState(offer?.times ?? []);
  const [date, setDate] = useState("");
  const [slot, setSlot] = useState<{ id: string; at: string } | null>(null);
  const [done, setDone] = useState(false);
  const [next, setNext] = useState("");
  useEffect(() => {
    if (!offer) return;
    // Wait for any saved sign-in, so a WhatsApper checking their own link isn't counted.
    void supabase.auth.getSession().then(() => trackQuest(code, visitor())).then(setStage, (e) => console.error("Visit not recorded:", e));
  }, [code, offer]);
  if (!offer || (stage === "closed" && !done)) return <div className="card empty"><h1>This offer isn’t taking requests</h1><p>It may be full or finished. Ask the person who sent it if there’s another.</p></div>;

  const { books } = QUEST_KINDS[offer.kind], words = WORDS[offer.kind], days = [...new Set(times.map((t) => day(t.at)))], chosenDay = date && days.includes(date) ? date : days[0];
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const v = values(e.currentTarget);
    const ok = await run(async () => {
      if (books && !slot) throw new UserError("Choose a time.");
      setNext(await questSignUp(code, visitor(), { name: v.text("name"), phone: v.text("phone"), request: v.text("request"), time: slot?.id ?? null, consent: v.checked("consent") }));
    });
    if (ok) return setDone(true);
    // Someone else may have just taken the time.
    if (books) { const fresh = await readOffer(code).catch(() => null); if (fresh) { setTimes(fresh.times); if (!fresh.times.some((t) => t.id === slot?.id)) setSlot(null); } }
  }
  return (
    <div className="card">
      <div className="eyebrow">Sponsored by {offer.brand}</div>
      <h1>{offer.title}</h1>
      <p className="offertext">{offer.offer}</p>
      {done ? (
        <div role="status" className="questdone">
          <h2>{next ? "One more step." : books ? "You’re booked." : "Request sent."}</h2>
          {slot && <p><strong>{dayTime(Date.parse(slot.at))}</strong> (Lagos time)</p>}
          {next && <><p>Finish on {offer.brand}’s own page. Use the same phone number there, so they can match you.</p><a className="button primary" href={next} target="_blank" rel="noopener noreferrer nofollow">{words.finish}</a></>}
          <p>We’ll pass your details to {offer.brand}{next ? ". If there’s anything to pay, pay" : `, and you’ll hear from them or from us ${words.hear}. Pay`} only {offer.brand}, never the person who sent you this link.</p>
        </div>
      ) : books && !times.length ? <p className="info">Every time is booked right now. Check this link again later.</p> : (
        <form className="fields gap" onSubmit={submit}>
          {stage === "own" && <p className="info">This is your own quest link. Your visits aren’t counted.</p>}
          {books && (
            <fieldset className="slots">
              <legend>Choose a time <span className="meta">(Lagos time)</span></legend>
              <label className="field">Day<select value={chosenDay} onChange={(e) => { setDate(e.target.value); setSlot(null); }}>{days.map((d) => <option key={d}>{d}</option>)}</select></label>
              <div className="slotgrid" role="group" aria-label="Times">{times.filter((t) => day(t.at) === chosenDay).map((t) => <button type="button" key={t.id} className={slot?.id === t.id ? "selected" : ""} aria-pressed={slot?.id === t.id} onClick={() => setSlot(t)}>{time(Date.parse(t.at))}</button>)}</div>
            </fieldset>
          )}
          <label className="field">Your name<input name="name" required maxLength={80} autoComplete="name" /></label>
          <label className="field">Phone number<input name="phone" type="tel" required maxLength={20} autoComplete="tel" placeholder="0801 234 5678" /></label>
          <label className="field">{words.ask}<textarea name="request" rows={3} maxLength={500} required={offer.kind === "orders"} /></label>
          <label className="check"><input type="checkbox" name="consent" required /> I’m 18 or older, and I agree that {BRAND.full} and {offer.brand} may contact me about this offer.</label>
          <button className="button primary" type="submit" disabled={busy || stage === "own"}>{busy ? "Please wait…" : words.send}</button>
          <p className="tiny">The person who shared this link earns a reward if you go ahead. It costs you nothing extra.</p>
        </form>
      )}
    </div>
  );
}
