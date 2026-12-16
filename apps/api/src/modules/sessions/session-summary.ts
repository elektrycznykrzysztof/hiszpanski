import type { SessionSummary } from '@hiszpanski/shared'
import { dateToDay } from '../../platform/calendar'
import type { Db, Tx } from '../../platform/db'
import { loadCardDetails } from './card-details'

const HARDEST_LIMIT = 5
const UPCOMING_LIMIT = 5

/** First-attempt results are reported separately from the outcome after corrections. */
export async function buildSummary(db: Db | Tx, sessionId: number): Promise<SessionSummary> {
  const items = await db.sessionItem.findMany({
    where: { sessionId, status: 'GRADED' },
    orderBy: { position: 'asc' },
    select: { cardId: true, kind: true, quality: true },
  })
  const primary = items.filter((i) => i.kind === 'PRIMARY')
  const lastQuality = new Map<number, number>()
  const errors = new Map<number, number>()
  for (const item of items) {
    lastQuality.set(item.cardId, item.quality ?? 0)
    if ((item.quality ?? 0) < 3) errors.set(item.cardId, (errors.get(item.cardId) ?? 0) + 1)
  }
  return {
    firstAttempt: { correct: primary.filter((i) => (i.quality ?? 0) >= 3).length, total: primary.length },
    corrections: items.filter((i) => i.kind === 'CORRECTION').length,
    afterCorrections: { passed: [...lastQuality.values()].filter((q) => q >= 3).length, total: lastQuality.size },
    hardest: await hardest(db, errors),
    upcoming: await upcoming(db, [...lastQuality.keys()]),
  }
}

async function hardest(db: Db | Tx, errors: Map<number, number>): Promise<SessionSummary['hardest']> {
  const top = [...errors.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, HARDEST_LIMIT)
  const details = await loadCardDetails(db, top.map(([cardId]) => cardId))
  return top.flatMap(([cardId, count]) => {
    const card = details.get(cardId)
    return card ? [{ spanish: card.spanish, polish: card.polish, direction: card.direction, errors: count }] : []
  })
}

async function upcoming(db: Db | Tx, cardIds: number[]): Promise<SessionSummary['upcoming']> {
  const groups = await db.reviewState.groupBy({
    by: ['dueDay'],
    where: { cardId: { in: cardIds }, dueDay: { not: null } },
    _count: { _all: true },
    orderBy: { dueDay: 'asc' },
    take: UPCOMING_LIMIT,
  })
  return groups.map((g) => ({ day: dateToDay(g.dueDay as Date), count: g._count._all }))
}
