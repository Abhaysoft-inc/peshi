-- Peshi. Two kinds of data:
--   * each person's own rows (profiles, matters, advocate_names, orders,
--     listings), locked to them by row level security;
--   * the courts' lists, which no one reads directly. People only get the
--     entries that match them, through my_hearings().
-- The server writes the courts' lists with the secret key.

-- People ---------------------------------------------------------------------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null default '' check (length(name) <= 120),
  email_alerts boolean not null default true,
  -- The secret in the calendar feed's address.
  calendar_token uuid not null default gen_random_uuid() unique,
  created_at timestamptz not null default now()
);

create function public.create_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, name)
  values (new.id, left(coalesce(new.raw_user_meta_data ->> 'name', ''), 120));
  return new;
end $$;

create trigger create_profile after insert on auth.users
  for each row execute function public.create_profile();

create table public.matters (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  court text not null check (length(court) <= 40),
  case_number text not null check (length(case_number) <= 80), -- as typed
  case_key text not null check (length(case_key) <= 80),       -- as matched, e.g. WPC/19534/2026
  cnr text check (cnr ~ '^[A-Z0-9]{16}$'),
  title text not null default '' check (length(title) <= 200),
  notes text not null default '' check (length(notes) <= 10000),
  next_date date,                                               -- set by the person
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, court, case_key),
  unique (id, user_id)
);
create index matters_match on public.matters (court, case_key) where archived_at is null;

create table public.advocate_names (
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  name_key text not null check (length(name_key) between 3 and 120),
  name text not null check (length(name) <= 120),
  primary key (user_id, name_key)
);

create table public.orders (
  id bigint generated always as identity primary key,
  matter_id bigint not null,
  user_id uuid not null default auth.uid(),
  order_date date,
  order_no text not null default '' check (length(order_no) <= 40),
  judge text not null default '' check (length(judge) <= 1000),
  path text not null, -- in the private "orders" bucket
  hash text not null,
  saved_at timestamptz not null default now(),
  unique (matter_id, hash),
  -- An order can only join a case of the same person.
  foreign key (matter_id, user_id) references public.matters (id, user_id) on delete cascade
);

-- Courts' lists --------------------------------------------------------------

create table public.cause_lists (
  id bigint generated always as identity primary key,
  court text not null,
  list_date date not null,
  title text not null,
  url text not null unique,
  hash text not null,           -- an unchanged file is not read again
  entry_count integer not null, -- 0: a notice, a scan or a layout we cannot read
  fetched_at timestamptz not null default now()
);
create index cause_lists_date on public.cause_lists (list_date);

create table public.entries (
  id bigint generated always as identity primary key,
  list_id bigint not null references public.cause_lists (id) on delete cascade,
  item_no text not null,
  court_room text not null,
  judges text not null,
  stage text not null,
  case_text text not null,
  parties text not null,
  remarks text not null,
  page integer not null
);
create index entries_list on public.entries (list_id);

create table public.entry_keys (
  kind text not null check (kind in ('case', 'advocate')),
  key text not null,
  entry_id bigint not null references public.entries (id) on delete cascade,
  primary key (kind, key, entry_id)
);
create index entry_keys_entry on public.entry_keys (entry_id);

create table public.readings (
  court text primary key,
  slot text not null default '', -- the scheduled reading last completed
  checked_at timestamptz not null,
  error text                     -- why the last attempt failed, or null
);

-- What each person was listed for. Kept after the court's list is deleted, as
-- the case's hearing history, and used to email each listing once.
create table public.listings (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  matter_id bigint references public.matters (id) on delete cascade,
  names text[] not null,
  court text not null,
  list_date date not null,
  list_title text not null,
  url text not null,
  item_no text not null,
  court_room text not null,
  judges text not null,
  stage text not null,
  case_text text not null,
  parties text not null,
  remarks text not null,
  notified_at timestamptz,
  first_seen_at timestamptz not null default now(),
  -- A new item number or courtroom is a new listing, worth telling them about.
  unique (user_id, court, list_date, court_room, item_no, case_text)
);
create index listings_matter on public.listings (matter_id, list_date desc);
create index listings_pending on public.listings (list_date) where notified_at is null;

