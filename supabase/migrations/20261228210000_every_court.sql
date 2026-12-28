-- Room for every High Court's lists: some 100,000 entries a day.
-- An entry now carries its own keys, instead of a row for each in a table of
-- their own. Case keys have a "/", names do not, so the two cannot be mixed up.

alter table public.entries add column keys text[] not null default '{}';
update public.entries e set keys = k.keys
  from (select entry_id, array_agg(key) as keys from public.entry_keys group by entry_id) k where k.entry_id = e.id;
create index entries_keys on public.entries using gin (keys);

create or replace function public.match_hearings(p_user uuid, p_from date)
returns table (
  user_id uuid, matter_id bigint, names text[], entry_id bigint, court text, list_date date, list_title text, url text,
  item_no text, court_room text, judges text, stage text, case_text text, parties text, remarks text
)
language sql stable security definer set search_path = '' as $$
  with found as (
    select m.user_id, e.id as entry_id, m.id as matter_id, null::text as name
      from public.matters m
      join public.entries e on e.keys @> array[m.case_key]
      join public.cause_lists l on l.id = e.list_id and l.court = m.court
     where m.archived_at is null and l.list_date >= p_from and (p_user is null or m.user_id = p_user)
    union all
    select a.user_id, e.id, null, a.name
      from public.advocate_names a
      join public.entries e on e.keys @> array[a.name_key]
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

create or replace function public.store_cause_list(p_court text, p_date date, p_title text, p_url text, p_hash text, p_entries jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v_list bigint;
begin
  delete from public.cause_lists where url = p_url;
  insert into public.cause_lists (court, list_date, title, url, hash, entry_count)
  values (p_court, p_date, p_title, p_url, p_hash, jsonb_array_length(p_entries)) returning id into v_list;

  insert into public.entries (list_id, item_no, court_room, judges, stage, case_text, parties, remarks, page, keys)
  select v_list, e ->> 'itemNo', e ->> 'courtRoom', e ->> 'judges', e ->> 'stage', e ->> 'caseText',
         e ->> 'parties', e ->> 'remarks', (e ->> 'page')::integer,
         array(select jsonb_array_elements_text(e -> 'caseKeys') union select jsonb_array_elements_text(e -> 'advocateKeys'))
    from jsonb_array_elements(p_entries) with ordinality as x (e, n) order by n;
end $$;

drop table public.entry_keys;

-- The usual limit of a few seconds is too short for the largest lists.
alter function public.store_cause_list(text, date, text, text, text, jsonb) set statement_timeout = '120s';
alter function public.save_listings(date, boolean, uuid) set statement_timeout = '60s';
alter function public.clean_up(date) set statement_timeout = '120s';
