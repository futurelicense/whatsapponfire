import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect } from "react";
import { Avatar } from "@/components/ui";
import { useUi } from "@/components/ui-provider";
import { trackInvite } from "@/lib/api";
import { BRAND } from "@/lib/catalog";
import { currentAccount } from "@/lib/domain";
import { getSiteUrl } from "@/lib/site";
import { useStore } from "@/lib/store";
import { supabase } from "@/lib/supabase";
import { rememberInvite, visitor } from "@/lib/visitor";

/** Where a WhatsApper's link leads. Rendered on the server so WhatsApp shows a preview; opens are counted only in a browser. */
export const Route = createFileRoute("/w/$code")({
  loader: async ({ params }) => {
    const [{ data }, site] = await Promise.all([supabase.rpc("whatsapper_invite", { p_code: params.code }), getSiteUrl()]);
    return { invite: data as { nick: string; photo: string | null } | null, site };
  },
  head: ({ loaderData: d }) => {
    const title = d?.invite ? `${d.invite.nick} invited you to ${BRAND.full}` : BRAND.full, text = "Advertise on WhatsApp Status, hire creators, or get paid to share. Join free.";
    return { meta: [{ title }, { name: "description", content: text }, { property: "og:title", content: title }, { property: "og:description", content: text }, ...(d?.site ? [{ property: "og:image", content: `${d.site}/share.jpg` }] : []), { name: "robots", content: "noindex" }] };
  },
  component: Invite,
});

function Invite() {
  const { invite } = Route.useLoaderData();
  const { code } = Route.useParams();
  const { signIn } = useUi();
  const navigate = Route.useNavigate();
  const account = useStore(currentAccount);
  const ready = useStore((s) => s.status === "ready");
  useEffect(() => {
    if (!invite) return;
    void supabase.auth.getSession().then(({ data }) => {
      if (!data.session) rememberInvite(code); // Only new members can be referred.
      return trackInvite(code, visitor());
    }).catch((e) => console.error("Invite not recorded:", e));
  }, [code, invite]);
  return (
    <div className="invite card">
      {invite ? <><Avatar id={code} name={invite.nick} photo={invite.photo} /><div className="eyebrow">You’re invited</div><h1>{invite.nick} wants you <span className="green">on fire.</span></h1></> : <h1>Welcome to <span className="green">{BRAND.full}</span></h1>}
      <p>Get your business seen on WhatsApp Status, hire creators for video ads, or get paid to share. Joining is free.</p>
      <div className="actions centered">
        {account ? <Link className="button primary" to="/whatsappers">You’re already a member. Get your own link</Link>
          : <button className="button primary" disabled={!ready} onClick={() => signIn(() => void navigate({ to: "/" }))}>Join free</button>}
        <Link className="button outline" to="/">Look around first</Link>
      </div>
      {invite && <p className="tiny">{invite.nick} may earn a reward if you take part. It costs you nothing extra.</p>}
    </div>
  );
}
