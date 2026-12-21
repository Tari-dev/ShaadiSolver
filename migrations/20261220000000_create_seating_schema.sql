-- create seating schema
-- Amplify backend migrations are applied in filename order. The app connects
-- from server code with @aws-amplifygen3/db-js (admin role, which bypasses RLS).
-- RLS is enabled with no grants or policies so the browser Data API cannot
-- read or write these tables directly.

create table public.events (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  date timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.tables (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  capacity integer not null check (capacity between 1 and 2000),
  zone text not null default 'neutral' check (zone in ('warm', 'neutral', 'draughty')),
  accessible boolean not null default false,
  position_x double precision not null default 0,
  position_y double precision not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (event_id, name)
);
create index tables_event_created_idx on public.tables (event_id, created_at, id);

create table public.households (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  rsvp_status text not null default 'confirmed' check (rsvp_status in ('pending', 'confirmed', 'declined')),
  rsvp_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (event_id, name)
);
create index households_event_created_idx on public.households (event_id, created_at, id);

create table public.guests (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  household_id uuid not null references public.households (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  age_group text not null check (age_group in ('child', 'adult', 'senior')),
  needs text[] not null default '{}'::text[] check (needs <@ array['wheelchair', 'mobility']::text[]),
  seat_units integer not null default 1 check (seat_units in (1, 2)),
  table_id uuid references public.tables (id) on delete set null,
  locked boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- A wheelchair user reserves two seat units: one for the chair and one for a seat.
  constraint guests_seat_units_from_needs check (seat_units = case when 'wheelchair' = any (needs) then 2 else 1 end)
);
create index guests_event_table_idx on public.guests (event_id, table_id);
create index guests_event_household_idx on public.guests (event_id, household_id);
create index guests_event_created_idx on public.guests (event_id, created_at, id);

create table public.rules (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  type text not null check (type in ('apart', 'together')),
  guest_ids uuid[] not null check (cardinality(guest_ids) >= 2),
  created_at timestamptz not null default now()
);
create index rules_event_created_idx on public.rules (event_id, created_at, id);

create table public.plans (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  assignments jsonb not null default '[]'::jsonb,
  score double precision not null default 0,
  violations jsonb not null default '[]'::jsonb,
  trigger_type text not null default 'solve' check (trigger_type in ('solve', 'rsvp')),
  seed integer,
  created_at timestamptz not null default now()
);
create index plans_event_created_idx on public.plans (event_id, created_at desc, id desc);

alter table public.events enable row level security;
alter table public.tables enable row level security;
alter table public.households enable row level security;
alter table public.guests enable row level security;
alter table public.rules enable row level security;
alter table public.plans enable row level security;
