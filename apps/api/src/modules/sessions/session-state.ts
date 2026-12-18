import type { CheckResult, SessionCard, SessionStage, SessionState } from '@hiszpanski/shared'
import { dateToDay, dayToDate, type LocalDay } from '../../platform/calendar'
import type { Db, Tx } from '../../platform/db'
import { notFound } from '../../platform/http-errors'
import { loadCardDetails, promptOf } from './card-details'
import { ACTIVE_CARD } from './session-builder'
import { buildSummary } from './session-summary'

export async function currentItem(db: Db | Tx, sessionId: number) {
  return db.sessionItem.findFirst({
    where: { sessionId, status: { not: 'GRADED' } },
    orderBy: [{ position: 'asc' }, { id: 'asc' }],
  })
}

async function currentCard(db: Db | Tx, sessionId: number): Promise<SessionCard | null> {
  const item = await currentItem(db, sessionId)
  if (!item) return null
  const card = (await loadCardDetails(db, [item.cardId])).get(item.cardId)
  if (!card) return null
  return {
    itemId: item.id,
    cardId: item.cardId,
    entryId: card.entryId,
    direction: card.direction,
    prompt: promptOf(card),
    lessonNumbers: card.lessonNumbers,
    kind: item.kind,
    stage: item.stage as SessionStage,
    checked: item.status === 'CHECKED' ? (item.checkResult as unknown as CheckResult) : null,
  }
}

/** Due cards not already queued in this session, so the user sees what is left for later. */
async function dueOutside(db: Db | Tx, sessionId: number, today: LocalDay): Promise<number> {
  return db.reviewState.count({
    where: {
      introducedAt: { not: null },
      dueDay: { lte: dayToDate(today) },
      card: { ...ACTIVE_CARD, sessionItems: { none: { sessionId, status: { not: 'GRADED' } } } },
    },
  })
}

export async function nextDueDay(db: Db | Tx, after: LocalDay): Promise<LocalDay | null> {
  const next = await db.reviewState.findFirst({
    where: { introducedAt: { not: null }, dueDay: { gt: dayToDate(after) }, card: ACTIVE_CARD },
    orderBy: { dueDay: 'asc' },
    select: { dueDay: true },
  })
  return next?.dueDay ? dateToDay(next.dueDay) : null
}

export async function loadSessionState(db: Db | Tx, sessionId: number, today: LocalDay): Promise<SessionState> {
  const session = await db.studySession.findUnique({ where: { id: sessionId }, include: { lesson: true } })
  if (!session) throw notFound('Nie znaleziono sesji nauki')
  const [answered, remaining, corrections] = await Promise.all([
    db.sessionItem.count({ where: { sessionId, status: 'GRADED' } }),
    db.sessionItem.count({ where: { sessionId, status: { not: 'GRADED' } } }),
    db.sessionItem.count({ where: { sessionId, kind: 'CORRECTION' } }),
  ])
  return {
    id: session.id,
    kind: session.kind,
    lessonNumber: session.lesson?.number ?? null,
    status: session.status,
    stage: session.stage as SessionStage,
    version: session.version,
    progress: { answered, remaining, corrections },
    current: session.status === 'ACTIVE' ? await currentCard(db, sessionId) : null,
    summary: session.status === 'COMPLETED' ? await buildSummary(db, sessionId) : null,
    dueRemaining: await dueOutside(db, sessionId, today),
    nextDueDay: await nextDueDay(db, today),
  }
}
