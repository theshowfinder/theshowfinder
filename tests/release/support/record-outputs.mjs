// A Next.js build adapter that only writes down what the build hands to the host (Vercel uses one of these): which
// addresses are fixed files and which can be rebuilt. `next start` rebuilds both, so only this shows the difference.
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const recordOutputs = {
  name: 'record-outputs',
  onBuildComplete({ outputs, projectDir, distDir }) {
    const list = k => (outputs[k] ?? []).map(o => o.pathname)
    const dir = path.resolve(projectDir, distDir)
    mkdirSync(dir, { recursive: true })
    writeFileSync(path.join(dir, 'release-outputs.json'), JSON.stringify({ staticFiles: list('staticFiles').filter(p => !p.startsWith('/_next/')), prerenders: list('prerenders') }))
  },
}
export default recordOutputs
