// Lets `node --test` load the real application modules that use the '@/' alias or extensionless imports.
import { registerHooks } from 'node:module'
import { existsSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const withExt = base => ['', '.ts', '.tsx', '/index.ts'].map(e => base + e).find(p => /\.[a-z]+$/.test(p) && existsSync(p))
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'next/cache' || specifier === 'next/server') return next(`${specifier}.js`, context)
    let base = null
    if (specifier.startsWith('@/')) base = path.join(root, 'src', specifier.slice(2))
    else if (/^\.\.?\//.test(specifier) && context.parentURL?.startsWith('file:') && !context.parentURL.includes('/node_modules/')) base = path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier)
    const hit = base && withExt(base)
    return hit ? { url: pathToFileURL(hit).href, shortCircuit: true } : next(specifier, context)
  },
  // The app imports .json files without the attribute Node asks for.
  load: (url, context, next) => next(url, url.startsWith('file:') && url.endsWith('.json') ? { ...context, importAttributes: { type: 'json' } } : context),
})
