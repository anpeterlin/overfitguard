-- The whole database (Supabase, Postgres 17), so it can be rebuilt from this file. Keep it the same as production:
-- every change goes in as a migration there and here in the same pull request.
-- Rules for every table: row level security on, no policies, nothing for anon or authenticated. Only the server
-- (service_role) reads and writes, and only what is granted below. Records of seals and reports can't be deleted.

create table accounts (email text primary key, created_at timestamptz not null default now(), firm text, remind_quarterly boolean not null default false);
create table firm_people (owner_email text not null, person_email text not null, added_at timestamptz not null default now(), removed_at timestamptz, primary key (owner_email, person_email));
create table toolkit_grants (id text primary key default 'grant_' || replace(gen_random_uuid()::text, '-', ''), email text not null, created_at timestamptz not null default now(), until timestamptz not null, note text);   -- until = the last second of the last day, in Chicago; the same for entitlements.pro_until
create table buyers (email text not null, spelling text not null, customer_id text not null default '', created_at timestamptz not null default now(), primary key (email, spelling, customer_id));   -- how a buyer typed their address: Stripe finds payments only by that
create table purchase_rules (purchase_id text primary key, strategy_key text, closed boolean not null default false, created_at timestamptz not null default now());   -- one strategy per purchase; closed = its buyer deleted the account (then also that person's payments and Stripe customer numbers)
create table bank_payments (purchase_id text primary key, paid_at timestamptz not null);   -- the day a bank payment arrived: the 12 months start then
create table proof_files (id text primary key, created_at timestamptz not null default now(), email text not null, purchase_id text not null, strategy_key text not null, sha256 text not null, issued_at timestamptz not null, key_id text not null, canonical text not null, signature text not null, timestamp text, timestamp_tsa text, tool text);
create table proof_checks (id bigint generated always as identity primary key, created_at timestamptz not null default now());
create table entitlements (email text primary key, pro boolean not null default false, plan text not null default 'free', status text, updated_at timestamptz not null default now(), pro_until timestamptz);   -- pro_until null = while subscribed
create table attestations (id text primary key, email text not null, created_at timestamptz not null default now(), verdict text not null, dsr double precision, in_sharpe double precision, oos_sharpe double precision, n_periods integer, n_trials integer,
  commitment text not null, signature text not null, key_id text not null, issued_at timestamptz not null, canonical text, v integer not null default 1, subject text, period_start date, period_end date, timestamp text, timestamp_tsa text, periods_per_year integer);
create table audit_history (id bigint generated always as identity primary key, email text not null, created_at timestamptz not null default now(), verdict text not null, dsr double precision, in_sharpe double precision, oos_sharpe double precision, n_periods integer, n_trials integer);
create table leads (id uuid primary key default gen_random_uuid(), created_at timestamptz not null default now(), name text, email text not null, firm text, strategy text, aum_stage text, timeline text, notes text, source text, page_url text, user_agent text);
create table email_log (   -- to_email 'deleted' = sent to someone who had deleted their account
  id bigint generated always as identity primary key, created_at timestamptz not null default now(), to_email text not null, kind text not null, ok boolean not null, error text, key text, resend_id text);
create table renewal_notices (key text primary key, created_at timestamptz not null default now(), sent_at timestamptz);   -- claimed before sending, sent_at after; ran:YYYY-MM-DD = the daily job finished
create table signin_requests (id bigint generated always as identity primary key, created_at timestamptz not null default now(), email_hash text, ip_hash text, kind text not null default 'signin');   -- limits; one-way codes only. kind: signin, device (a browser that had signed in before), refused, lead, checkout, error
create table client_errors (id bigint generated always as identity primary key, created_at timestamptz not null default now(), message text, stack text, context text, page_url text, user_agent text, email text, release text);
create table page_views (day date not null, page text not null, source text not null default '', views integer not null default 0, visits integer not null default 0, primary key (day, page, source));

create index audit_history_email_created_idx on audit_history (email, created_at desc);
create index attestations_email_created_idx on attestations (email, created_at desc);
create index proof_checks_created_idx on proof_checks (created_at);
create index leads_created_at_idx on leads (created_at desc);
create index proof_files_email_idx on proof_files (email, issued_at desc);
create index proof_files_purchase on proof_files (purchase_id);
create index toolkit_grants_email on toolkit_grants (email);
create index email_log_created on email_log (created_at desc);
create index email_log_key on email_log (key) where key is not null;
create index email_log_resend on email_log (resend_id) where resend_id is not null;
create index firm_people_person on firm_people (person_email);
create index client_errors_created_at_idx on client_errors (created_at desc);
create index signin_requests_recent on signin_requests (created_at desc, email_hash);
create index signin_requests_ip on signin_requests (ip_hash, created_at desc);

-- who may do what
do $$ declare t text; begin for t in select tablename from pg_tables where schemaname = 'public' loop execute format('alter table public.%I enable row level security', t); end loop; end $$;
-- Deleting an account, in one step. See api/account.mjs for what each part is for.
create function close_account(p_email text, p_purchases text[]) returns void language sql security invoker set search_path = '' as $$
  insert into public.purchase_rules (purchase_id, closed) select distinct x, true from unnest(p_purchases) x on conflict (purchase_id) do update set closed = true, strategy_key = null;
  update public.proof_files set email = 'deleted', strategy_key = 'deleted' where email = p_email;
  update public.attestations set email = 'deleted' where email = p_email;
  update public.toolkit_grants set email = 'deleted', until = now(), note = null where email = p_email;
  delete from public.firm_people where owner_email = p_email or person_email = p_email;
  delete from public.audit_history where email = p_email;
  delete from public.client_errors where email = p_email;
  delete from public.leads where email = p_email;
  delete from public.entitlements where email = p_email;
  delete from public.email_log where to_email = p_email;
  delete from public.buyers where email = p_email;
  delete from public.accounts where email = p_email;
$$;

revoke all on all tables in schema public from anon, authenticated, service_role;
alter default privileges in schema public revoke all on tables from anon, authenticated;
grant select, insert, update, delete on accounts, firm_people, toolkit_grants, buyers, purchase_rules, entitlements, leads, email_log, client_errors to service_role;
grant select, insert, delete on audit_history, renewal_notices to service_role;
grant update (sent_at) on renewal_notices to service_role;
grant select, insert on proof_files, attestations, proof_checks, signin_requests, bank_payments to service_role;
grant update (email, strategy_key) on proof_files to service_role;      -- deleting an account unlinks its seals; nothing else in them may change
grant update (email) on attestations to service_role;
grant update (kind) on signin_requests to service_role;
grant select on page_views to service_role;                             -- written only by count_view()

create function count_view(p_page text, p_source text, p_first boolean) returns void language plpgsql security definer set search_path to '' as $$
declare d date := (now() at time zone 'America/Chicago')::date;
begin
  update public.page_views set views = views + 1, visits = visits + (case when p_first then 1 else 0 end) where day = d and page = p_page and source = p_source;
  if found then return; end if;
  if (select count(*) from public.page_views where day = d) >= 2000 then return; end if;   -- a script can't fill the table
  insert into public.page_views (day, page, source, views, visits) values (d, left(p_page, 80), left(p_source, 80), 1, case when p_first then 1 else 0 end)
  on conflict (day, page, source) do update set views = public.page_views.views + 1, visits = public.page_views.visits + excluded.visits;
end $$;
revoke all on function count_view(text, text, boolean) from public, anon, authenticated;
grant execute on function count_view(text, text, boolean) to service_role;

-- at most 4 colleagues at a time, even when two are added at the same moment
create function firm_people_limit() returns trigger language plpgsql set search_path to '' as $$
begin
  if new.removed_at is null then
    perform pg_advisory_xact_lock(hashtext('firm_people:' || new.owner_email));
    if (select count(*) from public.firm_people where owner_email = new.owner_email and removed_at is null and person_email <> new.person_email) >= 4 then
      raise exception 'people limit reached' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
revoke all on function close_account(text, text[]) from public, anon, authenticated;
grant execute on function close_account(text, text[]) to service_role;
revoke all on function firm_people_limit() from public, anon, authenticated;
create trigger firm_people_limit before insert or update on firm_people for each row execute function firm_people_limit();

-- cleaning up (pg_cron, UTC). The privacy policy and /your-data state these periods: change them together.
select cron.schedule('purge-client-errors-90d', '23 9 * * *', $$delete from public.client_errors where created_at < now() - interval '90 days'$$);
select cron.schedule('purge-signin-requests-2d', '41 9 * * *', $$delete from public.signin_requests where created_at < now() - interval '2 days'$$);
select cron.schedule('purge-email-log-400d', '53 9 * * *', $$delete from public.email_log where created_at < now() - interval '400 days'$$);
select cron.schedule('purge-removed-people-30d', '11 10 * * *', $$delete from public.firm_people where removed_at < now() - interval '30 days'$$);
select cron.schedule('purge-renewal-notices', '29 10 * * *', $$delete from public.renewal_notices where created_at < now() - interval '400 days' or (key like 'quarter:%' and created_at < now() - interval '30 days')$$);
