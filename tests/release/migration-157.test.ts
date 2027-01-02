// Migration 157 on a real Postgres (PGlite, in this process: no server, no network, no live data): the live definitions go
// in first, then the migration exactly as it will be run, in one transaction. Then free and paid checkout are used for real.
import { test, before, describe } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

const file = (n: string) => readFileSync(new URL(`../../supabase/${n}`, import.meta.url), 'utf8')
const M = file('migration_157_unlisted_status.sql')
/** One function out of an earlier migration, comments out, as production holds it. */
const fn = (f: string, name: string) => {
  const m = new RegExp(String.raw`create or replace function (?:public\.)?${name}\([\s\S]*?as (\$\w*\$)[\s\S]*?\1[^;]*;`, 'i').exec(file(f))
  assert.ok(m, name); return m[0].replace(/\n *--[^\n]*/g, '')
}
// md5 of each body in production, read on 31 Dec 2026. If one changes there, re-read it before running the migration.
const LIVE: Record<string, [file: string, md5: string]> = {
  show_series_key: ['migration_077_onsale_reissued_ids.sql', '66182bac2be5b32ab4cf759a26bbe3f9'],
  onsale_reissued_ids: ['migration_077_onsale_reissued_ids.sql', '6b0a4040f061645949dd54de55d0a0b8'],
  claim_free_tickets: ['migration_128_free_tickets.sql', '841ae524437fe04a68fe3037bb2f232e'],
  confirm_paid_order: ['migration_130_paid_tickets.sql', 'e0b248dacc7eb3ddd4f93dcbc4a7cf0e'],
  void_ticket_order: ['migration_130_paid_tickets.sql', '19d71cf581c69503c65b91be21650255'],
  reserve_paid_tickets: ['migration_132_ticket_types_and_discount_codes.sql', 'd3da408cfcc2d3404b7b86462a3c64f4'],
}
const TABLES = `
  create role anon; create role authenticated; create role service_role;
  create type public.event_status as enum ('upcoming', 'on_sale', 'sold_out', 'cancelled', 'postponed');
  create table venues (id uuid primary key default gen_random_uuid(), name text, slug text, city text, lat float8, lng float8);
  create table link_prospects (venue_id uuid);
  create table organisers (id uuid primary key default gen_random_uuid(), stripe_account_id text, stripe_charges_enabled boolean);
  create table events (id uuid primary key default gen_random_uuid(), title text, venue_id uuid, organiser_id uuid references organisers(id), start_date timestamptz, status event_status not null default 'upcoming', onsale_date timestamptz, public_onsale_start timestamptz, presale_end timestamptz);
  create table ticket_types (id uuid primary key default gen_random_uuid(), event_id uuid not null references events(id), name text not null default 'T', price_pence int not null default 0, capacity int not null, sold int not null default 0 check (sold >= 0), max_per_order int not null default 6, sales_start timestamptz, sales_end timestamptz, sort int not null default 0, created_at timestamptz not null default now(), active boolean not null default true, constraint ticket_types_not_oversold check (sold <= capacity));
  create table discount_codes (id uuid primary key default gen_random_uuid(), event_id uuid not null, code text not null, percent_off int, amount_off_pence int, max_uses int, expires_at timestamptz, active boolean not null default true, created_at timestamptz default now());
  create table ticket_orders (id uuid primary key default gen_random_uuid(), event_id uuid not null, ticket_type_id uuid not null, buyer_name text not null, buyer_email text not null, quantity int not null, total_pence int not null default 0, fee_pence int not null default 0, status text not null default 'confirmed' check (status in ('pending', 'confirmed', 'expired', 'cancelled', 'refunded')), access_token text not null default replace(gen_random_uuid()::text, '-', ''), created_at timestamptz not null default now(), ticket_price_pence int not null default 0, stripe_account_id text, stripe_session_id text, stripe_payment_intent text, expires_at timestamptz, confirmed_at timestamptz, paid_out_at timestamptz, refunded_at timestamptz, discount_code_id uuid, discount_pence int not null default 0);
  create table tickets (id uuid primary key default gen_random_uuid(), order_id uuid not null references ticket_orders(id), event_id uuid not null, ticket_type_id uuid not null, code text not null unique, checked_in_at timestamptz, created_at timestamptz default now());`

