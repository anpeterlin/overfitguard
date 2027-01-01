# How the server side works

Static pages plus small functions in `/api`, on Vercel. Supabase holds accounts and records, Stripe takes payments, Resend
sends email. No packages: everything uses what Node.js has built in. The tools themselves run in the visitor's browser and
send no client files; the one exception is issuing a Verified Report, which sends a return series once and keeps none of it.

- The database, with every table, permission and clean-up job: [`db/schema.sql`](db/schema.sql).
- Settings: [`.env.example`](.env.example). `GET /api/health?deep=1` says whether they are all there and everything answers.
- Tests: `node --test api/_lib/*.test.mjs` and `for f in web/_parity/check_*.mjs; do node --test $f; done`. They run on every change.
- What was wrong before, and must not come back: `api/_lib/audit.test.mjs`.

## What each address does (`/api`)

| Address | Who may call it | What it does |
|---|---|---|
| `signin` | anyone, with limits | emails a one-time code and link |
| `account` | signed in | everything on `/account`: purchases, invoices, colleagues, seals, firm name, reminders, deletion |
| `admin` | the owner | everything on `/admin`; gives and takes back free access |
| `checkout` | signed in | starts a Stripe payment |
| `portal` | signed in | opens Stripe's page for cards, invoices and cancelling |
| `stripe-webhook` | Stripe, signed | stores who has Pro, sends the emails after a sale, refund, dispute or failed payment |
| `email-events` | Resend, signed | marks an email that bounced |
| `seal` | signed in; anyone to look up one seal | signs the fingerprint of a finished file; gives anyone the signed record, signature and timestamp of a seal |
| `entitlement` | signed in | does this person have Pro? `{email, pro, plan, status, pro_until}` |
| `history` | signed in, Pro to save | summaries of past audits |
| `attest`, `verify`, `attest-keys`, `transparency` | Pro to issue; the rest anyone | Verified Reports: issue, check, public keys, the public list |
| `lead` | anyone, with limits | the contact form |
| `visit`, `proof-check`, `log-client-error` | anyone | page totals, count of finished checks, browser errors |
| `renewal-reminders` | Vercel's daily schedule | reminders, a check that everyone with Pro still has it in Stripe, the owner's Monday summary, alerts |
| `health` | anyone | is it working? `?deep=1` checks the database, Stripe, the settings, the seals and the daily job |

## Rules that keep it right

- **Signing in** goes through the person's inbox: a code or a link. A sign-in made with a password is refused (`callerOf` in `_lib/auth.mjs`). The link
  is `/account#signin=<token>` or `/web/#signin=<token>`; opening it spends nothing, because mail scanners open links. Keep click tracking off in Resend.
- **An outage is never an answer.** If we can't check something we say so (503); we don't say "signed out", "no purchase" or "empty".
- **Stripe is the record of who paid.** `_lib/coverage.mjs` works out what each toolkit purchase covers each time it is asked. Pro is stored in
  `entitlements`, but the stored value always comes from asking Stripe, not from an event (`_lib/entitlements.mjs`). Stripe finds a buyer only by the
  exact spelling of their address, so the webhook notes each spelling in `buyers`. Stripe stops telling us about a change after 3 days, so the daily job asks
  again about everyone who has Pro (`_lib/procheck.mjs`).
- **Access runs to the end of its last day, in Chicago** (`_lib/dates.mjs`). A bank payment's 12 months start on the day it arrives. Stripe's lists don't
  keep that day, so the webhook notes it in `bank_payments`.
- **One subscription for each person.** Checkout asks Stripe first, and closes payment pages left open earlier. If two exist all the same, the owner is told.
- **Deleting an account** is refused while a subscription renews or a bank payment is on its way. It marks the person's purchases, payments and Stripe customer
  numbers as closed in `purchase_rules`, all in one step (`close_account` in `db/schema.sql`). If they buy again later, they are a customer like any other. News from Stripe about them later is handled, but their address isn't stored again (`leftUs` in `_lib/coverage.mjs`).
- **Access before email.** The webhook stores access first. If an email then fails, it answers 500 so that Stripe calls again; emails that went out
  are remembered in `email_log.key` and are not repeated.
- **Every outside call has a time limit** (`_lib/net.mjs`).
- **Lists are read to the end.** The database returns at most 1,000 rows at a time; `db.select` reads the rest.
- **"Add 12 months"** on the account page (Stripe metadata `renew=true`) carries on from the purchase that ends first, with its strategy. A purchase made
  on a tool page is a new one. The first performance file or fact sheet ties a purchase to its strategy, in `purchase_rules`.
- **Limits** against abuse are per visitor and per inbox (`_lib/ratelimit.mjs`, `_lib/signin.mjs`), and only one-way codes are kept, for 2 days.
- **Our email plan allows so many emails a day**, sign-in codes included: `EMAIL_DAILY_LIMIT`, 100 unless set. Raise it when the plan at Resend is upgraded. Each
  kind of request can use only part of it (`SHARE` in `_lib/email.mjs`), and one internet address at most 40 sign-in emails a day, so customers can still sign in and get their receipts. People with many addresses could still use it up: the cure is a larger plan. Supabase's own mailer goes through the same plan and has
  its own limit in Supabase's settings: keep that one low.
- **Signing in is hard to block for a stranger.** The more often an address is asked for in a day, the longer we leave between emails, and meanwhile the newest code still works. A
  browser that has signed in before holds a code (`deviceCode`) that gives it turns of its own.
