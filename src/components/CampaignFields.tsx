import type { CampaignInput } from "@/lib/api";
import { values } from "./admin/shared";
import type { Campaign } from "@/lib/domain";

/** The same fields for the brand creating a campaign and the admin editing it. */
export function CampaignFields({ c, minFee = 1, minBonus = 0, amountsLocked }: { c?: Campaign; minFee?: number; minBonus?: number; amountsLocked?: boolean }) {
  const amount = (label: string, name: string, value: number | undefined, min: number, max?: number) => (
    <label className="field">{label}<input type="number" name={name} required min={min} max={max} step={1} defaultValue={value} readOnly={amountsLocked} /></label>
  );
  return (
    <>
      <label className="field">Campaign name<input name="title" required minLength={3} maxLength={80} defaultValue={c?.title} placeholder="e.g. December shoe sale" /></label>
      <label className="field">Message for reposters to post<textarea name="caption" required minLength={10} maxLength={700} defaultValue={c?.caption} placeholder="Their tracked link and “#ad” are added at the end." /></label>
      <label className="field">Image or video URL to post (optional)<input name="asset" type="url" maxLength={500} defaultValue={c?.asset} placeholder="https://example.com/poster.jpg" /></label>
      <label className="field">What prospects see on the sign-up page<textarea name="offer" required minLength={10} maxLength={1000} defaultValue={c?.offer} placeholder="Describe the offer and what happens after they sign up." /></label>
      <label className="field">Where to send them after sign-up (optional)<input name="nextUrl" type="url" maxLength={500} defaultValue={c?.nextUrl} placeholder="https://wa.me/2348012345678" /></label>
      <div className="formrow">{amount("Fee per approved repost (₦)", "fee", c?.fee ?? minFee, minFee)}{amount("Number of reposters", "slots", c?.slots ?? 5, 1, 1000)}</div>
      <div className="formrow">{amount("Bonus per genuine sign-up (₦)", "bonus", c?.bonus ?? minBonus, minBonus)}{amount("Most sign-ups to reward", "maxSignups", c?.maxSignups ?? 50, 0, 100000)}</div>
    </>
  );
}
export function readCampaign(form: HTMLFormElement): CampaignInput {
  const v = values(form);
  return { title: v.text("title"), caption: v.text("caption"), asset: v.text("asset"), offer: v.text("offer"), nextUrl: v.text("nextUrl"), fee: v.number("fee"), slots: v.number("slots"), bonus: v.number("bonus"), maxSignups: v.number("maxSignups") };
}
