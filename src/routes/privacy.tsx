import { createFileRoute } from "@tanstack/react-router";
import { PageHead, pageTitle } from "@/components/ui";
import { useStore } from "@/lib/store";

export const Route = createFileRoute("/privacy")({ head: () => pageTitle("Privacy & consent"), component: Privacy });

function Privacy() {
  const support = useStore((s) => s.settings.support);
  return (
    <>
      <PageHead tag="Privacy & consent" title="Permission comes first.">What we store, and who can see it.</PageHead>
      <div className="card">
        <h3>How we handle information</h3>
        <ul className="list">
          <li>Your account details, cart, orders, applications, payout requests and messages are stored in our database, hosted by Supabase in Frankfurt, Germany.</li>
          <li>Your name, email, mobile number and orders are visible to you and our admins. A partner you book sees your business name and campaign brief, including any file and brand contact number you add to it, but not your account email or number.</li>
          <li>Approved partner profiles and public chat messages, including your nickname, are visible to everyone.</li>
          <li>We don’t connect to WhatsApp, scrape contacts or send messages.</li>
          <li>Phone numbers in our contact packages are loaded by our admins and sold once per package to a paying business. If your number is listed and you want it removed, contact us and we’ll take it out of unsold lists.</li>
          <li>If you open a link shared by a reposter, we record the visit with a random ID kept in your browser, and a scrambled form of your network address used to spot fake sign-ups.</li>
          <li>If you sign up on one of those pages, the brand named there and our admins can see your name, phone number and email. The reposter sees only that someone signed up.</li>
          <li>If you order, sign up, join or book through a quest link, our admins see your name, phone number and request, and pass them to the business named on the page so it can serve you. The person who shared the link sees only that someone did so, when, and whether it counted.</li>
          <li>Screenshots sent as proof of a repost are visible to the reposter, the brand and our admins.</li>
          <li>When you confirm your age, we count your browser once, using a random ID and a scrambled form of your network address. The count shows our admins how many people visit, not who they are.</li>
          <li>You can chat as a guest. We show the name you choose, and keep a random ID and a scrambled form of your network address to limit spam and block abuse.</li>
          <li>If you join WhatsAppers, your nickname, profile picture, approved referrals and cash-outs appear on the public leaderboard. Whoever invited you can see that someone joined and whether it earned them a reward, but not who you are or what you bought.</li>
          <li>Your profile picture is public. It also appears beside your chat messages, and you can remove it at any time.</li>
          <li>Payments are handled by Paystack. They receive your billing email and order amount, and you give your card details to them, not to us.</li>
          <li>Partners’ bank details are visible only to them and our admins, and are used to send payouts. We check the account name, and send payouts, through Paystack.</li>
        </ul>
        {support && <p>To see, correct or delete your data, email {support}.</p>}
      </div>
    </>
  );
}
