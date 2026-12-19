import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { values } from "@/components/admin/shared";
import { useUi } from "@/components/ui-provider";
import { signUpProspect, trackClick } from "@/lib/api";
import { BRAND } from "@/lib/catalog";
import { supabase } from "@/lib/supabase";
import { visitor } from "@/lib/visitor";

/** Where a reposter's link leads. Rendered on the server so WhatsApp can show a preview; the click is counted only once it opens in a browser. */
export const Route = createFileRoute("/r/$code")({
  loader: async ({ params }) => {
    const { data, error } = await supabase.rpc("repost_offer", { p_code: params.code });
    if (error) throw error;
    return data as { brand: string; title: string; offer: string } | null;
  },
  head: ({ loaderData: o }) => ({
    meta: o
      ? [{ title: `${o.title} | ${o.brand}` }, { name: "description", content: o.offer.slice(0, 160) }, { property: "og:title", content: o.title }, { property: "og:description", content: o.offer.slice(0, 160) }, { name: "robots", content: "noindex" }]
      : [{ title: BRAND.full }, { name: "robots", content: "noindex" }],
  }),
  component: Offer,
  errorComponent: () => <div className="card empty"><h1>We couldn’t load this offer</h1><p>Check your connection and reload the page.</p></div>,
});

function Offer() {
  const offer = Route.useLoaderData();
  const { code } = Route.useParams();
  const { run, busy } = useUi();
  const [stage, setStage] = useState("clicked");
  const [next, setNext] = useState("");
  useEffect(() => {
    if (!offer) return;
    // Wait for any saved sign-in, so a reposter checking their own link isn't counted.
    void supabase.auth.getSession().then(() => trackClick(code, visitor())).then(setStage, (e) => console.error("Click not recorded:", e));
  }, [code, offer]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const v = values(e.currentTarget);
    let to = "";
    if (await run(async () => { to = await signUpProspect(code, visitor(), { name: v.text("name"), phone: v.text("phone"), email: v.text("email"), consent: v.checked("consent") }); })) {
      setNext(to);
      setStage("signed up");
    }
  }
  if (!offer || stage === "closed") return <div className="card empty"><h1>This offer has ended</h1><p>The campaign behind this link is closed.</p></div>;
  return (
    <div className="card">
      <div className="eyebrow">Sponsored by {offer.brand}</div>
      <h1>{offer.title}</h1>
      <p className="offertext">{offer.offer}</p>
      {stage === "signed up" ? (
        <div role="status">
          <h2>You’re signed up.</h2>
          <p>{offer.brand} has your details and will be in touch.</p>
          {/^https?:\/\//i.test(next) && <a className="button primary wide" href={next} rel="noopener noreferrer">Continue to {offer.brand}</a>}
        </div>
      ) : (
        <form className="fields" onSubmit={submit}>
          {stage === "own" && <p className="info">This is your own campaign link. Your visits aren’t counted.</p>}
          <label className="field">Your name<input name="name" required maxLength={80} autoComplete="name" /></label>
          <label className="field">Phone number<input name="phone" type="tel" required maxLength={20} autoComplete="tel" placeholder="0801 234 5678" /></label>
          <label className="field">Email (optional)<input name="email" type="email" maxLength={200} autoComplete="email" /></label>
          <label className="check"><input type="checkbox" name="consent" required /> I’m 18 or older, and I agree that {offer.brand} may contact me about this offer.</label>
          <button className="button primary" type="submit" disabled={busy || stage === "own"}>{busy ? "Please wait…" : "Sign up"}</button>
        </form>
      )}
    </div>
  );
}
