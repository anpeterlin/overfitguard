# OverfitGuard backend (accounts, entitlement, billing)

A minimal, provider-agnostic backend that turns the bypassable client-side "Pro" flag into a real,
server-verified entitlement. **No runtime dependencies** — Node built-ins only. It runs as Vercel
serverless functions under `/api`, backed by Supabase (Postgres + Auth) and Stripe (payments).

> Status: the code and full local test suite are complete and green. It goes **live** the moment the
> Tier-0 env vars are set (see below) — no code changes needed.

## Endpoints (`/api`)

| Route | Method | Purpose |
|---|---|---|
| `/api/health` | GET | Liveness probe → `{ ok: true }` |
| `/api/stripe-webhook` | POST | Stripe webhook. Verifies the `Stripe-Signature` over the **raw** body, asks Stripe what that person has now, and upserts the entitlement in Supabase. |
| `/api/entitlement` | GET | The gate. Reads the caller's Supabase access token (`Authorization: Bearer <jwt>`), verifies it, and returns `{ pro, plan, status }`. |
| `/api/attest-keys` | GET | PUBLIC. The Ed25519 public keys reports are signed with (`{algorithm, keys:{key_id:pem}}`), so anyone can verify an attestation independently and rotated-away keys still verify old reports. Public keys only — no secrets. |
| `/api/attest` | POST / GET | Verified Report attestations (paid feature). POST takes the raw **returns** and **re-runs the audit server-side** (`api/_lib/recompute.mjs`, using the same `web/overfitguard.js` engine) to derive the verdict, metrics, and commitment itself — the client **cannot** forge a pass. Issues an Ed25519-signed attestation only when the server-recomputed verdict is `LIKELY_REAL`. GET lists the caller's own. The submitted returns are processed in memory and **discarded** (never logged or persisted); only the summary + commitment hash are stored, and the owner's email never appears on the public record. |

## How Pro is enforced (replaces the bypassable flag)

1. User signs in with Supabase (email magic-link) → the browser holds a Supabase **access token (JWT)**.
2. On load, the web app calls `GET /api/entitlement` with that token. The server verifies the JWT's
   signature against the project's **public JWKS** (`${SUPABASE_URL}/auth/v1/.well-known/jwks.json`;
   Supabase's current default is asymmetric ES256) and looks up the user's row in the `entitlements`
   table. The backend holds only a public key — nothing that could mint a token.
3. Pro is granted **only** if the server says so — a devtools/localStorage edit can't fake it, because
   the entitlement lives server-side and the token is cryptographically verified.
4. Stripe calls `POST /api/stripe-webhook` on purchase/change/cancel/refund; we verify its signature,
   look up the person's current state in Stripe, and update the entitlement. (No strategy data ever
   touches the backend — the audit still runs locally.)

## Supabase table

```sql
create table entitlements (
  email      text primary key,
  pro        boolean not null default false,
  plan       text not null default 'free',
  status     text,
  pro_until  timestamptz,               -- null = while subscribed; else access ends then
  updated_at timestamptz not null default now()
);
alter table entitlements enable row level security;   -- service-role key (server) bypasses RLS
```

```sql
-- Verified Report attestations. Summary + commitment hash + signature; never raw returns.
create table attestations (
  id         text primary key,          -- og_<32 hex>, unguessable
  email      text not null,             -- owner (for listing/gating); never on the public record
  created_at timestamptz not null default now(),
  verdict    text not null,             -- only LIKELY_REAL is issuable
  dsr double precision, in_sharpe double precision, oos_sharpe double precision,
  n_periods integer, n_trials integer,
  commitment text not null,             -- SHA-256 of the sealed out-of-sample segment
  signature  text not null,             -- base64url Ed25519 over the canonical record
  key_id     text not null,             -- which signing key (see ATTEST_KEY_ID)
  issued_at  timestamptz not null,
  canonical  text,                      -- the EXACT signed bytes; verification uses these, not the
                                        -- typed columns, so it's immune to DB float/timestamp round-trip
  periods_per_year integer,             -- 252 / 52 / 12; part of the signed record from v3
  v integer not null default 1,         -- attestation version (2 = signed scope + optional asserted block; 3 = frequency)
  subject text,                         -- issuer-asserted strategy/fund name; NOT verified by us
  period_start date, period_end date,   -- issuer-asserted track-record dates; NOT verified by us
  timestamp text, timestamp_tsa text    -- base64 RFC 3161 token over sha256(canonical) + its TSA (best-effort)
);
alter table attestations enable row level security;   -- service-role key (server) bypasses RLS
grant select, insert on attestations to service_role;
```

