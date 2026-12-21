// Build check for crawler files (21 Dec 2026, after Google's robots.txt fetch failures). Runs before every build
// ("prebuild" in package.json), so Vercel fails the deployment instead of shipping a site Google can't crawl:
//  • public/robots.txt exists, lets Googlebot and Bingbot crawl the site and names the sitemap;
//  • no app route also generates robots.txt (two sources would conflict);
//  • the root layout doesn't mark the whole site noindex.
import { readFileSync, existsSync } from 'node:fs'

const fail = (msg) => { console.error(`SEO file check failed: ${msg}`); process.exit(1) }

if (!existsSync('public/robots.txt')) fail('public/robots.txt is missing')
for (const f of ['src/app/robots.ts', 'src/app/robots.js', 'src/app/robots.txt']) if (existsSync(f)) fail(`${f} conflicts with public/robots.txt; keep one robots.txt`)

const txt = readFileSync('public/robots.txt', 'utf8')
// Group the file into (user agents -> rules), the way crawlers read it.
const groups = []
let cur = null
for (const raw of txt.split(/\r?\n/)) {
  const line = raw.replace(/#.*/, '').trim()
  if (!line) continue
  const [k, ...rest] = line.split(':'); const key = k.trim().toLowerCase(); const val = rest.join(':').trim()
  if (key === 'user-agent') { if (!cur || cur.rules.length) { cur = { agents: [], rules: [] }; groups.push(cur) } cur.agents.push(val.toLowerCase()) }
  else if (cur && (key === 'allow' || key === 'disallow')) cur.rules.push({ key, val })
}
const groupFor = (bot) => groups.find(g => g.agents.includes(bot)) ?? groups.find(g => g.agents.includes('*'))
for (const bot of ['googlebot', 'bingbot']) {
  const g = groupFor(bot)
  if (!g) fail(`no rules apply to ${bot}`)
  if (g.rules.some(r => r.key === 'disallow' && r.val === '/') && !g.rules.some(r => r.key === 'allow' && r.val === '/')) fail(`${bot} is blocked from the whole site`)
}
if (!/^Sitemap:\s*https:\/\/www\.theshowfinder\.com\/sitemap\.xml\s*$/mi.test(txt)) fail('the Sitemap line for https://www.theshowfinder.com/sitemap.xml is missing')

const layout = readFileSync('src/app/layout.tsx', 'utf8')
if (/robots\s*:\s*\{[^}]*index\s*:\s*false/.test(layout) || /noindex/i.test(layout)) fail('src/app/layout.tsx marks the whole site noindex')

console.log('SEO file check passed: robots.txt allows Googlebot and Bingbot, sitemap listed, no site-wide noindex.')