let db: PGlite
type Row = Record<string, string & number & boolean>
const one = async <T = Row>(sql: string, p: unknown[] = []) => (await db.query<T>(sql, p)).rows[0]
async function live() {
  const d = new PGlite()
  await d.exec(TABLES)
  for (const [name, [f]] of Object.entries(LIVE)) await d.exec(fn(f, name))
  await d.exec(/create or replace view public\.link_venue_targets[\s\S]*?;/.exec(file('migration_134_link_outreach.sql'))![0])
  await d.exec(`revoke all on public.link_venue_targets from anon, authenticated; grant select on public.link_venue_targets to service_role;
    revoke all on function claim_free_tickets(uuid,text,text,integer), reserve_paid_tickets(uuid,text,text,integer,text) from public, anon, authenticated;
    grant execute on function claim_free_tickets(uuid,text,text,integer), reserve_paid_tickets(uuid,text,text,integer,text) to service_role;`)
  return d
}
const org = '00000000-0000-4000-8000-0000000000aa'
async function ticket(status: string, o: { price?: number; days?: number; capacity?: number; start?: string; end?: string } = {}) {
  const e = await one(`insert into events (title, status, start_date, organiser_id) values ('Show', $1::event_status, now() + $2 * interval '1 day', $3) returning id`, [status, o.days ?? 30, org])
  const t = await one(`insert into ticket_types (event_id, price_pence, capacity, sales_start, sales_end) values ($1, $2, $3, $4, $5) returning id`, [e.id, o.price ?? 0, o.capacity ?? 10, o.start ?? null, o.end ?? null])
  return { event: e.id as string, type: t.id as string }
}
const free = (type: string, qty = 2, email = 'Fan@Example.com') => one(`select * from claim_free_tickets($1, 'Fan', $2, $3)`, [type, email, qty])
const paid = (type: string, qty = 2, code: string | null = null, email = 'fan@example.com') => one(`select * from reserve_paid_tickets($1, 'Fan', $2, $3, $4)`, [type, email, qty, code])
const count = async (table: string, type: string) => Number((await one(`select count(*) n from ${table} where ticket_type_id = $1`, [type])).n)
const sold = async (type: string) => (await one('select sold from ticket_types where id = $1', [type])).sold
const ANSWER = { value_added: 1, view_ok: true, function_ok: true, booking_ok: true, events_using_it: 0 }
const check = (r: unknown) => assert.deepEqual({ ...(r as Row), value_added: Number((r as Row).value_added), events_using_it: Number((r as Row).events_using_it) }, ANSWER)

