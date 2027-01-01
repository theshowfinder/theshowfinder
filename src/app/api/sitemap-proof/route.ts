// PROOF BRANCH, NEVER MERGE: asks for a rebuild the way the three jobs do, without running a job.
import { refreshSitemap } from '@/lib/refreshPage'

export const dynamic = 'force-dynamic'
export async function GET() {
  if (process.env.VERCEL_ENV !== 'preview') return new Response('not here', { status: 404 })
  refreshSitemap()
  return Response.json({ asked: new Date().toISOString() })
}
