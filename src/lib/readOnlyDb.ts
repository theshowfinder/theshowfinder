// A database client that can only read, for report-only runs. The code paths already skip their writes in a dry run; this
// makes a forgotten one fail loudly instead of reaching the database.
const WRITES = new Set(['insert', 'update', 'upsert', 'delete'])
export function readOnlyDb<T extends object>(db: T): T {
  return new Proxy(db, {
    get(target, key) {
      if (key === 'from') return (table: string) => new Proxy((target as unknown as { from: (t: string) => object }).from(table), {
        get(q, k) {
          if (WRITES.has(String(k))) return () => { throw new Error(`report-only run tried to ${String(k)} ${table}`) }
          const v = Reflect.get(q, k)
          return typeof v === 'function' ? v.bind(q) : v
        },
      })
      if (['rpc', 'storage', 'auth', 'functions', 'schema'].includes(String(key))) return () => { throw new Error(`report-only run tried to use ${String(key)}`) }
      const v = Reflect.get(target, key)
      return typeof v === 'function' ? v.bind(target) : v
    },
  })
}