- **Reminders** are claimed in `renewal_notices` before they are sent and marked `sent_at` after. One that was claimed and not marked goes out the next day.
- **Browsers may only talk to us.** The Content-Security-Policy in `vercel.json` allows background requests to our own address and Supabase only. It can't stop a page from opening another website, so our code must
  never put anything from a customer's file in an address.

## Two sites, one server

www.overfitguard.com and www.obeloro.com are one project: the same functions, accounts and database. `vercel.json` decides by host which pages an
address opens (`web/` or `obeloro/`); scripts and styles in `web/` serve both. On the server `_lib/brand.mjs` reads the host, and nothing else from the
request, to choose the name, links and product. In the browser `web/brand.js` does; only Obeloro's pages load it. An address Obeloro doesn't have
goes to `/api/not-found`, which answers 404 with `obeloro/404.html`.

- **What a toolkit covers** (`coversOf` in `_lib/brand.mjs`): Stripe metadata `plan=obeloro` covers fee files. `plan=support_file` covers fee files and one
  strategy, unless it is stamped `covers=strategy`. Free access says which in the first word of its note: `[obeloro]` or `[overfitguard]`, or neither for both.
- **The switch** is the setting `OBELORO_OPEN=true`. Until then Obeloro's toolkit can't be bought, and OverfitGuard's toolkit covers both. From then on
  OverfitGuard's is stamped `covers=strategy`. Toolkits from before keep both until they end. Turning it off again stops new Obeloro sales and changes nothing already sold.
- **The pages** change in one commit, "Open Obeloro: ...". Release it together with the switch: the switch alone would sell strategy-only toolkits on pages that still promise the fee tools.
- **Emails** about an Obeloro purchase, or started on Obeloro, carry its name and links. The address is still overfitguard.com's.
- **Seals** made on Obeloro have their own wording (version 2), and either site can check both.
- To try it: `node tools/mock-site.mjs`, then `http://obeloro.localhost:<port>`; add `OBELORO_OPEN=true` to see it open.

## Every automatic email

| When | To | Where the wording is |
|---|---|---|
| Signing in | customer | `signin.mjs` |
| First sign-in | customer | `letters.mjs` accountCreated |
| Toolkit bought (with invoice links) | customer and owner | `letters.mjs` toolkitPurchase, `sale.mjs` |
| Bank payment arrived for a closed order: refund it | customer and owner | `letters.mjs` paidAfterClosing, `sale.mjs` |
| Bank payment started / failed | customer (and owner if it failed) | `letters.mjs` |
| Pro or Team bought: renewal terms | customer and owner | `renewals.mjs` |
| Manager Verification bought | customer and owner | `sale.mjs` |
| Subscription renews soon | customer | `renewals.mjs` |
| Toolkit ends in 30 days, in 7 days, has ended | customer | `letters.mjs` toolkitEnding |
| Refund, subscription payment failed, cancelled, ended | customer and owner | `letters.mjs`, `lifecycle.mjs` |
| Payment disputed, dispute closed; someone has two subscriptions | owner | `lifecycle.mjs` |
| Pro and Stripe disagreed about a customer | owner | `renewal-reminders.mjs` |
| Added to a firm's toolkit | colleague | `letters.mjs` personAdded |
| Quarter is over (only if they asked) | customer | `letters.mjs` quarterReminder |
| Contact form sent | sender and owner | `letters.mjs`, `lead.mjs` |
| Account deleted (not logged, so no address is kept) | customer | `letters.mjs` |
| Monday summary; alert on other days if something is broken or an email didn't arrive | owner | `overview.mjs` |

Each send is noted in `email_log` (address, kind, time, accepted or not, bounced or not; never the contents). For someone who deleted their account the address is
`deleted`.

At checkout every subscriber ticks the renewal terms (`renewalConsent` in `_lib/stripe.mjs`), and is reminded before a renewal: yearly plans 15 to 40
days ahead, monthly plans once a year. State auto-renewal laws (for example California Bus. & Prof. Code 17602 and New York GBL 527-a) set these
windows: check them before changing the timing or the wording in `_lib/renewals.mjs`.

## Connections to keep

- **Stripe webhook** `https://www.overfitguard.com/api/stripe-webhook`: `checkout.session.completed`, `checkout.session.async_payment_succeeded`,
  `checkout.session.async_payment_failed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`,
  `charge.refunded`, `charge.dispute.created`, `charge.dispute.closed`, `invoice.payment_failed`.
- **Resend webhook** `https://www.overfitguard.com/api/email-events`: `email.bounced`, `email.complained`, `email.failed`, `email.suppressed`.
- **UptimeRobot** looks for `"ok":true` at `/api/health?deep=1` every 5 minutes.
- **Supabase**: email sign-in on, "confirm email" on, sender = Resend (the fallback if our own sign-in email can't go out).

## Seals and Verified Reports

Both are signed with an Ed25519 key (`ATTEST_SIGNING_KEY`, server only). Public keys are at `/api/attest-keys` and in
[`.well-known/attest-keys.json`](.well-known/attest-keys.json); [KEYS.md](KEYS.md) explains changing them. Each also gets a timestamp (RFC 3161) from an outside
company when one answers. The wording signed into a record (`SEAL_SCOPE`, `SCOPE_BY_VERSION`) is append-only: never edit a published version.
For a Verified Report the server runs the audit again itself, so a browser can't claim a pass. `tools/check-seal.mjs` checks a sealed file without our servers; it carries its own
copy of the seal's wording, and a test keeps it the same as `web/proof-seal.js`. A timestamping service can also answer with a refusal: `granted` in `_lib/timestamp.mjs` tells the two apart.
