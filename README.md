# WhatsAppOnFire

TanStack Start (React) frontend with a Supabase backend for the WhatsApp advertising, UGC and audience marketplace.
Buyers pay through Paystack. Partners are paid by bank transfer, recorded in the Admin Console.

```sh
npm install
npm run dev          # http://localhost:3000
npm run typecheck
npm test             # database rules and permissions; every test is rolled back
npm run build && npm start
```

## Setup

`.env.local` (never commit it):

```
VITE_SUPABASE_URL=
VITE_SUPABASE_PUBLISHABLE_KEY=
SUPABASE_DB_HOST=        # session pooler host
SUPABASE_DB_USER=        # postgres.<project ref>
SUPABASE_DB_PASSWORD=    # used by scripts and tests only
PAYSTACK_SECRET_KEY=     # sk_test_… or sk_live_…
PAYMENTS_SERVER_TOKEN=   # written by `npm run db:payments-key`
```

To host the app, set the two `VITE_` values, `PAYSTACK_SECRET_KEY`, `PAYMENTS_SERVER_TOKEN` and `SITE_URL` (for example
`https://example.com`). Never give `PAYSTACK_SECRET_KEY` or `PAYMENTS_SERVER_TOKEN` a `VITE_` name: that would publish them.
Without a Paystack key, the app works but nobody can pay.

```sh
npm run db:migrate                            # apply new files in supabase/migrations
npm run db:payments-key                       # once, lets the web server record payments
npm run db:make-admin -- someone@example.com  # after that person has signed up
```

In Supabase > Authentication: set up custom SMTP (the built-in sender is for testing only), and set the Site URL and
redirect URLs to the deployed address, including `/reset`.

## Payments

In Paystack > Settings > API Keys & Webhooks, set the webhook URL to `https://<your site>/api/paystack/webhook`. It confirms
payments when a buyer closes the tab early. Paystack can't reach localhost, where orders are confirmed when the buyer returns.

- An order starts as "Awaiting payment". Partners see it only once Paystack confirms the exact amount.
- A second payment for one order is marked "Duplicate", and an unexpected amount "Review". An admin refunds those under Payments & refunds.
- Refunds go through Paystack: open the item under its orders tab and choose "Cancel and refund". Under Money > Refunds,
  "Check with Paystack" reconciles an attempt, "Retry refund" starts a new attempt only after Paystack confirms failure,
  and "Provide bank details" continues a refund that needs the customer's account. Confirm those details directly with the customer.
  Pending or uncertain attempts keep their reference so retrying cannot send the same refund twice.
- A withdrawal is a request. An admin pays it under Money > Withdrawals through Paystack Transfers (which must be enabled on the
  Paystack account, with money in its balance), or records a transfer made by hand. Each attempt has one reference, so it can't be
  sent twice. If Paystack asks for a code, the admin enters it there.
- With a live key, sample profiles can't be bought. Delete or reject them before launch.

`PAYSTACK_BASE_URL` points the server at a stand-in for testing.

## Reposts

A brand pays for a number of reposts plus a bonus for each sign-up. Approved partners join, share their own `/r/<code>` link
and upload proof. Admins set the minimums and commission, launch campaigns, and approve proofs and bonuses before anyone is paid.
Ending a campaign refunds what wasn't spent. Reposters never see a prospect's name or number.

## Contact packages

Admins create a package (location, interest, prices, smallest order, how many are available) and load its numbers. Buyers see the
typed figure less what's been sold or is held by an unpaid order, which holds its share for an hour. It can be more than the numbers
loaded: a paid order then waits, oldest first, until an admin adds the rest. Loading more numbers than the figure raises it. Each
number is sold once per package. A buyer can copy a complete list once; another copy needs an admin's approval. Only load numbers
of people who agreed to be contacted.

## WhatsAppers

Members join at `/whatsappers` and share `/w/<code>`. Admins open a round with a pot and a fixed reward. A referral counts on the
person's first paid order (at or above the round's minimum) or first approved repost. Its reward is set aside from the pot and paid
into the WhatsApper's wallet once an admin approves it. A refund undoes it. The wallet is separate from partner earnings and has
its own smallest withdrawal (Prices & settings). One level only: nobody earns from their referrals' referrals.

## Quests

Admins run these for brands (Admin > WhatsAppers > Quests). A quest has a target of orders, sign-ups, new members, attended bookings or closed
deals, a reward for each, a bonus for reaching the target, and a number of places. It can repeat weekly. WhatsAppers opt in at `/quests` and share
`/q/<code>`, where customers order, sign up, join or pick a time. Sign-up and member quests can send them on to the brand's own page or group. The admin passes customers to the brand, then confirms each result, which pays the
WhatsAppers wallet. Booking and deal quests need times added before they can open. Times are in Lagos time.

## Installable app

`public/manifest.webmanifest` and `public/sw.js` make the site installable. The service worker keeps only build files and an
offline page. Pages and data always come from the network. It runs in production builds, not `npm run dev`.

## Visitor count

The overview's "Visitors aged 18+" counts each browser once, when it passes the age check. Clearing browser data counts again.

## Chat

Guests can post with a name they choose, but can't tag people or share links. Admins can block a guest or turn guest chat off in Settings.

## How it fits together

- `supabase/migrations/`: tables, row level security, and one function per action. The database decides prices, balances and permissions; browsers can't write to tables.
- `src/server/paystack.ts`: everything that talks to Paystack. `src/lib/payments.ts` is how the browser reaches it.
- `src/lib/api.ts`: calls those functions.
- `src/lib/store.ts`: one in-memory copy of what this user may see, reloaded when the database says a table changed.
- `src/lib/domain.ts`: types and calculations for display.
