import { Elysia, t } from 'elysia'
import type { AppContext } from '../../app-context'
import { clearProgress, clearWords, dataSummary } from './clear-data'
import { deleteLessons } from './delete-lessons'

/** Irreversible, so the client has to state the consent explicitly. */
const confirmed = t.Object({ confirm: t.Literal(true) })

export function maintenanceRoutes(ctx: AppContext) {
  const deps = { db: ctx.db, clock: ctx.clock, random: ctx.random }
  return new Elysia({ prefix: '/data' })
    .get('/', () => dataSummary(ctx.db))
    .delete('/progress', () => clearProgress(ctx.db), { body: confirmed })
    .delete('/words', () => clearWords(ctx.db), { body: confirmed })
    .delete('/lessons', ({ body }) => deleteLessons(deps, body.numbers), {
      body: t.Object({
        confirm: t.Literal(true),
        numbers: t.Array(t.Integer({ minimum: 1, maximum: 2_147_483_647 }), { minItems: 1, maxItems: 1000 }),
      }),
    })
}
