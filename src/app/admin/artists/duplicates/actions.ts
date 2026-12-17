'use server'

import { revalidatePath } from 'next/cache'
import { requireAdmin } from '@/lib/admin-auth'
import { mergeArtistInto, markNotSameArtist } from '@/lib/artistMerge'

/** Merge every other record in the group into the one chosen to keep. */
export async function mergeArtistsAction(form: FormData) {
  await requireAdmin()
  const keep = String(form.get('keep') ?? '')
  const dups = String(form.get('dups') ?? '').split(',').filter(id => id && id !== keep)
  for (const d of dups) await mergeArtistInto(keep, d)
  revalidatePath('/admin/artists/duplicates')
}

/** These are different acts that share a name: never suggest them again. */
export async function notSameArtistAction(form: FormData) {
  await requireAdmin()
  const ids = String(form.get('ids') ?? '').split(',').filter(Boolean)
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) await markNotSameArtist(ids[i], ids[j])
  revalidatePath('/admin/artists/duplicates')
}
