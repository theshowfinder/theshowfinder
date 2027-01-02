// A small in-memory stand-in for the Supabase REST API (PostgREST), so the real application code can run against
// fixtures with no production database, no network and no secrets. It covers the query features this codebase uses;
// anything it does not understand answers 501 and is listed in `unsupported`, so a gap can never pass silently.
// It does NOT run SQL: views and functions defined in supabase/*.sql are approximated in fixtures.mjs.
import http from 'node:http'
import { randomUUID } from 'node:crypto'

// child.column -> parent (foreign keys, read from the live schema on 29 Dec 2026)
const FKS = [
  ['events', 'venue_id', 'venues'], ['events', 'organiser_id', 'organisers'],
  ['event_artists', 'event_id', 'events'], ['event_artists', 'artist_id', 'artists'],
  ['tours', 'artist_id', 'artists'], ['tour_dates', 'tour_id', 'tours'],
  ['ticket_types', 'event_id', 'events'], ['ticket_orders', 'event_id', 'events'], ['ticket_orders', 'ticket_type_id', 'ticket_types'],
  ['tickets', 'order_id', 'ticket_orders'], ['tickets', 'event_id', 'events'], ['tickets', 'ticket_type_id', 'ticket_types'],
  ['stubhub_catalogue_events', 'matched_event_id', 'events'], ['see_tickets_catalogue_events', 'matched_event_id', 'events'],
  ['gigsberg_catalogue_events', 'matched_event_id', 'events'], ['listing_hides', 'event_id', 'events'], ['discount_codes', 'event_id', 'events'],
]

