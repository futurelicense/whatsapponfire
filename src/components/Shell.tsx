import { Link, useLoaderData, useLocation, useNavigate } from "@tanstack/react-router";
import {
  ChartColumn, Clapperboard, Flame, Handshake, House, Megaphone, Menu, Repeat2, Share2, MessagesSquare, Settings, Trophy, ShieldCheck, ShoppingCart, Users, Wallet, X,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { BRAND } from "@/lib/catalog";
import { setAgeConfirmed, useAgeConfirmed } from "@/lib/age";
import { currentAccount, isAdmin, myCart, unseenMentions } from "@/lib/domain";
import { isRecovering, useStore } from "@/lib/store";
import { supabase } from "@/lib/supabase";
import { Modal, Row } from "./ui";
import { PhotoPicker } from "./whatsappers";
import { useUi } from "./ui-provider";

const MARKET = [
  { to: "/", label: "Home", icon: House },
  { to: "/shoutouts", label: "ShoutOuts", icon: Megaphone },
  { to: "/creators", label: "UGC Creators", icon: Clapperboard },
  { to: "/audience", label: "Fresh WhatsApp Contacts", icon: Users },
  { to: "/fire", label: "Fire Campaigns", icon: Flame },
  { to: "/repost", label: "Repost Campaigns", icon: Repeat2 },
  { to: "/whatsappers", label: "WhatsAppers", icon: Trophy },
  { to: "/chat", label: "Public Chat Rooms", icon: MessagesSquare },
] as const;
const WORKSPACE = [
  { to: "/dashboard", label: "Advertiser Dashboard", icon: ChartColumn },
  { to: "/earn", label: "Become a Partner", icon: Handshake },
  { to: "/reposter", label: "Reposter Hub", icon: Share2 },
  { to: "/earnings", label: "Jobs & Earnings", icon: Wallet },
  { to: "/checkout", label: "Campaign Cart", icon: ShoppingCart },
  { to: "/admin", label: "Admin Console", icon: Settings },
  { to: "/privacy", label: "Privacy & Consent", icon: ShieldCheck },
] as const;

const Brand = ({ tagline }: { tagline?: boolean }) => (
  <Link className="brand" to="/" aria-label={`${BRAND.full} home`}>
    <span className="brandmark"><Flame size={22} /></span>
    <span>{BRAND.first}<span className="green">{BRAND.second}</span>{tagline && <small>THE SOCIAL GROWTH MARKETPLACE</small>}</span>
  </Link>
);

export function Shell({ children }: { children: ReactNode }) {
  const { signIn, toast } = useUi();
  const mode = useLoaderData({ from: "__root__" });
  const navigate = useNavigate();
  const account = useStore(currentAccount);
  const admin = useStore(isAdmin);
  const recovering = useStore(isRecovering);
  const support = useStore((s) => s.settings.support);
  const cartCount = useStore((s) => myCart(s).length);
  const tags = useStore((s) => unseenMentions(s));
  const path = useLocation({ select: (l) => l.pathname });
  const [drawer, setDrawer] = useState(false);
  const [profile, setProfile] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const gated = useAgeConfirmed() === false;

  useEffect(() => setDrawer(false), [path]);
  useEffect(() => {
    if (!drawer) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setDrawer(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [drawer]);

  useEffect(() => { if (recovering) void navigate({ to: "/reset" }); }, [recovering, navigate]);
  useEffect(() => {
    if (!account?.suspended) return;
    void supabase.auth.signOut({ scope: "local" });
    toast("This account has been suspended.");
  }, [account?.suspended, toast]);

  function signOut() {
    void supabase.auth.signOut({ scope: "local" });
    setProfile(false);
    setDrawer(false);
    toast("Signed out");
  }

  // Prospects arriving from a repost see only the offer. Its form asks them to confirm their age.
  if (path.startsWith("/r/"))
    return <main id="main" className="landing">{children}<footer><small>Powered by <Link className="green" to="/">{BRAND.full}</Link> · <Link to="/privacy">Privacy</Link></small></footer></main>;
  return (
    <>
      <div inert={gated}>
        <a className="skip-link" href="#main">Skip to content</a>
        <header>
          <div className="navwrap">
            <Brand tagline />
            <nav aria-label="Main navigation">
              {MARKET.slice(1).filter((l) => l.to !== "/repost" && l.to !== "/fire").map((l) => <Link key={l.to} to={l.to} activeProps={{ className: "active" }}>{l.to === "/audience" ? "Audience" : l.to === "/chat" ? `Live Chat${tags ? ` (${tags})` : ""}` : l.label}</Link>)}
            </nav>
            <div className="navright">
              <Link to="/earn" className="earnlink">Earn with us</Link>
              <button className="button small outline" onClick={() => (account ? setProfile(true) : signIn())}>{account ? account.name.split(" ")[0] : "Sign in"}</button>
              <Link className="cartbtn" to="/checkout" aria-label={`View cart, ${cartCount} item${cartCount === 1 ? "" : "s"}`}><ShoppingCart size={17} /> {cartCount}</Link>
              <button className="menu" aria-label="Open menu" aria-controls="drawer" aria-expanded={drawer} onClick={() => setDrawer(true)}><Menu size={19} /></button>
            </div>
          </div>
        </header>

        {drawer && <div className="drawer-backdrop" onClick={() => setDrawer(false)} />}
        <aside id="drawer" className={`drawer ${drawer ? "open" : ""}`} aria-label="Menu" inert={!drawer}>
          <div className="drawer-head"><Brand /><button ref={closeRef} className="close" aria-label="Close menu" onClick={() => setDrawer(false)}><X size={22} /></button></div>
          <div className="drawer-account">
            {account ? (
              <><h3>{account.name}</h3><p className="meta">{account.state} · @{account.nick}</p><button className="button outline small" onClick={signOut}>Sign out</button></>
            ) : (
              <><strong>Join {BRAND.full}</strong><p className="meta">Book campaigns and join the conversation.</p><button className="button primary small" onClick={() => { setDrawer(false); signIn(); }}>Sign up / sign in</button></>
            )}
          </div>
          {([["MARKETPLACE", MARKET], ["YOUR WORKSPACE", WORKSPACE]] as const).map(([title, links]) => (
            <div className="drawer-section" key={title}>
              <span>{title}</span>
              {links.filter((l) => l.to !== "/admin" || admin).map(({ to, label, icon: Icon }) => (
                <Link key={to} to={to} activeOptions={{ exact: to === "/" }} activeProps={{ className: "active" }} onClick={() => setDrawer(false)}><Icon size={17} /> {label}{to === "/chat" && tags > 0 && ` (${tags})`}</Link>
              ))}
            </div>
          ))}
        </aside>

        {mode !== "live" && <div className="demo-strip"><span className="demo-dot" /> {mode === "test" ? "Test mode · Payments use Paystack test cards. No real money moves." : "Preview · Payments aren’t switched on yet."}</div>}
        <main id="main" tabIndex={-1}><div className="wrap">{children}</div></main>
        <footer>
          <div><Brand /><p>Independent marketplace concept. Not affiliated with or endorsed by WhatsApp or Meta.</p></div>
          <div className="footerlinks">
            <Link to="/shoutouts">Advertise</Link><Link to="/earn">Become a partner</Link><Link to="/whatsappers">WhatsAppers</Link><Link to="/chat">Public chat</Link><Link to="/privacy">Privacy &amp; consent</Link>
            <button className="textbtn" onClick={() => setAgeConfirmed(false)}>Reset age confirmation</button>
          </div>
          <small>© 2026 {BRAND.full}{support && ` · Support: ${support}`}</small>
        </footer>

        {profile && account && (
          <Modal label="My account" onClose={() => setProfile(false)}>
            <h2>My account</h2>
            <PhotoPicker account={account} />
            <Row label="Name">{account.name}</Row>
            <Row label="Chat nickname">{account.nick}</Row>
            <Row label="Email">{account.email}</Row>
            <Row label="Mobile">{account.mobile}</Row>
            <Row label="State">{account.state}</Row>
            <div className="divider" />
            <button className="button primary wide" onClick={() => { setProfile(false); void navigate({ to: "/dashboard" }); }}>Advertiser dashboard</button>
            <button className="button outline wide" onClick={() => { setProfile(false); void navigate({ to: "/earnings" }); }}>Jobs &amp; earnings</button>
            <button className="button outline wide" onClick={() => { setProfile(false); void navigate({ to: "/whatsappers" }); }}>WhatsAppers</button>
            <button className="button outline wide" onClick={signOut}>Sign out</button>
          </Modal>
        )}
      </div>
      {gated && <AgeGate />}
    </>
  );
}

/** A covering layer over an inert page, not a <dialog>: browsers let Esc force a dialog closed. */
function AgeGate() {
  const [denied, setDenied] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
    document.documentElement.classList.add("locked");
    return () => document.documentElement.classList.remove("locked");
  }, []);
  return (
    <div className="agegate">
      <div className="agebox" ref={ref} role="dialog" aria-modal="true" aria-labelledby="age-title" tabIndex={-1}>
        <div className="ageicon">18+</div>
        {denied ? (
          <>
            <h2 id="age-title">Access restricted.</h2>
            <p>Sorry, this platform is only available to people aged 18 or older.</p>
            <button className="button outline wide" onClick={() => setDenied(false)}>Return to age confirmation</button>
          </>
        ) : (
          <>
            <h2 id="age-title">Let’s confirm your age.</h2>
            <p>You must be at least 18 years old to explore {BRAND.full}. Are you 18 or older?</p>
            <button className="button primary wide" onClick={() => setAgeConfirmed(true)}>Yes, I am 18 or older</button>
            <button className="button outline wide" onClick={() => setDenied(true)}>No, I am under 18</button>
            <p className="tiny">This is a self-declaration and not identity verification.</p>
          </>
        )}
      </div>
    </div>
  );
}
