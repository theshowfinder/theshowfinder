'use server'

import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { requireAdmin } from '@/lib/admin-auth'
import { mergeVenueInto, markNotSameVenue, addVenueAlias } from '@/lib/venueMerge'

const back = (msg: string, q?: string) => redirect(`/admin/venues?${new URLSearchParams({ msg, ...(q ? { q } : {}) }).toString()}`)

export async function mergeVenuesAction(form: FormData) {
  await requireAdmin()
  const keep = String(form.get('keep') ?? ''), dup = String(form.get('dup') ?? '')
  let msg: string
  try {
    const r = await mergeVenueInto(keep, dup)
    msg = `Merged: ${r.eventsMoved} show${r.eventsMoved === 1 ? '' : 's'} moved; the other name is saved as an alias.`
  } catch (e) { msg = `Could not merge: ${e instanceof Error ? e.message : String(e)}` }
  revalidatePath('/admin/venues')
  back(msg)
}

export async function notSameVenueAction(form: FormData) {
  await requireAdmin()
  await markNotSameVenue(String(form.get('a') ?? ''), String(form.get('b') ?? ''))
  revalidatePath('/admin/venues')
  back('Marked as two different places. They will not be suggested again.')
}

export async function addAliasAction(form: FormData) {
  await requireAdmin()
  const q = String(form.get('q') ?? '')
  try { await addVenueAlias(String(form.get('venue') ?? ''), String(form.get('alias') ?? '')) } catch (e) { back(`Could not save: ${e instanceof Error ? e.message : String(e)}`, q) }
  revalidatePath('/admin/venues')
  back('Alias saved: feeds that spell the venue that way now land on this record.', q)
}
