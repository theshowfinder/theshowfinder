// Reading a whole table for a job that compares everything with everything.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any

/**
 * Every row by id, checked against how many there are. Throws when it cannot all be read: a row we failed to see must not
 * look like no row.
 */
export async function everyRow<T>(db: Loose, table: string, columns: string, what: string, where: (q: Loose) => Loose = q => q, key = 'id'): Promise<T[]> {
  const { count, error: uncounted } = await where(db.from(table).select(key, { count: 'exact', head: true }))
  if (uncounted || count === null || count === undefined) throw new Error(`could not count ${what}: ${uncounted?.message ?? 'no answer'}`)
  const out: T[] = []
  for (let last: string | null = null; ;) {
    const q: Loose = where(db.from(table).select(columns)).order(key, { ascending: true }).limit(1000)
    const { data, error }: { data: T[] | null; error: { message: string } | null } = await (last === null ? q : q.gt(key, last))
    if (error) throw new Error(`could not read ${what}: ${error.message}`)
    if (!data?.length) break
    out.push(...data)
    last = String((data.at(-1) as Record<string, unknown>)[key])
  }
  if (out.length < count) throw new Error(`read only ${out.length} of ${count} rows of ${what}`)
  return out
}
