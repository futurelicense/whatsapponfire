import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ChartColumn, ChevronRight, Download, LogOut, ShieldCheck, ShoppingCart, Target, Trophy, Wallet, Settings, UserRound } from "lucide-react";
import { useState } from "react";
import { Loaded } from "@/components/RequireAccount";
import { Modal, PageHead, pageTitle, Row } from "@/components/ui";
import { useUi } from "@/components/ui-provider";
import { PhotoPicker } from "@/components/whatsappers";
import { setAgeConfirmed } from "@/lib/age";
import { currentAccount, isAdmin } from "@/lib/domain";
import { install, useInstall } from "@/lib/install";
import { useStore } from "@/lib/store";
import { supabase } from "@/lib/supabase";
export const Route = createFileRoute("/account")({ head: () => pageTitle("Your account"), component: AccountPage });
const links = [
  { to: "/dashboard", label: "My campaigns", text: "Orders, payments & delivery", icon: ChartColumn },
  { to: "/earnings", label: "Jobs & earnings", text: "Your work, balance & withdrawals", icon: Wallet },
  { to: "/whatsappers", label: "WhatsAppers wallet", text: "Referrals, rewards & your link", icon: Trophy },
  { to: "/quests", label: "My quests", text: "Opportunities & your progress", icon: Target },
  { to: "/checkout", label: "My cart", text: "Review your next campaign", icon: ShoppingCart },
] as const;
function AccountPage() {
  const account = useStore(currentAccount), admin = useStore(isAdmin), support = useStore((s) => s.settings.support);
  const { signIn, run } = useUi();
  const navigate = useNavigate(), installable = useInstall();
  const [howTo, setHowTo] = useState(false);
  async function signOut() {
    if (await run(async () => { const { error } = await supabase.auth.signOut({ scope: "local" }); if (error) throw error; }, "Signed out")) void navigate({ to: "/account" });
  }
  return <>
    <PageHead tag="Your space" title={account ? `Hi, ${account.name.split(" ")[0]}.` : "Make yourself at home."}>Your campaigns, work and rewards, all in one place.</PageHead>
    <Loaded>{account ? <section className="card account-profile"><PhotoPicker account={account} /><div><h2>{account.name}</h2><p>@{account.nick}</p></div>
      <details><summary>Personal details</summary><Row label="Email">{account.email}</Row><Row label="Mobile">{account.mobile}</Row><Row label="State">{account.state}</Row></details>
    </section> : <section className="card account-welcome"><span className="tileicon"><UserRound size={25} /></span><h2>Your next move starts here.</h2><p>Sign in to follow your campaigns, manage your work and keep track of rewards.</p><button className="button primary wide" onClick={() => signIn()}>Sign in</button><button className="button outline wide" onClick={() => signIn(undefined, "signup")}>Create an account</button></section>}</Loaded>
    <div className="account-links">{links.map(({ to, label, text, icon: Icon }) => <Link to={to} key={to}><span className="account-link-icon"><Icon size={21} /></span><span><strong>{label}</strong><small>{text}</small></span><ChevronRight size={18} aria-hidden="true" /></Link>)}
      {admin && <Link to="/admin"><span className="account-link-icon"><Settings size={21} /></span><span><strong>Admin console</strong><small>Manage marketplace operations</small></span><ChevronRight size={18} /></Link>}
    </div>
    <section className="card account-settings"><h3>App & preferences</h3>
      {installable && <button className="settings-action" onClick={() => installable === "prompt" ? install() : setHowTo(true)}><Download size={20} /> Install OnFire <ChevronRight size={18} /></button>}
      <Link className="settings-action" to="/privacy"><ShieldCheck size={20} /> Privacy & consent <ChevronRight size={18} /></Link>
      <button className="settings-action" onClick={() => setAgeConfirmed(false)}>Review age confirmation <ChevronRight size={18} /></button>
      {support && <p className="meta">Need help? {support}</p>}
      {account && <button className="settings-action signout" onClick={() => void signOut()}><LogOut size={20} /> Sign out</button>}
    </section>
    {howTo && <Modal label="Install OnFire" onClose={() => setHowTo(false)}><h2>Keep OnFire close.</h2><p>Open this site in Safari, tap Share, then choose “Add to Home Screen”.</p></Modal>}
  </>;
}
