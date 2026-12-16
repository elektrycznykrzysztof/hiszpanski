import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { DashboardStats, ReminderSettings } from '@hiszpanski/shared'
import type { PushOutcome, PushSender, StoredSubscription } from '../../src/modules/reminders/push-sender'
import { sendDueReminders } from '../../src/modules/reminders/reminder-scheduler'
import { createLesson, createTestApp, importText, migrateOnce, resetDb, type TestApp } from '../support/test-app'

class FakeSender implements PushSender {
  sent: { endpoint: string; payload: string }[] = []
  outcome: PushOutcome = 'sent'
  async send(subscription: StoredSubscription, payload: string): Promise<PushOutcome> {
    this.sent.push({ endpoint: subscription.endpoint, payload })
    return this.outcome
  }
}

const PUSH_ENV = { VAPID_PUBLIC_KEY: 'BPublicKeyForTests', VAPID_PRIVATE_KEY: 'private', VAPID_SUBJECT: 'mailto:test@example.com' }
let app: TestApp
let noPush: TestApp

beforeAll(async () => {
  migrateOnce()
  app = await createTestApp({ env: PUSH_ENV })
  noPush = await createTestApp({ db: app.db })
})
beforeEach(async () => {
  await resetDb(app.db)
  app.clock.set('2026-04-10T15:00:00Z') // 17:00 in Warsaw
  noPush.clock.set('2026-04-10T15:00:00Z')
  await createLesson(app)
  await importText(app, 1, 'Hola - Cześć')
  await app.db.reviewState.updateMany({ data: { introducedAt: new Date(), dueDay: new Date('2026-04-10T00:00:00Z') } })
})
afterAll(async () => {
  await noPush.cleanup()
  await app.cleanup()
})

async function subscribe(endpoint: string): Promise<ReminderSettings> {
  return app.json<ReminderSettings>('POST', '/api/reminders/push', { endpoint, keys: { p256dh: 'p', auth: 'a' } })
}

describe('reminders', () => {
  test('default settings: enabled at 19:00 in Europe/Warsaw', async () => {
    const settings = await app.json<ReminderSettings>('GET', '/api/reminders')
    expect(settings).toMatchObject({ enabled: true, time: '19:00', timeZone: 'Europe/Warsaw', pushAvailable: true, vapidPublicKey: 'BPublicKeyForTests' })
    const invalid = await app.request('PUT', '/api/reminders', { enabled: true, time: '25:00', timeZone: 'Europe/Warsaw' })
    expect(invalid.status).toBe(400)
  })

  test('in-app reminder shows due cards and works without push', async () => {
    const dashboard = await noPush.json<DashboardStats>('GET', '/api/dashboard')
    expect(dashboard).toMatchObject({ dueToday: 2, overdue: 0, reminder: { show: true } })
    expect(dashboard.reminder.message).toContain('2 kart')
    const settings = await noPush.json<ReminderSettings>('GET', '/api/reminders')
    expect(settings.pushAvailable).toBe(false)
    expect((await noPush.request('POST', '/api/reminders/push', { endpoint: 'https://push.example/x', keys: { p256dh: 'p', auth: 'a' } })).status).toBe(400)
  })

  test('push: nothing before the reminder time, then once per device per day', async () => {
    const sender = new FakeSender()
    await subscribe('https://push.example/phone')
    await subscribe('https://push.example/laptop')
    expect(await sendDueReminders(app.db, app.clock, sender)).toEqual({ sent: 0, skipped: 'too_early' })
    app.clock.set('2026-04-10T17:05:00Z') // 19:05 local
    expect((await sendDueReminders(app.db, app.clock, sender)).sent).toBe(2)
    expect((await sendDueReminders(app.db, app.clock, sender)).sent).toBe(0)
    await Promise.all([sendDueReminders(app.db, app.clock, sender), sendDueReminders(app.db, app.clock, sender)])
    expect(sender.sent).toHaveLength(2)
    expect(JSON.parse(sender.sent[0]?.payload ?? '{}').body).toContain('2 kart')
    app.clock.set('2026-04-11T17:05:00Z')
    expect((await sendDueReminders(app.db, app.clock, sender)).sent).toBe(2)
  })

  test('unsubscribe, disabled reminders and expired subscriptions', async () => {
    const sender = new FakeSender()
    app.clock.set('2026-04-10T18:00:00Z')
    await subscribe('https://push.example/phone')
    await app.json('DELETE', '/api/reminders/push', { endpoint: 'https://push.example/phone' })
    expect((await sendDueReminders(app.db, app.clock, sender)).sent).toBe(0)

    await subscribe('https://push.example/gone')
    sender.outcome = 'gone'
    await sendDueReminders(app.db, app.clock, sender)
    expect(await app.db.pushSubscription.count()).toBe(0)

    await subscribe('https://push.example/phone')
    await app.json('PUT', '/api/reminders', { enabled: false, time: '19:00', timeZone: 'Europe/Warsaw' })
    expect(await sendDueReminders(app.db, app.clock, sender)).toEqual({ sent: 0, skipped: 'disabled' })
    const dashboard = await app.json<DashboardStats>('GET', '/api/dashboard')
    expect(dashboard.reminder.show).toBe(false)
  })

  test('no push when nothing is due', async () => {
    await app.db.reviewState.updateMany({ data: { dueDay: new Date('2026-04-12T00:00:00Z') } })
    app.clock.set('2026-04-10T18:00:00Z')
    await subscribe('https://push.example/phone')
    expect(await sendDueReminders(app.db, app.clock, new FakeSender())).toEqual({ sent: 0, skipped: 'nothing_due' })
  })

  test('failed delivery is retried on a later tick', async () => {
    const sender = new FakeSender()
    app.clock.set('2026-04-10T18:00:00Z')
    await subscribe('https://push.example/phone')
    sender.outcome = 'failed'
    expect((await sendDueReminders(app.db, app.clock, sender)).sent).toBe(0)
    sender.outcome = 'sent'
    expect((await sendDueReminders(app.db, app.clock, sender)).sent).toBe(1)
  })
})

describe('health and SPA', () => {
  test('/api/health reports ok', async () => {
    expect(await app.json('GET', '/api/health')).toEqual({ status: 'ok' })
  })

  test('unknown API path returns JSON 404', async () => {
    const response = await app.request('GET', '/api/nope')
    expect(response.status).toBe(404)
  })
})
