// The release check. Stops at nothing: runs every step, prints one table and exits 1 if any step failed.
//   npm run release:check   everything, including the isolated build and smoke test (GitHub, or before a push)
//   npm run release:gate    the same without the smoke test (runs inside every Vercel build, before `next build`)
import { spawn } from 'node:child_process'

// Lint warnings on the day this gate was added (29 Dec 2026). New ones fail the check; lower this as they are cleared.
const LINT_WARNINGS_ALLOWED = 22
const STEPS = [
  ['Lint', ['npx', 'eslint', '--max-warnings', String(LINT_WARNINGS_ALLOWED)]],
  ['Types', ['npm', 'run', '-s', 'typecheck']],
  ['Unit tests', ['npm', 'test', '-s']],
  ['Known-issue fixtures', ['npm', 'run', '-s', 'test:release']],
  ...(process.argv.includes('--no-smoke') ? [] : [['Build and smoke (isolated)', ['npm', 'run', '-s', 'test:smoke']]]),
]
// The checks get only what tools need to run, never the project's own settings: a live Vercel build has the real ones
// (keys, limits), which changed a test's answer on 29 Dec 2026 and must not be within reach of test code anyway.
const TOOL_ENV = /^(PATH|HOME|USER|LOGNAME|SHELL|PWD|LANG|LC_\w+|TERM|TMPDIR|TEMP|TMP|CI|SYSTEMROOT|NODE_OPTIONS|NODE_EXTRA_CA_CERTS|SSL_CERT_\w+|npm_\w+|(HTTPS?|NO|ALL)_PROXY)$/i
const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => TOOL_ENV.test(k))), FORCE_COLOR: '0' }
const rows = [], known = new Set()
for (const [name, [cmd, ...args]] of STEPS) {
  const t = Date.now(); let out = ''
  const code = await new Promise(resolve => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], env })
    for (const s of [p.stdout, p.stderr]) s.on('data', d => { out += d })
    p.on('error', err => { out += err.message; resolve(1) }); p.on('close', resolve)
  })
  for (const m of out.matchAll(/(?:KNOWN FAILURE|KNOWN) (BL-\d+\w?)/g)) known.add(m[1])
  rows.push([name, code === 0 ? 'pass' : 'FAIL', `${Math.round((Date.now() - t) / 1000)}s`])
  console.log(`${code === 0 ? 'pass' : 'FAIL'}  ${name}`)
  if (code !== 0) console.log(`\n${out.split('\n').filter(l => !/^\s*(ok \d+|duration_ms|type:|---|\.\.\.|# Subtest)/.test(l)).slice(-80).join('\n')}\n`)
}
console.log(`\n${rows.map(r => `${r[1].padEnd(5)} ${r[2].padStart(5)}  ${r[0]}`).join('\n')}`)
if (known.size) console.log(`\nKnown failures still present (backlog, not fixed): ${[...known].sort().join(', ')}`)
const failed = rows.filter(r => r[1] === 'FAIL')
console.log(failed.length ? `\nRELEASE BLOCKED: ${failed.map(r => r[0]).join(', ')}` : '\nRelease check passed.')
process.exit(failed.length ? 1 : 0)