### Attestation signing

Attestations are signed with an **Ed25519** private key (`ATTEST_SIGNING_KEY`, base64 PKCS#8 PEM,
server-side only). The matching public key (`ATTEST_PUBLIC_KEY`) is published so anyone can verify an
attestation without trusting us. The signed bytes are the canonical JSON of the public record
(`v,id,verdict,metrics,commitment,issued_at,key_id` — no email). From **v2** the signed record also
carries a **`scope`** statement (what the signature does and does not certify) and, when the issuer
supplies them, an **`asserted`** block (`subject`, `period_start`, `period_end`). Those identity/date
fields are the **issuer's own claims**: bound into the signature so they can't be altered after
issuance, but **not independently verified** by OverfitGuard — the `scope` text and the `asserted` key
say so, which keeps the signed statement true even if an issuer misrepresents its inputs. `scope` text
is **append-only per version** (`SCOPE_BY_VERSION` in `api/_lib/attest.mjs`): never edit a published
version's wording — add a new version instead — so every record's scope keeps matching its signed
bytes. The `commitment` is a server-side
commit-reveal fingerprint of the sealed holdout: it binds an attestation to a fixed out-of-sample
segment without revealing it. To rotate keys, generate a new pair, bump `ATTEST_KEY_ID`, and keep the
old public key available so earlier attestations still verify.

### Independent timestamp (RFC 3161)

At issue, `/api/attest` also requests a **trusted RFC 3161 timestamp** over the SHA-256 of the canonical
bytes from a public Time-Stamp Authority (`api/_lib/timestamp.mjs`; DigiCert → Sectigo → an HTTPS
failover, overridable via `ATTEST_TSAS`). This gives an *independent* proof the report existed at time
T, so neither we nor the issuer can backdate it. It is **best-effort**: a tight latency budget, and
issuance never fails if every TSA is unreachable (the report is still a fully valid signed attestation;
`timestamp` is simply null). The raw token is stored and verified **offline** by the recipient against a
TSA root already in every trust store:
`openssl ts -verify -digest <sha256-of-canonical> -in token.tsr -CAfile <tsa-ca.pem>`. We hand-build the
tiny RFC 3161 request (no dependency) and never parse the token server-side. (Future: an async
OpenTimestamps/Bitcoin anchor as a trustless backstop — deferred, as serverless has no persistent
worker.)

## Deploy (once Tier-0 exists — see PROVISIONING.md)

1. Create the Supabase project + the table above; enable email auth.
2. Create the Stripe products + prices; add a webhook endpoint at
   `https://YOUR-DOMAIN/api/stripe-webhook` for `checkout.session.completed`,
   `customer.subscription.created`, `customer.subscription.updated`,
   `customer.subscription.deleted` and `charge.refunded`; copy the signing secret.
3. In Vercel: import the repo (zero-config — static site + `/api` functions are auto-detected) and set
   the env vars from `.env.example` (`SUPABASE_URL`, `SUPABASE_SERVICE_KEY`,
   `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_*`). No JWT secret — tokens are
   verified against the public JWKS.
4. Point the domain at Vercel.

That's it — the endpoints activate with the env present; no code change.

## Local testing (no accounts needed)

```bash
node --test api/_lib/backend.test.mjs
```

