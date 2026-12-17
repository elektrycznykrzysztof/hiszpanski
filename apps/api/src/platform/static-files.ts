import { Elysia } from 'elysia'
import { resolve, sep } from 'node:path'

/** Serves the production Vue build; unknown paths fall back to index.html for client routing. */
export function staticFiles(distPath: string) {
  const root = resolve(distPath)
  const index = Bun.file(resolve(root, 'index.html'))
  return new Elysia().get('/*', async ({ path }) => {
    const target = resolve(root, `.${decodeURIComponent(path)}`)
    if (target.startsWith(root + sep)) {
      const file = Bun.file(target)
      if (await file.exists()) {
        const immutable = target.includes(`${sep}assets${sep}`)
        return new Response(file, { headers: { 'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache' } })
      }
    }
    return new Response(index, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' } })
  })
}
