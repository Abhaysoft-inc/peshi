-- Lets several copies of the app run at once, as they do on Vercel: what one
-- copy used to keep in memory lives here instead. For the server only.

-- Which court is being read, so two copies do not read it together.
alter table public.readings add column started_at timestamptz;
alter table public.readings alter column checked_at drop not null;

/** True if the caller should read this court now. A reading that died is given up on after a while. */
create function public.claim_reading(p_court text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.readings as r (court, started_at) values (p_court, now())
  on conflict (court) do update set started_at = now()
    where r.started_at is null or r.started_at < now() - interval '6 minutes';
  return found;
end $$;

-- Order searches in progress: the visit to the court's site and what it found.
create table public.order_searches (
  user_id uuid primary key references public.profiles (id) on delete cascade, -- one at a time
  id uuid not null default gen_random_uuid() unique,
  matter_id bigint not null references public.matters (id) on delete cascade,
  cnr text not null,
  cookies jsonb not null,
  orders jsonb not null default '[]',
  expires_at timestamptz not null
);

-- Tries per person or address, to slow down guessing. Keys are hashed.
create table public.tries (
  key text primary key,
  count integer not null,
  until timestamptz not null
);

/** Counts a try. False once there have been more than p_max in the window. */
create function public.count_try(p_key text, p_max integer, p_seconds integer) returns boolean
language sql security definer set search_path = '' as $$
  insert into public.tries as t (key, count, until) values (p_key, 1, now() + make_interval(secs => p_seconds))
  on conflict (key) do update
    set count = case when t.until <= now() then 1 else t.count + 1 end,
        until = case when t.until <= now() then excluded.until else t.until end
  returning t.count <= p_max
$$;

/** Deletes what is no longer needed: lists before p_before, and expired searches and tries. */
create function public.clean_up(p_before date) returns void
language sql security definer set search_path = '' as $$
  delete from public.cause_lists where list_date < p_before;
  delete from public.order_searches where expires_at < now();
  delete from public.tries where until < now();
$$;

alter table public.order_searches enable row level security;
alter table public.tries enable row level security;
revoke all on public.order_searches, public.tries from anon, authenticated;
revoke execute on function public.claim_reading(text), public.count_try(text, integer, integer), public.clean_up(date) from public, anon, authenticated;
grant select, insert, update, delete on public.order_searches, public.tries to service_role;
grant execute on function public.claim_reading(text), public.count_try(text, integer, integer), public.clean_up(date) to service_role;