Exercises JWT verification (valid/expired/wrong-key/malformed), the entitlement handler end-to-end
against an in-memory store, and the SupabaseStore request shape against a mock `fetch`. The Stripe
webhook, checkout and portal are covered by `stripe.test.mjs`, `entitlements.test.mjs` and
`checkout.test.mjs` in the same folder. Without Supabase env vars the store
falls back to in-memory (non-persistent) so you can run the functions locally.

## Design notes / security

- **Raw-body signature check:** `stripe-webhook.mjs` disables the body parser and HMACs the exact bytes
  Stripe signed; comparison is timing-safe.
- **Least privilege:** the service-role key is used only server-side; the browser only ever holds the
  Supabase anon key + its own user access token.
- **Provider-agnostic store:** `store.mjs` is an interface (`get`/`set`) with `MemoryStore` and
  `SupabaseStore`; swapping Postgres/Neon/Stripe later is a small, isolated change.
- **Web app wiring is done** (`web/auth.js` + `web/config.js`): the browser signs in with Supabase
  (email link / 6-digit code) and gates Pro on `GET /api/entitlement`, replacing the old client-side
  flag. It activates when `web/config.js` is filled in — see `web/AUTH_SETUP.md`. Until then the app
  runs in "accounts launching soon" mode (free audit works; Pro locked).

## Retention

### Purchase emails (`_lib/sale.mjs`, sent by `/api/stripe-webhook`)

Every paid checkout emails the owner (`LEAD_NOTIFY_EMAIL`, default support@). A checkout whose metadata has
`offer: manager_verification…` also sends the buyer next steps for the written review. Each email carries an
idempotency key, so Stripe's repeats don't resend it, and an email failure never blocks access.

### Sign-in email (`/api/signin`)