-- Matching -------------------------------------------------------------------

create function public.match_hearings(p_user uuid, p_from date)
returns table (
  user_id uuid, matter_id bigint, names text[], entry_id bigint, court text, list_date date, list_title text, url text,
  item_no text, court_room text, judges text, stage text, case_text text, parties text, remarks text
)
language sql stable security definer set search_path = '' as $$
  with found as (
    select m.user_id, k.entry_id, m.id as matter_id, null::text as name
      from public.matters m
      join public.entry_keys k on k.kind = 'case' and k.key = m.case_key
      join public.entries e on e.id = k.entry_id
      join public.cause_lists l on l.id = e.list_id and l.court = m.court
     where m.archived_at is null and l.list_date >= p_from and (p_user is null or m.user_id = p_user)
    union all
    select a.user_id, k.entry_id, null, a.name
      from public.advocate_names a
      join public.entry_keys k on k.kind = 'advocate' and k.key = a.name_key
      join public.entries e on e.id = k.entry_id
      join public.cause_lists l on l.id = e.list_id
     where l.list_date >= p_from and (p_user is null or a.user_id = p_user)
  ), grouped as (
    select f.user_id, f.entry_id, min(f.matter_id) as matter_id,
           coalesce(array_agg(f.name order by f.name) filter (where f.name is not null), '{}') as names
      from found f group by f.user_id, f.entry_id
  )
  select g.user_id, g.matter_id, g.names, e.id, l.court, l.list_date, l.title, l.url || '#page=' || e.page,
         e.item_no, e.court_room, e.judges, e.stage, e.case_text, e.parties, e.remarks
    from grouped g
    join public.entries e on e.id = g.entry_id
    join public.cause_lists l on l.id = e.list_id
$$;

-- The signed-in person's listings from a date on.
create function public.my_hearings(p_from date)
returns table (
  id bigint, matter_id bigint, names text[], court text, list_date date, list_title text, url text,
  item_no text, court_room text, judges text, stage text, case_text text, parties text, remarks text
)
language sql stable security definer set search_path = '' as $$
  select h.entry_id, h.matter_id, h.names, h.court, h.list_date, h.list_title, h.url,
         h.item_no, h.court_room, h.judges, h.stage, h.case_text, h.parties, h.remarks
    from public.match_hearings(auth.uid(), p_from) h
   where auth.uid() is not null
   order by h.list_date, h.court, h.entry_id
$$;

create function public.save_listings(p_from date, p_notified boolean, p_user uuid default null) returns void
language sql security definer set search_path = '' as $$
  insert into public.listings as old (user_id, matter_id, names, court, list_date, list_title, url, item_no,
         court_room, judges, stage, case_text, parties, remarks, notified_at)
  select distinct on (h.user_id, h.court, h.list_date, h.court_room, h.item_no, h.case_text)
         h.user_id, h.matter_id, h.names, h.court, h.list_date, h.list_title, h.url, h.item_no,
         h.court_room, h.judges, h.stage, h.case_text, h.parties, h.remarks, case when p_notified then now() end
    from public.match_hearings(p_user, p_from) h
   order by h.user_id, h.court, h.list_date, h.court_room, h.item_no, h.case_text, h.entry_id desc
  on conflict (user_id, court, list_date, court_room, item_no, case_text) do update
    set matter_id = coalesce(excluded.matter_id, old.matter_id), names = excluded.names,
        list_title = excluded.list_title, url = excluded.url, judges = excluded.judges,
        stage = excluded.stage, parties = excluded.parties, remarks = excluded.remarks
$$;

-- After adding a case or name: its listings are already on the person's
-- screen, so they are recorded without an email.
create function public.save_my_listings(p_from date) returns void
language sql security definer set search_path = '' as $$
  select public.save_listings(p_from, true, auth.uid()) where auth.uid() is not null
