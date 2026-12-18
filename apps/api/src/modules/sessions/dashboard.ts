import type { DashboardStats } from '@hiszpanski/shared'
import { dayToDate, localDay, localTime } from '../../platform/calendar'
import type { Clock } from '../../platform/clock'
import type { Db } from '../../platform/db'
import { loadSettings } from '../reminders/settings-repository'
import { ACTIVE_CARD } from './session-builder'
import { nextDueDay } from './session-state'

export function reminderMessage(due: number, afterReminderTime: boolean): string | null {
  if (due === 0) return null
  const cards = due === 1 ? '1 karta czeka' : `${due} kart czeka`
  return afterReminderTime ? `Pora na codzienną powtórkę — ${cards} na Ciebie.` : `Na dziś: ${cards} na powtórkę.`
}

export async function dashboardStats(db: Db, clock: Clock): Promise<DashboardStats> {
  const settings = await loadSettings(db)
  const now = clock.now()
  const today = localDay(now, settings.timeZone)
  const introduced = { introducedAt: { not: null }, card: ACTIVE_CARD }
  const [overdue, dueToday, active] = await Promise.all([
    db.reviewState.count({ where: { ...introduced, dueDay: { lt: dayToDate(today) } } }),
    db.reviewState.count({ where: { ...introduced, dueDay: dayToDate(today) } }),
    db.studySession.findFirst({ where: { status: 'ACTIVE' }, orderBy: { id: 'desc' }, include: { lesson: true } }),
  ])
  const afterReminder = localTime(now, settings.timeZone) >= settings.reminderTime
  const message = settings.reminderEnabled ? reminderMessage(overdue + dueToday, afterReminder) : null
  return {
    today,
    overdue,
    dueToday,
    nextDueDay: await nextDueDay(db, today),
    activeSession: active
      ? { id: active.id, kind: active.kind, lessonNumber: active.lesson?.number ?? null, stage: active.stage as 1 | 2 | 3 }
      : null,
    reminder: { show: message !== null, message },
  }
}