`POST /api/signin {email}` asks Supabase for a one-time token (`admin/generate_link`, which sends nothing) and
emails it through Resend. The link is `/web/#signin=<token>`; the page spends the token only when the visitor
presses "Sign in", because corporate mail scanners open links. Any 5xx makes the browser fall back to Supabase's
own magic-link email. Needs `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `RESEND_API_KEY`, and this table for limits:

```sql
create table signin_requests (id bigint generated always as identity primary key, created_at timestamptz not null default now(), email_hash text not null);
alter table signin_requests enable row level security;
revoke all on signin_requests from anon, authenticated;
grant select, insert on signin_requests to service_role;   -- new tables get no grants by default here; without this every request 502s
```

Rows hold only a keyed hash of the address and are purged after 2 days (`purge-signin-requests-2d`). Keep click
tracking off for the domain in Resend: it would rewrite the links.

### Subscription renewal emails

At checkout every subscriber must tick the renewal terms (`renewalConsent` in `api/_lib/stripe.mjs`; the owner
approves that wording, and Stripe keeps the record on the session). Stripe needs the Terms URL in its public
business details for this. Every Pro buyer is then emailed the renewal terms (`api/_lib/sale.mjs`), and
`api/renewal-reminders.mjs` runs daily (`crons` in `vercel.json`) to remind them before a renewal: annual
plans 15 to 40 days ahead, monthly plans once a year. State auto-renewal laws (for example California
Bus. & Prof. Code 17602 and New York GBL 527-a) set these windows; check them before changing the timing or
the wording in `api/_lib/renewals.mjs`. The job needs `CRON_SECRET` in Vercel and answers 401 without it.
Each notice is claimed in this table before sending, so nobody is reminded twice. Every good run also adds a
`ran:YYYY-MM-DD` row: if yesterday's is missing, the schedule has stopped:

```sql
create table renewal_notices (key text primary key, created_at timestamptz not null default now());
alter table renewal_notices enable row level security;
revoke all on renewal_notices from anon, authenticated;
grant select, insert, delete on renewal_notices to service_role;
```

`client_errors` rows are deleted after 90 days by the pg_cron job `purge-client-errors-90d` (migration
`client_errors_90_day_retention`). The privacy policy states this period: change both together.

## Accounts, people at a firm, free access, and the owner's page

- `GET/POST /api/account` is the only source for `/account`: purchases and invoices (read from Stripe each time), sealed files,
  colleagues, firm name, the quarterly reminder and account deletion. It only ever answers about the signed-in address.
- `api/_lib/coverage.mjs` decides what each toolkit purchase covers and until when. "Add 12 months" on the account
  page (Stripe metadata `renew=true`) adds 12 months to the end of the purchase that ends first and keeps its strategy. A purchase made
  on a tool page is a new one. A buyer can let 4 colleagues use a purchase (`firm_people`).
- `GET/POST /api/admin` feeds `/admin`. Only addresses in `ADMIN_EMAILS` (default `support@overfitguard.com`), signed in by an
  emailed code or link, are let in. It can give free toolkit access (`toolkit_grants`).
- `POST /api/visit` adds one to a daily total for the page and the site the visitor came from (or `?from=name` in a link). Nothing about the visitor.
- `GET /api/health?deep=1` checks the database, Stripe, the settings and the daily job. Monitor it for `"ok":true`.

### Every automatic email

| When | To | Where the wording is |
|---|---|---|
| Signing in | customer | `signin.mjs` |
| First sign-in | customer | `letters.mjs` accountCreated |
| Toolkit bought (with invoice links) | customer and owner | `letters.mjs` toolkitPurchase, `sale.mjs` |
| Bank payment started / failed | customer (and owner if it failed) | `letters.mjs` |
| Pro or Team bought: renewal terms | customer and owner | `renewals.mjs` |
| Manager Verification bought | customer and owner | `sale.mjs` |
| Subscription renews soon | customer | `renewals.mjs` |
| Toolkit ends in 30 days, in 7 days, has ended | customer | `letters.mjs` toolkitEnding |
| Refund, subscription payment failed, cancelled, ended | customer and owner | `letters.mjs`, `lifecycle.mjs` |
| Payment disputed | owner | `lifecycle.mjs` |
| Added to a firm's toolkit | colleague | `letters.mjs` personAdded |
| Quarter is over (only if they asked) | customer | `letters.mjs` quarterReminder |
| Contact form sent | sender and owner | `letters.mjs`, `lead.mjs` |
| Account deleted | customer | `letters.mjs` |
| Monday summary; alert on other days if something is broken | owner | `overview.mjs` |

Each send is noted in `email_log` (address, kind, time, accepted or not; never the contents).

The Stripe webhook must send: `checkout.session.completed`, `checkout.session.async_payment_succeeded`,
`checkout.session.async_payment_failed`, `customer.subscription.created`, `customer.subscription.updated`,
`customer.subscription.deleted`, `charge.refunded`, `charge.dispute.created`, `invoice.payment_failed`.

```sql
create table accounts (email text primary key, created_at timestamptz not null default now(), firm text, remind_quarterly boolean not null default false);
create table firm_people (owner_email text not null, person_email text not null, added_at timestamptz not null default now(), primary key (owner_email, person_email));
create table toolkit_grants (id text primary key default 'grant_' || replace(gen_random_uuid()::text, '-', ''), email text not null, created_at timestamptz not null default now(), until timestamptz not null, note text);
create table email_log (id bigint generated always as identity primary key, created_at timestamptz not null default now(), to_email text not null, kind text not null, ok boolean not null, error text);
alter table proof_files add column tool text;
alter table firm_people add column removed_at timestamptz;   -- plus a trigger that allows 4 people at a time per owner
create table no_email (code text primary key, created_at timestamptz not null default now());   -- hashed addresses of deleted accounts
create table page_views (day date, page text, source text default '', views int default 0, visits int default 0, primary key (day, page, source));   -- filled by count_view()
grant update (email, strategy_key) on proof_files to service_role;   -- deleting an account unlinks its seals; nothing else in them may change
grant update (email) on attestations to service_role;
-- enable row level security on each, and grant select, insert, update, delete to service_role only
```
