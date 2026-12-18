import { REVIEW_SESSION_LIMIT, type Direction } from '@hiszpanski/shared'
import { dateToDay, dayToDate, type LocalDay } from '../../platform/calendar'
import type { Db, Tx } from '../../platform/db'
import {
  RECENT_ATTEMPTS,
  selectPracticeCards,
  selectReviewCards,
  type ReviewCandidate,
} from '../scheduling/review-ranking'
import { shuffle, spreadSiblings } from './session-queue'

/** A pair removed from every lesson pauses its reviews (history and schedule are kept). */
export const ACTIVE_CARD = { entry: { lessons: { some: { status: 'ACTIVE' as const } } } }

export const ENCORE_LIMIT = 10
export const PRACTICE_LIMIT = 20

export interface QueuedCard {
  cardId: number
  entryId: number
  kind: 'PRIMARY' | 'ENCORE'
}

/** Cards of the lesson in one direction that were never graded in a learning stage. */
export async function newLessonCards(tx: Tx, lessonId: number, direction: Direction): Promise<QueuedCard[]> {
  const links = await tx.lessonEntry.findMany({
    where: { lessonId, status: 'ACTIVE' },
    orderBy: { position: 'asc' },
    include: { entry: { include: { cards: { where: { direction }, include: { reviewState: true } } } } },
  })
  return links.flatMap((link) =>
    link.entry.cards
      .filter((card) => !card.reviewState?.introducedAt)
      .map((card) => ({ cardId: card.id, entryId: card.entryId, kind: 'PRIMARY' as const })),
  )
}

export function stageTwoOrder(cards: QueuedCard[], random: () => number): QueuedCard[] {
  return shuffle(cards, random)
}

async function recentResults(db: Db | Tx, cardIds: number[]): Promise<Map<number, boolean[]>> {
  const result = new Map<number, boolean[]>()
  if (cardIds.length === 0) return result
  const rows = await db.reviewEvent.findMany({
    where: { cardId: { in: cardIds } },
    orderBy: [{ answeredAt: 'desc' }, { id: 'desc' }],
    select: { cardId: true, quality: true },
  })
  for (const row of rows) {
    const list = result.get(row.cardId) ?? []
    if (list.length < RECENT_ATTEMPTS) list.push(row.quality >= 3)
    result.set(row.cardId, list)
  }
  return result
}

async function candidates(db: Db | Tx, dueOnOrBefore: LocalDay | null): Promise<ReviewCandidate[]> {
  const states = await db.reviewState.findMany({
    where: {
      introducedAt: { not: null },
      dueDay: dueOnOrBefore ? { lte: dayToDate(dueOnOrBefore) } : { not: null },
      card: ACTIVE_CARD,
    },
    include: { card: { select: { entryId: true } } },
  })
  const recent = await recentResults(db, states.map((s) => s.cardId))
  return states.map((s) => ({
    cardId: s.cardId,
    entryId: s.card.entryId,
    dueDay: dateToDay(s.dueDay as Date),
    intervalDays: s.intervalDays,
    easeFactor: s.easeFactor,
    lastReviewedAt: s.lastReviewedAt,
    recentResults: recent.get(s.cardId) ?? [],
  }))
}

export function dueCandidates(db: Db | Tx, today: LocalDay): Promise<ReviewCandidate[]> {
  return candidates(db, today)
}

/** Cards that failed at least once in this session; used for the post-lesson encore. */
async function strugglingCards(tx: Tx, sessionId: number): Promise<QueuedCard[]> {
  const events = await tx.reviewEvent.findMany({
    where: { sessionId, quality: { lt: 3 }, card: ACTIVE_CARD },
    distinct: ['cardId'],
    orderBy: { cardId: 'asc' },
    include: { card: { select: { entryId: true } } },
  })
  return events.map((e) => ({ cardId: e.cardId, entryId: e.card.entryId, kind: 'ENCORE' as const }))
}

export interface ReviewQueue {
  cards: QueuedCard[]
  leftOver: number
}

/** Stage 3: up to 50 due cards from all lessons, then an encore of difficult cards if slots remain. */
export async function reviewQueue(tx: Tx, today: LocalDay, encoreFromSession: number | null): Promise<ReviewQueue> {
  const { selected, left } = selectReviewCards(await dueCandidates(tx, today), today, REVIEW_SESSION_LIMIT)
  const due: QueuedCard[] = selected.map((c) => ({ cardId: c.cardId, entryId: c.entryId, kind: 'PRIMARY' }))
  const free = Math.min(ENCORE_LIMIT, REVIEW_SESSION_LIMIT - due.length)
  const taken = new Set(due.map((c) => c.cardId))
  const encore =
    encoreFromSession === null || free <= 0
      ? []
      : (await strugglingCards(tx, encoreFromSession)).filter((c) => !taken.has(c.cardId)).slice(0, free)
  return { cards: spreadSiblings([...due, ...encore], (c) => c.entryId), leftOver: left }
}

export async function practiceQueue(tx: Tx): Promise<QueuedCard[]> {
  const picked = selectPracticeCards(await candidates(tx, null), PRACTICE_LIMIT)
  const cards = picked.map((c) => ({ cardId: c.cardId, entryId: c.entryId, kind: 'PRIMARY' as const }))
  return spreadSiblings(cards, (c) => c.entryId)
}

export async function appendItems(tx: Tx, sessionId: number, stage: number, cards: QueuedCard[]): Promise<void> {
  const last = await tx.sessionItem.aggregate({ where: { sessionId }, _max: { position: true } })
  const start = (last._max.position ?? 0) + 1
  await tx.sessionItem.createMany({
    data: cards.map((card, i) => ({ sessionId, cardId: card.cardId, stage, kind: card.kind, position: start + i })),
  })
}