$$;

-- For the server only --------------------------------------------------------

create function public.store_cause_list(p_court text, p_date date, p_title text, p_url text, p_hash text, p_entries jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v_list bigint;
begin
  delete from public.cause_lists where url = p_url;
  insert into public.cause_lists (court, list_date, title, url, hash, entry_count)
  values (p_court, p_date, p_title, p_url, p_hash, jsonb_array_length(p_entries)) returning id into v_list;

  with source as (
    select value as e, nextval(pg_get_serial_sequence('public.entries', 'id')) as id
      from jsonb_array_elements(p_entries) with ordinality order by ordinality
  ), added as (
    insert into public.entries (id, list_id, item_no, court_room, judges, stage, case_text, parties, remarks, page)
    overriding system value
    select id, v_list, e ->> 'itemNo', e ->> 'courtRoom', e ->> 'judges', e ->> 'stage', e ->> 'caseText',
           e ->> 'parties', e ->> 'remarks', (e ->> 'page')::integer
      from source
  )
  insert into public.entry_keys (kind, key, entry_id)
  select 'case', k, id from source, jsonb_array_elements_text(e -> 'caseKeys') k
  union
  select 'advocate', k, id from source, jsonb_array_elements_text(e -> 'advocateKeys') k;
end $$;

-- Listings not yet emailed, for people with a confirmed address who want alerts.
create function public.pending_alerts(p_from date)
returns table (user_id uuid, email text, name text, listings jsonb)
language sql stable security definer set search_path = '' as $$
  select p.id, u.email::text, p.name, jsonb_agg(to_jsonb(l) order by l.list_date, l.court, l.id)
    from public.listings l
    join public.profiles p on p.id = l.user_id and p.email_alerts
    join auth.users u on u.id = p.id and u.email_confirmed_at is not null
   where l.notified_at is null and l.list_date >= p_from
   group by p.id, u.email, p.name
$$;

-- Access ---------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.matters enable row level security;
alter table public.advocate_names enable row level security;
alter table public.orders enable row level security;
alter table public.listings enable row level security;
alter table public.cause_lists enable row level security;
alter table public.entries enable row level security;
alter table public.entry_keys enable row level security;
alter table public.readings enable row level security;

revoke all on all tables in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;
grant select, insert, update, delete on all tables in schema public to service_role;
grant execute on all functions in schema public to service_role;

grant select, update (name, email_alerts, calendar_token) on public.profiles to authenticated;
grant select, delete, insert (court, case_number, case_key, cnr, title, notes, next_date),
      update (cnr, title, notes, next_date, archived_at) on public.matters to authenticated;
grant select, insert, delete on public.advocate_names to authenticated;
grant select, insert, delete on public.orders to authenticated;
grant select on public.listings, public.cause_lists, public.readings to authenticated;
grant execute on function public.my_hearings(date), public.save_my_listings(date) to authenticated;

create policy "own profile" on public.profiles for select to authenticated using (id = (select auth.uid()));
create policy "change own profile" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));
create policy "own cases" on public.matters for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own names" on public.advocate_names for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own orders" on public.orders for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own listings" on public.listings for select to authenticated using (user_id = (select auth.uid()));
-- Which lists were read and when. Their entries have no policy: see my_hearings().
create policy "lists read" on public.cause_lists for select to authenticated using (true);
create policy "readings" on public.readings for select to authenticated using (true);

-- Saved orders: a private bucket, one folder per person.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('orders', 'orders', false, 41943040, array['application/pdf']);

create policy "read own orders" on storage.objects for select to authenticated
  using (bucket_id = 'orders' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "save own orders" on storage.objects for insert to authenticated
  with check (bucket_id = 'orders' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "delete own orders" on storage.objects for delete to authenticated
  using (bucket_id = 'orders' and (storage.foldername(name))[1] = (select auth.uid())::text);