describe('migration 157', () => {
  before(async () => { db = await live(); await db.query(`insert into organisers values ($1, 'acct_fixture', true)`, [org]) })

  test('the functions under test are the ones in production', async () => {
    for (const [name, [, md5]] of Object.entries(LIVE)) assert.equal(createHash('md5').update((await one('select prosrc from pg_proc where proname = $1', [name])).prosrc).digest('hex'), md5, name)
  })
  test('why it is needed: with only the new value, an unlisted show can be booked, free and paid', async () => {
    const was = db
    try {
      db = await live(); await db.query(`insert into organisers values ($1, 'acct_fixture', true)`, [org]); await db.exec(`alter type event_status add value 'unlisted'`)
      assert.ok((await free((await ticket('unlisted')).type)).order_id); assert.ok((await paid((await ticket('unlisted', { price: 1000 })).type)).order_id)
    } finally { db = was }
  })
  test('an order made before it is still paid for, ticketed and refundable after its show is unlisted', async () => {
    const t = await ticket('upcoming', { price: 2000 }), o = await paid(t.type), rights = () => one(`select array_agg(proacl::text order by proname) a from pg_proc where proname in ('claim_free_tickets', 'reserve_paid_tickets')`)
    const before = await rights(), view = await one(`select reloptions::text o, relacl::text a from pg_class where relname = 'link_venue_targets'`)
    const res = await db.exec(M)   // the file is one transaction itself
    check(res.at(-1)!.rows[0])
    assert.deepEqual(await rights(), before, 'who may call them is unchanged'); assert.deepEqual(await one(`select reloptions::text o, relacl::text a from pg_class where relname = 'link_venue_targets'`), view, 'the view keeps its options and access')
    await db.query(`update events set status = 'unlisted' where id = $1`, [t.event])
    assert.equal((await one(`select confirm_paid_order($1, 'cs_fixture', 'pi_fixture') ok`, [o.order_id])).ok, true); assert.equal(await count('tickets', t.type), 2)
    assert.equal((await one(`select void_ticket_order($1, 'refunded') ok`, [o.order_id])).ok, true); assert.equal(await sold(t.type), 0)
  })
  test('unlisted, cancelled and postponed are refused, free and paid, and nothing is taken or written', async () => {
    for (const status of ['unlisted', 'cancelled', 'postponed']) {
      const f = await ticket(status), p = await ticket(status, { price: 1500 })
      await assert.rejects(free(f.type), /not_on_sale/, `free, ${status}`); await assert.rejects(paid(p.type), /not_on_sale/, `paid, ${status}`)
      for (const t of [f, p]) { assert.equal(await sold(t.type), 0); assert.equal(await count('ticket_orders', t.type), 0) }
    }
  })
  test('normal free checkout: order, tickets, count', async () => {
    for (const status of ['upcoming', 'on_sale', 'sold_out']) {   // sold out elsewhere: the organiser's own tickets still sell, as today
      const t = await ticket(status), o = await free(t.type)
      assert.ok(o.order_id && o.access_token, status); assert.equal(await sold(t.type), 2); assert.equal(await count('tickets', t.type), 2)
    }
  })
  test('normal paid checkout: price, fee, discount, hold, confirmation', async () => {
    const t = await ticket('on_sale', { price: 2000 }); await db.query(`insert into discount_codes (event_id, code, percent_off) values ($1, 'TENOFF', 10)`, [t.event])
    const o = await paid(t.type, 2, 'tenoff')
    assert.deepEqual([o.unit_price, o.unit_fee, o.unit_discount, o.stripe_account], [1800, 157, 200, 'acct_fixture'])
    const row = await one('select status, total_pence from ticket_orders where id = $1', [o.order_id]); assert.deepEqual(row, { status: 'pending', total_pence: (1800 + 157) * 2 })
    assert.equal(await count('tickets', t.type), 0, 'no ticket before payment'); await db.query(`select confirm_paid_order($1, 'cs', 'pi')`, [o.order_id]); assert.equal(await count('tickets', t.type), 2)
  })
  test('sales windows, past shows, capacity and limits still hold', async () => {
    const soon = new Date(Date.now() + 864e5).toISOString(), ago = new Date(Date.now() - 864e5).toISOString()
    for (const price of [0, 1000]) {
      const go = (t: { type: string }, qty = 2) => price ? paid(t.type, qty) : free(t.type, qty)
      await assert.rejects(go(await ticket('upcoming', { price, start: soon })), /not_on_sale/); await assert.rejects(go(await ticket('upcoming', { price, end: ago })), /not_on_sale/)
      await assert.rejects(go(await ticket('upcoming', { price, days: -1 })), /not_on_sale/); await assert.rejects(go(await ticket('upcoming', { price, capacity: 1 })), /sold_out/)
      const t = await ticket('upcoming', { price }); await assert.rejects(go(t, 7), /too_many/); await go(t, 4); await assert.rejects(go(t, 3), /already_have/)
    }
  })
  test('running it again changes nothing, and it refuses a definition it does not know', async () => {
    const defs = () => one(`select string_agg(md5(prosrc), ',' order by proname) d from pg_proc where pronamespace = 'public'::regnamespace`)
    const a = await defs(); await db.exec(M.replace(/select \(select count[\s\S]*$/, '')); assert.deepEqual(await defs(), a)
    const other = await live(); await other.exec(`create or replace function claim_free_tickets(p_type uuid, p_name text, p_email text, p_qty integer) returns table(order_id uuid, access_token text) language plpgsql as $$ begin return; end $$`)
    const untouched = async (d: PGlite, why: RegExp, sql = M) => {
      const look = async () => (await d.query<Row>(`select (select count(*) from pg_enum where enumlabel = 'unlisted') n, (select string_agg(md5(prosrc), ',' order by proname) from pg_proc where pronamespace = 'public'::regnamespace) f, md5(pg_get_viewdef('public.link_venue_targets'::regclass)) v`)).rows[0]
      const was = await look(); assert.equal(Number(was.n), 0)
      await assert.rejects(d.exec(sql), why); await d.exec('rollback'); assert.deepEqual(await look(), was, 'and leaves nothing half done')
    }
    await untouched(other, /claim_free_tickets is not the reviewed definition/)
    // One it does not edit, but relies on; the view; and a failure at the very end, after every edit.
    const pays = await live(); await pays.exec(`create or replace function void_ticket_order(p_order uuid, p_status text) returns boolean language sql as $$ select true $$`); await untouched(pays, /void_ticket_order is not the reviewed definition/)
    const seen = await live(); await seen.exec(`alter view link_venue_targets rename to was; create view link_venue_targets as select * from was limit 5`); await untouched(seen, /link_venue_targets is not the reviewed definition/)
    await untouched(await live(), /late failure/, M.replace(/\ncommit;/, `\ndo $x$ begin raise exception 'late failure'; end $x$;\ncommit;`))
  })
})
