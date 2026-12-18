import { dayToDate, localDay, localTime } from '../../platform/calendar'
import { ACTIVE_CARD } from '../sessions/session-builder'
import type { Clock } from '../../platform/clock'
import type { Db } from '../../platform/db'
import { reminderMessage } from '../sessions/dashboard'
import type { PushSender } from './push-sender'
import { loadSettings } from './settings-repository'

export interface ReminderTickResult {
  sent: number
  skipped: string | null
}

/**
 * Claims the day for one subscription before sending: a conditional UPDATE guarantees at most
 * one reminder per device per local day, even with overlapping ticks or several app instances.
 */
async function claimDay(db: Db, id: number, day: Date): Promise<boolean> {
  const claimed = await db.$executeRaw`
    UPDATE push_subscriptions SET last_sent_day = ${day}
    WHERE id = ${id} AND (last_sent_day IS NULL OR last_sent_day <> ${day})`
  return claimed === 1
}

export async function sendDueReminders(db: Db, clock: Clock, sender: PushSender): Promise<ReminderTickResult> {
  const settings = await loadSettings(db)
  if (!settings.reminderEnabled) return { sent: 0, skipped: 'disabled' }
  const now = clock.now()
  if (localTime(now, settings.timeZone) < settings.reminderTime) return { sent: 0, skipped: 'too_early' }
  const today = dayToDate(localDay(now, settings.timeZone))
  const due = await db.reviewState.count({ where: { introducedAt: { not: null }, dueDay: { lte: today }, card: ACTIVE_CARD } })
  if (due === 0) return { sent: 0, skipped: 'nothing_due' }
  const payload = JSON.stringify({ title: 'Hiszpański', body: reminderMessage(due, true), url: '/' })
  let sent = 0
  for (const subscription of await db.pushSubscription.findMany()) {
    if (!(await claimDay(db, subscription.id, today))) continue
    const outcome = await sender.send(subscription, payload)
    if (outcome === 'sent') sent++
    if (outcome === 'gone') await db.pushSubscription.delete({ where: { id: subscription.id } })
    if (outcome === 'failed') {
      await db.pushSubscription.update({ where: { id: subscription.id }, data: { lastSentDay: subscription.lastSentDay } })
    }
  }
  return { sent, skipped: null }
}

export function startReminderLoop(db: Db, clock: Clock, sender: PushSender, intervalMs = 60_000): () => void {
  const timer = setInterval(() => {
    sendDueReminders(db, clock, sender).catch((error: unknown) => console.error('[reminders] tick failed', error))
  }, intervalMs)
  return () => clearInterval(timer)
}
