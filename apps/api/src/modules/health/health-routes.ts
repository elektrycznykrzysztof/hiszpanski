import { Elysia } from 'elysia'
import type { AppContext } from '../../app-context'

export function healthRoutes(ctx: AppContext) {
  return new Elysia().get('/health', async ({ set }) => {
    try {
      await ctx.db.$queryRaw`SELECT 1`
      return { status: 'ok' }
    } catch {
      set.status = 503
      return { status: 'unavailable' }
    }
  })
}
