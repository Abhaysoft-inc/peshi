/** The real migration, run in an in-memory Postgres with stand-ins for Supabase's own schemas. */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { before, test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const ASHA = '00000000-0000-4000-8000-00000000000a';
const MIRA = '00000000-0000-4000-8000-00000000000b';
const FROM = '2026-12-28';

/** Runs a query as Supabase would for this person, or for a visitor who is not signed in. */
const as = <T = any>(who: string | null, sql: string, params: unknown[] = []): Promise<T[]> =>
  db.transaction(async (tx) => {
    await tx.query("select set_config('request.uid', $1, true)", [who ?? '']);
    await tx.exec(`set local role ${who ? 'authenticated' : 'anon'}`);
    return (await tx.query<T>(sql, params)).rows;
  });

const entry = (itemNo: string, caseKeys: string[], advocateKeys: string[], courtRoom = '6') => ({
  itemNo, courtRoom, judges: 'J', stage: 'S', caseText: caseKeys.join(' '), parties: 'A V/s B', remarks: '', page: 4, caseKeys, advocateKeys,
});
const store = (court: string, url: string, entries: object[], date = FROM) =>
  db.query('select public.store_cause_list($1, $2, $3, $4, $5, $6)', [court, date, 'List', url, 'hash', JSON.stringify(entries)]);

before(async () => {
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create schema storage;
    grant usage on schema auth, storage, public to anon, authenticated, service_role;
    create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, raw_user_meta_data jsonb);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.uid', true), '')::uuid $$;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (id serial primary key, bucket_id text, name text);
    alter table storage.objects enable row level security;
    grant select, insert, delete on storage.objects to authenticated; grant usage on sequence storage.objects_id_seq to authenticated;
    create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  `);
  const dir = path.join(import.meta.dirname, '..', 'supabase', 'migrations');
  for (const file of readdirSync(dir).sort()) await db.exec(readFileSync(path.join(dir, file), 'utf8'));
  await db.query(`insert into auth.users values ($1, 'asha@example.com', now(), '{"name":"Asha"}'), ($2, 'mira@example.com', null, '{"name":"Mira"}')`, [ASHA, MIRA]);
});

const follow = (who: string, court: string, key: string) =>
  as(who, 'insert into matters (court, case_number, case_key) values ($1, $2, $2) returning id', [court, key]).then((r) => r[0].id as number);

test('matches by case and by name, only in the right court, only for that person', async () => {
  await store('DELHI_HC', 'https://x/d.pdf', [entry('1', ['WPC/1/2026'], ['ASHARAO']), entry('2', ['LPA/1/2026'], ['ASHARAO']), entry('3', ['WPC/11/2026'], [])]);
  await store('SUPREME_COURT', 'https://x/s.pdf', [entry('9', ['WPC/1/2026'], [])]);
  const id = await follow(ASHA, 'DELHI_HC', 'WPC/1/2026');
  await as(ASHA, "insert into advocate_names (name_key, name) values ('ASHARAO', 'Asha Rao')");
  await follow(MIRA, 'SUPREME_COURT', 'WPC/1/2026');

  const mine = await as(ASHA, 'select * from my_hearings($1)', [FROM]);
  assert.deepEqual(mine.map((h) => [h.court, h.item_no, h.matter_id, h.names]), [['DELHI_HC', '1', id, ['Asha Rao']], ['DELHI_HC', '2', null, ['Asha Rao']]]);
  assert.equal(mine[0].url, 'https://x/d.pdf#page=4');
  assert.deepEqual((await as(MIRA, 'select * from my_hearings($1)', [FROM])).map((h) => h.item_no), ['9']);

  await as(ASHA, 'update matters set archived_at = now() where id = $1', [id]);
  assert.deepEqual((await as(ASHA, 'select * from my_hearings($1)', [FROM])).map((h) => h.matter_id), [null, null]);
  await as(ASHA, 'update matters set archived_at = null where id = $1', [id]);
});

test('no one sees or changes anyone else’s rows, and visitors see nothing', async () => {
  const [{ id }] = await as(ASHA, 'select id from matters');
  for (const table of ['profiles', 'matters', 'advocate_names', 'orders', 'listings']) {
    const rows = await as(MIRA, `select * from ${table}`);
    assert.ok(rows.every((r) => (r.user_id ?? r.id) === MIRA), table);
    await assert.rejects(as(null, `select * from ${table}`), /permission denied/, table);
  }
  await as(MIRA, "update matters set notes = 'x' where id = $1", [id]);
  await as(MIRA, 'delete from matters where id = $1', [id]);
  assert.deepEqual(await as(ASHA, 'select notes from matters where id = $1', [id]), [{ notes: '' }]);
  await assert.rejects(as(MIRA, "insert into advocate_names values ($1, 'XYZ', 'x')", [ASHA]), /row-level security/);
  await assert.rejects(as(MIRA, "insert into orders (matter_id, path, hash) values ($1, 'p', 'h')", [id]), /foreign key/);
  await assert.rejects(as(MIRA, 'update matters set user_id = $1', [ASHA]), /permission denied/);
});

test('the courts’ lists and the server’s functions are closed to people', async () => {
  await assert.rejects(as(ASHA, 'select * from entries'), /permission denied/);
  await assert.rejects(as(ASHA, 'select * from entry_keys'), /permission denied/);
  await assert.rejects(as(ASHA, "insert into readings (court) values ('X')"), /permission denied/);
  for (const table of ['order_searches', 'tries']) await assert.rejects(as(ASHA, `select * from ${table}`), /permission denied/, table);
  for (const call of ["claim_reading('X')", "count_try('k', 1, 1)", `clean_up('${FROM}')`, `match_hearings(null, '${FROM}')`, `save_listings('${FROM}', true)`, `pending_alerts('${FROM}')`, `store_cause_list('X', '${FROM}', '', '', '', '[]')`]) {
    await assert.rejects(as(ASHA, `select ${call}`), /permission denied/, call);
    await assert.rejects(as(null, `select ${call}`), /permission denied/, call);
  }
  await assert.rejects(as(null, `select my_hearings('${FROM}')`), /permission denied/);
});

test('saved order files stay in their owner’s folder', async () => {
  await as(ASHA, "insert into storage.objects (bucket_id, name) values ('orders', $1)", [`${ASHA}/1/a.pdf`]);
  assert.equal((await as(ASHA, 'select * from storage.objects')).length, 1);
  assert.equal((await as(MIRA, 'select * from storage.objects')).length, 0);
  await assert.rejects(as(MIRA, "insert into storage.objects (bucket_id, name) values ('orders', $1)", [`${ASHA}/1/b.pdf`]), /row-level security/);
});

test('each listing is emailed once, again if it moves, and only to confirmed addresses', async () => {
  const pending = async () => (await db.query<any>('select * from pending_alerts($1)', [FROM])).rows;
  const sent = () => db.exec('update listings set notified_at = now() where notified_at is null');
  await db.query('select save_listings($1, false)', [FROM]);
  let [person, ...others] = await pending();
  assert.deepEqual(others, []); // Mira has not confirmed her address.
  assert.deepEqual([person.email, person.name, person.listings.length], ['asha@example.com', 'Asha', 2]);
  await sent();

  await db.query('select save_listings($1, false)', [FROM]);
  assert.deepEqual(await pending(), []);

  await store('DELHI_HC', 'https://x/d.pdf', [entry('5', ['WPC/1/2026'], [])]);
  await db.query('select save_listings($1, false)', [FROM]);
  [person] = await pending();
  assert.deepEqual(person.listings.map((l: any) => l.item_no), ['5']);
  await as(ASHA, 'update profiles set email_alerts = false');
  assert.deepEqual(await pending(), []);
  await as(ASHA, 'update profiles set email_alerts = true');
  await sent();
});

test('what is already listed when a case is added is kept without an email, and outlives the list', async () => {
  await store('DELHI_HC', 'https://x/e.pdf', [entry('7', ['LPA/77/2026'], [])]);
  const id = await follow(ASHA, 'DELHI_HC', 'LPA/77/2026');
  await as(ASHA, 'select save_my_listings($1)', [FROM]);
  assert.deepEqual((await db.query('select * from pending_alerts($1)', [FROM])).rows, []);
  await db.exec('delete from cause_lists');
  assert.deepEqual((await as(ASHA, 'select item_no from listings where matter_id = $1', [id])), [{ item_no: '7' }]);
});

test('a court is read by one copy of the app at a time, unless that copy died', async () => {
  const claim = async () => (await db.query<any>("select claim_reading('DELHI_HC') as mine")).rows[0].mine;
  assert.deepEqual([await claim(), await claim()], [true, false]);
  await db.exec("update readings set started_at = null");
  assert.deepEqual([await claim(), await claim()], [true, false]);
  await db.exec("update readings set started_at = now() - interval '7 minutes'");
  assert.equal(await claim(), true);
});

test('tries are refused after the limit, then let go; old rows are cleaned up', async () => {
  const attempt = async (key: string) => (await db.query<any>('select count_try($1, 2, 60) as fine', [key])).rows[0].fine;
  assert.deepEqual([await attempt('a'), await attempt('a'), await attempt('a'), await attempt('b')], [true, true, false, true]);
  await db.exec("update tries set until = now() - interval '1 second' where key = 'a'");
  assert.equal(await attempt('a'), true);

  await store('DELHI_HC', 'https://x/old.pdf', [], '2026-12-20');
  await store('DELHI_HC', 'https://x/new.pdf', []);
  await db.exec("update tries set until = now() - interval '1 second' where key = 'b'");
  await db.query('select clean_up($1)', ['2026-12-21']);
  assert.deepEqual((await db.query<any>('select url from cause_lists')).rows.map((l) => l.url), ['https://x/new.pdf']);
  assert.deepEqual((await db.query<any>('select key from tries')).rows.map((r) => r.key), ['a']);
});

test('deleting an account deletes everything in it', async () => {
  await db.query('delete from auth.users where id = $1', [ASHA]);
  for (const table of ['profiles', 'matters', 'advocate_names', 'orders', 'listings']) {
    const { rows } = await db.query<any>(`select * from ${table}`);
    assert.ok(rows.every((r) => (r.user_id ?? r.id) === MIRA), table);
  }
});
