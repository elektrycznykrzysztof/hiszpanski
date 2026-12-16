import { isValidTime, type ReminderSettings } from '@hiszpanski/shared'
import { Elysia, t } from 'elysia'
import type { AppContext } from '../../app-context'
import { isValidTimeZone } from '../../platform/calendar'
import { badRequest } from '../../platform/http-errors'
import { loadSettings, saveSettings } from './settings-repository'

async function describe(ctx: AppContext): Promise<ReminderSettings> {
  const settings = await loadSettings(ctx.db)
  return {
    enabled: settings.reminderEnabled,
    time: settings.reminderTime,
    timeZone: settings.timeZone,
    pushAvailable: ctx.config.push !== null,
    vapidPublicKey: ctx.config.push?.publicKey ?? null,
    pushSubscriptions: await ctx.db.pushSubscription.count(),
  }
}

export function reminderRoutes(ctx: AppContext) {
  return new Elysia({ prefix: '/reminders' })
    .get('/', () => describe(ctx))
    .put(
      '/',
      async ({ body }) => {
        if (!isValidTime(body.time)) throw badRequest('Godzina musi mieć format GG:MM')
        if (!isValidTimeZone(body.timeZone)) throw badRequest('Nieznana strefa czasowa')
        await saveSettings(ctx.db, { reminderEnabled: body.enabled, reminderTime: body.time, timeZone: body.timeZone })
        return describe(ctx)
      },
      { body: t.Object({ enabled: t.Boolean(), time: t.String(), timeZone: t.String({ maxLength: 64 }) }) },
    )
    .post(
      '/push',
      async ({ body }) => {
        if (!ctx.config.push) throw badRequest('Powiadomienia push nie są skonfigurowane na serwerze')
        const data = { p256dh: body.keys.p256dh, auth: body.keys.auth }
        await ctx.db.pushSubscription.upsert({ where: { endpoint: body.endpoint }, create: { endpoint: body.endpoint, ...data }, update: data })
        return describe(ctx)
      },
      {
        body: t.Object({
          endpoint: t.String({ format: 'uri', maxLength: 2048 }),
          keys: t.Object({ p256dh: t.String({ maxLength: 256 }), auth: t.String({ maxLength: 256 }) }),
        }),
      },
    )
    .delete(
      '/push',
      async ({ body }) => {
        await ctx.db.pushSubscription.deleteMany({ where: { endpoint: body.endpoint } })
        return describe(ctx)
      },
      { body: t.Object({ endpoint: t.String({ maxLength: 2048 }) }) },
    )
}