function splitTop(s) {
  const out = []; let depth = 0, cur = '', q = false
  for (const ch of s) {
    if (ch === '"') q = !q
    if (!q && ch === '(') depth++
    if (!q && ch === ')') depth--
    if (ch === ',' && depth === 0 && !q) { out.push(cur); cur = '' } else cur += ch
  }
  if (cur) out.push(cur)
  return out
}
function parseSelect(s) {
  return splitTop((s || '*').replace(/\s+/g, '')).map(item => {
    const rel = /^(?:([\w]+):)?(\w+)(?:!(\w+))?(?:!(\w+))?\((.*)\)$/.exec(item)
    if (rel) return { kind: 'rel', as: rel[1] ?? rel[2], table: rel[2], inner: rel[3] === 'inner' || rel[4] === 'inner', select: parseSelect(rel[5]) }
    const col = /^(?:(\w+):)?([\w*]+)((?:->>?\w+)*)(?:::\w+)?$/.exec(item)
    if (!col) throw new Error(`select: ${item}`)
    return { kind: 'col', as: col[1] ?? (col[3] ? col[3].split(/->>?/).at(-1) : col[2]), col: col[2], path: col[3] }
  })
}
function readPath(row, col, path) {
  let v = row[col]
  for (const m of (path || '').matchAll(/(->>?)(\w+)/g)) { v = v?.[m[2]] ?? null; if (m[1] === '->>' && v != null && typeof v !== 'string') v = JSON.stringify(v) }
  return v ?? null
}
const isDate = v => typeof v === 'string' && /^\d{4}-\d\d-\d\d/.test(v)
function compare(a, b) {
  if (isDate(a) && isDate(b)) return Date.parse(a) - Date.parse(b)
  if (typeof a === 'number' || (a !== '' && !isNaN(a) && !isNaN(b))) return Number(a) - Number(b)
  return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0
}
const unquote = v => v.replace(/^"(.*)"$/s, '$1').replace(/\\(["\\])/g, '$1')
const list = v => splitTop(v.replace(/^[({]|[)}]$/g, '')).map(unquote)
function likeRe(v, flags) {
  let re = ''
  for (let i = 0; i < v.length; i++) {
    const c = v[i]
    if (c === '\\' && i + 1 < v.length) re += v[++i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    else if (c === '%' || c === '*') re += '.*'
    else if (c === '_') re += '.'
    else re += c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`^${re}$`, flags + 's')
}
function test(value, expr) {
  if (expr.startsWith('not.')) return !test(value, expr.slice(4))
  const i = expr.indexOf('.'); const op = expr.slice(0, i), arg = expr.slice(i + 1)
  if (op === 'is') return arg === 'null' ? value == null : String(value) === arg
  if (op === 'in') return value != null && list(arg).includes(String(value))
  if (value == null) return false
  switch (op) {
    case 'eq': return compare(value, unquote(arg)) === 0
    case 'neq': return compare(value, unquote(arg)) !== 0
    case 'gt': return compare(value, arg) > 0
    case 'gte': return compare(value, arg) >= 0
    case 'lt': return compare(value, arg) < 0
    case 'lte': return compare(value, arg) <= 0
    case 'like': return likeRe(arg, '').test(value)
    case 'ilike': return likeRe(arg, 'i').test(value)
    case 'cs': return list(arg).every(x => value.includes(x))
    case 'ov': return list(arg).some(x => value.includes(x))
    default: throw new Error(`operator: ${op}`)
  }
}

export async function startFixtureDb({ tables, views = {}, rpc = {}, port = 0 }) {
  const db = { tables, writes: [], unsupported: [], fail: new Set(), rpcCalls: [], stripe: [], emails: [], blocked: [], log: [] }
  const rowsOf = name => (views[name] ? views[name](db.tables) : (db.tables[name] ??= []))
  const link = (parent, child) => {
    const one = FKS.find(f => f[0] === parent && f[2] === child)
    if (one) return { many: false, find: r => rowsOf(child).filter(c => c.id === r[one[1]]) }
    const many = FKS.find(f => f[0] === child && f[2] === parent)
    if (many) return { many: true, find: r => rowsOf(child).filter(c => c[many[1]] === r.id) }
    throw new Error(`no relationship ${parent} -> ${child}`)
  }
  const matchAll = (row, filters) => filters.every(([col, expr]) => {
    const [c, ...p] = col.split(/(?=->)/)
    return test(readPath(row, c, p.join('')), expr)
  })
  const orMatch = (row, expr) => list(expr).some(t => {
    if (/^and\(/.test(t)) return splitTop(t.slice(4, -1)).every(x => { const i = x.indexOf('.'); return matchAll(row, [[x.slice(0, i), x.slice(i + 1)]]) })
    const i = t.indexOf('.'); return matchAll(row, [[t.slice(0, i), t.slice(i + 1)]])
  })
  function shape(table, row, select, relFilters) {
    const out = {}
    for (const s of select) {
      if (s.kind === 'col') { if (s.col === '*') Object.assign(out, row); else out[s.as] = readPath(row, s.col, s.path); continue }
      const l = link(table, s.table)
      const mine = relFilters.filter(f => f[0] === s.table || f[0] === s.as).map(f => [f[1], f[2]])
      const nested = mine.filter(f => f[0].includes('.')).map(f => { const i = f[0].indexOf('.'); return [f[0].slice(0, i), f[0].slice(i + 1), f[1]] })
      const kids = l.find(row).filter(k => matchAll(k, mine.filter(f => !f[0].includes('.')))).map(k => shape(s.table, k, s.select, nested)).filter(Boolean)
      if (s.inner && kids.length === 0) return null
      out[s.as] = l.many ? kids : kids[0] ?? null
    }
    return out
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x')
    let raw = ''; for await (const c of req) raw += c
    const send = (status, body, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(req.method === 'HEAD' || body === undefined ? undefined : JSON.stringify(body)) }
    try {
      // ── Test controls and stand-ins for outside services ──
      if (url.pathname === '/__fail') { db.fail = new Set(JSON.parse(raw || '[]')); return send(200, [...db.fail]) }
      if (url.pathname === '/__state') return send(200, { writes: db.writes, rpcCalls: db.rpcCalls, stripe: db.stripe, emails: db.emails, blocked: db.blocked, unsupported: db.unsupported })
      if (url.pathname === '/__blocked') { db.blocked.push(raw); return send(200, {}) }
      if (url.pathname.startsWith('/__stripe/')) {
        const params = Object.fromEntries(new URLSearchParams(raw)); db.stripe.push({ path: url.pathname.slice(9), method: req.method, account: req.headers['stripe-account'] ?? null, idempotencyKey: req.headers['idempotency-key'] ?? null, params })
        return send(200, { id: 'cs_test_fixture', url: 'https://checkout.stripe.com/c/pay/cs_test_fixture' })
      }
      if (url.pathname.startsWith('/__resend/')) { db.emails.push(JSON.parse(raw || '{}')); return send(200, { id: 'email_fixture' }) }

      const m = /^\/rest\/v1\/(rpc\/)?(\w+)$/.exec(url.pathname)
      if (!m) { db.unsupported.push(`${req.method} ${url.pathname}`); return send(501, { message: 'fixture-db: path' }) }
      const name = m[2]
      if (db.fail.has(`${name}:reset`)) return req.socket.destroy()   // connection dropped
      if (db.fail.has(`${name}:hang`)) return                          // never answers: the caller times out
      if (db.fail.has(`${name}:head`) && req.method === 'HEAD') return send(500)   // only count lookups fail
      // Replies copied from the live database (29 Dec 2026).
      if (db.fail.has(`${name}:schema`)) return send(406, { code: 'PGRST106', details: null, hint: 'Only the following schemas are exposed: public, graphql_public', message: 'Invalid schema: nope' })
      if (db.fail.has(`${name}:range`)) return send(416, { code: 'PGRST103', details: 'Limit should be greater than or equal to zero.', hint: null, message: 'Requested range not satisfiable' })
      // "events:write=3": the first 3 writes work, the rest fail (a run cut short).
      const cut = [...db.fail].find(f => f.startsWith(`${name}:write=`))
      if (cut && ['POST', 'PATCH', 'DELETE'].includes(req.method)) { const left = Number(cut.split('=')[1]); if (left <= 0) return send(500, { code: '57014', message: 'fixture: write refused' }); db.fail.delete(cut); db.fail.add(`${name}:write=${left - 1}`) }
      if (db.fail.has(name) || db.fail.has('*')) return send(500, { code: '57014', message: 'canceling statement due to statement timeout (fixture failure)' })
      if (m[1]) {
        const args = raw ? JSON.parse(raw) : Object.fromEntries(url.searchParams)
        db.rpcCalls.push({ name, args })
        if (!(name in rpc)) { db.unsupported.push(`rpc ${name}`); return send(501, { code: 'FIXTURE', message: `fixture-db: rpc ${name}` }) }
        const r = rpc[name](args, db)
        return r?.error ? send(400, { code: 'P0001', message: r.error }) : send(200, r ?? null)
      }

      const filters = [], relFilters = [], ors = []
      const reserved = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'])
      for (const [k, v] of url.searchParams) {
        if (reserved.has(k)) continue
        if (k === 'or') { ors.push(v); continue }
        const dot = k.includes('->') ? -1 : k.indexOf('.')
        if (dot > 0) relFilters.push([k.slice(0, dot), k.slice(dot + 1), v]); else filters.push([k, v])
      }
      const prefer = req.headers.prefer ?? ''
      const select = parseSelect(url.searchParams.get('select'))
      const single = /vnd\.pgrst\.object/.test(req.headers.accept ?? '')
      const reply = (rows, status, headers) => {
        if (!single) return send(status, rows, headers)
        return rows.length === 1 ? send(status, rows[0], headers) : send(406, { code: 'PGRST116', details: `The result contains ${rows.length} rows`, hint: null, message: 'Cannot coerce the result to a single JSON object' })
      }

      if (req.method === 'GET' || req.method === 'HEAD') {
        const source = rowsOf(name).filter(r => matchAll(r, filters) && ors.every(o => orMatch(r, o)))
        for (const o of (url.searchParams.get('order') ?? '').split(',').filter(Boolean).reverse()) {
          const [col, ...mods] = o.split('.'); const desc = mods.includes('desc'), nullsFirst = mods.includes('nullsfirst') || (desc && !mods.includes('nullslast'))
          source.sort((a, b) => a[col] == null || b[col] == null ? ((a[col] == null) === (b[col] == null) ? 0 : (a[col] == null) === nullsFirst ? -1 : 1) : (desc ? -1 : 1) * compare(a[col], b[col]))
        }
        const shaped = source.map(r => shape(name, r, select, relFilters)).filter(Boolean)
        if (db.fail.has(`${name}:lost`) && req.method === 'GET') shaped.pop()   // a row the count knows of is never handed over
        if (db.fail.has(`${name}:multiple`)) shaped.push(...shaped)   // every row twice
        const offset = Number(url.searchParams.get('offset') ?? 0), limit = Math.min(Number(url.searchParams.get('limit') ?? 1000), 1000)
        const page = shaped.slice(offset, offset + limit)
        if (db.fail.has(`${name}:short`)) page.splice(Math.ceil(page.length / 2))   // rows silently missing
        const total = /count=/.test(prefer) ? shaped.length : '*'
        if (offset > total) return send(416, { code: 'PGRST103', details: `An offset of ${offset} was requested, but there are only ${total} rows.`, hint: null, message: 'Requested range not satisfiable' }, { 'content-range': `*/${total}` })
        return reply(page, 200, { 'content-range': page.length ? `${offset}-${offset + page.length - 1}/${total}` : `*/${total}` })
      }

      const table = (db.tables[name] ??= [])
      const now = new Date().toISOString()
      if (req.method === 'POST') {
        const input = [].concat(JSON.parse(raw)); const conflict = url.searchParams.get('on_conflict')?.split(','); const out = []
        for (const row of input) {
          const keys = conflict ?? []
          const hit = keys.length ? table.find(t => keys.every(k => t[k] === row[k])) : null
          if (hit) { if (/merge-duplicates/.test(prefer)) { Object.assign(hit, row); out.push(hit) } continue }
          for (const u of name === 'events' ? ['slug', 'source_url', 'ticketmaster_id'] : name === 'venues' || name === 'artists' ? ['slug'] : name === 'listing_hides' ? ['event_id'] : []) {
            if (row[u] != null && table.some(t => t[u] === row[u])) return send(409, { code: '23505', message: `duplicate key value violates unique constraint "${name}_${u}_key"` })
          }
          const made = { id: randomUUID(), created_at: now, ...row }; table.push(made); out.push(made)
        }
        db.writes.push({ op: 'insert', table: name, rows: input })
        return /return=representation/.test(prefer) ? reply(out.map(r => shape(name, r, select, [])), 201) : send(201)
      }
      const hits = table.filter(r => matchAll(r, filters) && ors.every(o => orMatch(r, o)))
      if (req.method === 'PATCH') { const patch = JSON.parse(raw); for (const r of hits) Object.assign(r, patch); db.writes.push({ op: 'update', table: name, ids: hits.map(r => r.id), patch }) }
      else if (req.method === 'DELETE') { db.tables[name] = table.filter(r => !hits.includes(r)); db.writes.push({ op: 'delete', table: name, ids: hits.map(r => r.id) }) }
      return /return=representation/.test(prefer) ? reply(hits.map(r => shape(name, r, select, [])), 200) : send(204)
    } catch (err) {
      db.unsupported.push(`${req.method} ${req.url}: ${err.message}`)
      send(501, { code: 'FIXTURE', message: `fixture-db: ${err.message}` })
    }
  })
  await new Promise(r => server.listen(port, '127.0.0.1', r))
  return { db, url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(r => { server.closeAllConnections?.(); server.close(r) }) }
}
