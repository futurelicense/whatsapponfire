import { Link, useLoaderData, useLocation, useNavigate } from "@tanstack/react-router";
import {
  ChartColumn, Clapperboard, Download, Flame, Handshake, House, Megaphone, Menu, Repeat2, Share2, MessagesSquare, Settings, Trophy, ShieldCheck, ShoppingCart, Target, Users, Wallet, X,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { BRAND } from "@/lib/catalog";
import { setAgeConfirmed, useAgeConfirmed } from "@/lib/age";
import { currentAccount, isAdmin, myCart, unseenMentions } from "@/lib/domain";
import { install, startServiceWorker, useInstall } from "@/lib/install";
import { isRecovering, useStore } from "@/lib/store";
import { supabase } from "@/lib/supabase";
import { countVisitor } from "@/lib/visitor";
import { Avatar, Modal, Row } from "./ui";
import { PhotoPicker } from "./whatsappers";
import { useUi } from "./ui-provider";

const NAV = [
  { to: "/whatsapp-ads", label: "WhatsApp Ads" },
  { to: "/creators", label: "UGC Creators" },
  { to: "/audience", label: "Audience" },
  { to: "/whatsappers", label: "WhatsAppers" },
  { to: "/chat", label: "Live Chat" },
] as const;
/** The menu, in the order people use it. `for` limits a link to members or admins. */
const MENU = [
  { title: "Your account", links: [
    { to: "/dashboard", label: "My campaigns", icon: ChartColumn, for: "member" },
    { to: "/earnings", label: "Jobs & earnings", icon: Wallet, for: "member" },
    { to: "/admin", label: "Admin Console", icon: Settings, for: "admin" },
  ] },
  { title: "Advertise", links: [
    { to: "/whatsapp-ads", label: "WhatsApp Ads", icon: Megaphone },
    { to: "/creators", label: "UGC Creators", icon: Clapperboard },
    { to: "/audience", label: "Fresh WhatsApp Contacts", icon: Users },
    { to: "/fire", label: "Fire Campaigns", icon: Flame },
    { to: "/repost", label: "Repost Campaigns", icon: Repeat2 },
    { to: "/checkout", label: "Cart", icon: ShoppingCart },
  ] },
  { title: "Earn", links: [
    { to: "/whatsappers", label: "WhatsAppers", icon: Trophy },
    { to: "/quests", label: "Quests", icon: Target },
    { to: "/earn", label: "Become a partner", icon: Handshake },
    { to: "/reposter", label: "Get paid to repost", icon: Share2 },
  ] },
  { title: "Community", links: [
    { to: "/chat", label: "Live chat rooms", icon: MessagesSquare },
  ] },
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
  const confirmed = useAgeConfirmed(), gated = confirmed === false;
  const installable = useInstall();
  const [howTo, setHowTo] = useState(false);
  const badge: Partial<Record<string, number>> = { "/chat": tags, "/checkout": cartCount };

  useEffect(startServiceWorker, []);
  useEffect(() => { if (confirmed) void countVisitor(); }, [confirmed]);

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

  // People arriving from a repost or a quest see only the offer. Its form asks them to confirm their age.
  if (path.startsWith("/r/") || path.startsWith("/q/"))
    return <main id="main" className="landing">{children}<footer><small>Powered by <Link className="green" to="/">{BRAND.full}</Link> · <Link to="/privacy">Privacy</Link></small></footer></main>;
  return (
    <>
      <div inert={gated}>
        <a className="skip-link" href="#main">Skip to content</a>
        <header>
          <div className="navwrap">
            <Brand tagline />
            <nav aria-label="Main navigation">
              {NAV.map((l) => <Link key={l.to} to={l.to} activeProps={{ className: "active" }}>{l.label}{l.to === "/chat" && tags > 0 && ` (${tags})`}</Link>)}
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
              <>
                <div className="drawer-me"><Avatar id={account.id} name={account.name} photo={account.photo} /><div><h3>{account.name}</h3><p className="meta">@{account.nick}</p></div></div>
                <div className="rowactions"><button className="button outline small" onClick={() => { setDrawer(false); setProfile(true); }}>My account</button><button className="button outline small" onClick={signOut}>Sign out</button></div>
              </>
            ) : (
              <><strong>Join {BRAND.full}</strong><p className="meta">Book campaigns, earn and join the conversation.</p><button className="button primary wide" onClick={() => { setDrawer(false); signIn(); }}>Sign up / sign in</button></>
            )}
          </div>
          <nav aria-label="Menu" className="drawer-links">
            <div className="drawer-section"><Link to="/" activeOptions={{ exact: true }} activeProps={{ className: "active" }} onClick={() => setDrawer(false)}><House size={18} /> Home</Link></div>
            {MENU.map(({ title, links }) => {
              const shown = links.filter((l) => !("for" in l) || (l.for === "admin" ? admin : account));
              return shown.length > 0 && (
                <div className="drawer-section" key={title}>
                  <span>{title}</span>
                  {shown.map(({ to, label, icon: Icon }) => (
                    <Link key={to} to={to} activeProps={{ className: "active" }} onClick={() => setDrawer(false)}><Icon size={18} /> {label}{Boolean(badge[to]) && <b className="count">{badge[to]}</b>}</Link>
                  ))}
                </div>
              );
            })}
          </nav>
          <div className="drawer-foot">
            {installable && <button className="button outline wide" onClick={() => { setDrawer(false); if (installable === "prompt") install(); else setHowTo(true); }}><Download size={17} /> Install the app</button>}
            <Link to="/privacy" onClick={() => setDrawer(false)}><ShieldCheck size={15} /> Privacy &amp; consent</Link>
          </div>
        </aside>

        {mode !== "live" && <div className="demo-strip"><span className="demo-dot" /> {mode === "test" ? "Test mode · Payments use Paystack test cards. No real money moves." : "Preview · Payments aren’t switched on yet."}</div>}
        <main id="main" tabIndex={-1}><div className="wrap">{children}</div></main>
        <footer>
          <div><Brand /><p>Independent marketplace concept. Not affiliated with or endorsed by WhatsApp or Meta.</p></div>
          <div className="footerlinks">
            <Link to="/whatsapp-ads">WhatsApp Ads</Link><Link to="/earn">Become a partner</Link><Link to="/whatsappers">WhatsAppers</Link><Link to="/quests">Quests</Link><Link to="/chat">Public chat</Link><Link to="/privacy">Privacy &amp; consent</Link>
            <button className="textbtn" onClick={() => setAgeConfirmed(false)}>Reset age confirmation</button>
          </div>
          <small>© 2026 {BRAND.full}{support && ` · Support: ${support}`}</small>
        </footer>

        {howTo && (
          <Modal label="Install the app" onClose={() => setHowTo(false)}>
            <h2>Install the app</h2>
            <ol className="list"><li>Open this page in Safari.</li><li>Tap the Share button.</li><li>Choose “Add to Home Screen”, then “Add”.</li></ol>
          </Modal>
        )}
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
