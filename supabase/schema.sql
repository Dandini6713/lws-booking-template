-- Run once in the client's Supabase project: SQL Editor > New query > paste > Run.

create extension if not exists pgcrypto;

create table if not exists public.bookings (
  id               uuid primary key default gen_random_uuid(),
  created_at       timestamptz not null default now(),
  kind             text not null check (kind in ('booking','request','quote')),
  status           text not null default 'pending' check (status in ('pending','confirmed','completed','cancelled')),
  service_id       text,
  service_name     text,
  start_at         timestamptz,
  end_at           timestamptz,
  preferred_date   date,
  preferred_window text check (preferred_window in ('morning','afternoon','evening')),
  name             text not null,
  email            text not null,
  phone            text not null,
  notes            text,
  job_type         text,
  postcode         text,
  deposit_amount   numeric(8,2),
  deposit_status   text not null default 'none' check (deposit_status in ('none','pending','paid')),
  reminder_sent    boolean not null default false
);

create index if not exists bookings_start_idx on public.bookings (start_at) where status <> 'cancelled';
create index if not exists bookings_status_idx on public.bookings (status);

-- Lock the table down. The app only talks to it from the server with the service role key,
-- so the public (anon) key can't read or write customer details.
alter table public.bookings enable row level security;
revoke all on public.bookings from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Staff diaries and the LWS booking service (added Dec 2026). Safe to run again.
-- ---------------------------------------------------------------------------
alter table public.bookings add column if not exists staff_id   text;
alter table public.bookings add column if not exists staff_name text;

-- LWS booking service: one row per client. Single mode copies leave this table empty.
create table if not exists public.businesses (
  id                  uuid primary key default gen_random_uuid(),
  created_at          timestamptz not null default now(),
  slug                text not null unique check (slug ~ '^[a-z0-9-]{2,40}$'),
  -- The client's own booking addresses, e.g. {book.puree.co.uk}. Lowercase, no https://.
  hostnames           text[] not null default '{}',
  -- Everything business.config.ts holds, as JSON. Checked by the app before use.
  settings            jsonb not null,
  -- scrypt$salt$hash of the owner's dashboard password. Never the password itself.
  admin_password_hash text,
  -- The client's own Stripe account (acct_...), connected through Stripe Connect.
  stripe_account      text check (stripe_account is null or stripe_account ~ '^acct_[A-Za-z0-9]+$'),
  active              boolean not null default true
);
create index if not exists businesses_hostnames_idx on public.businesses using gin (hostnames);
alter table public.businesses enable row level security;
revoke all on public.businesses from anon, authenticated;

alter table public.bookings add column if not exists business_id uuid references public.businesses (id);
create index if not exists bookings_business_idx on public.bookings (business_id, start_at);

-- The database itself refuses two live bookings for the same person at overlapping times,
-- so two customers pressing Book at the same moment can never both win. Staff ids are per business.
create extension if not exists btree_gist;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'bookings_no_overlap') then
    alter table public.bookings
      add constraint bookings_no_overlap
      exclude using gist ((coalesce(business_id::text, '')) with =, staff_id with =, tstzrange(start_at, end_at) with &&)
      where (status <> 'cancelled' and staff_id is not null and start_at is not null and end_at is not null);
  end if;
end $$;

create index if not exists bookings_staff_idx on public.bookings (staff_id, start_at) where status <> 'cancelled';
