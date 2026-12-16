import {
  PASSING_QUALITY,
  type CheckRequest,
  type CheckResult,
  type GradeRequest,
  type OverrideRequest,
  type SessionState,
} from '@hiszpanski/shared'
import { dateToDay, dayToDate, type LocalDay } from '../../platform/calendar'
import { inTransaction, type Tx } from '../../platform/db'
import { conflict, notFound } from '../../platform/http-errors'
import { checkAnswer, overrideAsCorrect } from '../answers/answer-check'
import { scheduleReview, type Sm2Result } from '../scheduling/sm2'
import { acceptedVariants, expectedAnswerOf, loadCardDetails } from './card-details'
import { advanceIfStageDone, today, type SessionDeps } from './session-flow'
import { correctionIndex } from './session-queue'
import { currentItem, loadSessionState } from './session-state'

type SessionRecord = NonNullable<Awaited<ReturnType<Tx['studySession']['findUnique']>>>
type ItemRecord = NonNullable<Awaited<ReturnType<Tx['sessionItem']['findUnique']>>>

/** Row lock: concurrent requests for one session (retries, second tab) are processed one by one. */
async function lockSession(tx: Tx, sessionId: number): Promise<SessionRecord> {
  await tx.$queryRaw`SELECT id FROM study_sessions WHERE id = ${sessionId} FOR UPDATE`
  const session = await tx.studySession.findUnique({ where: { id: sessionId } })
  if (!session) throw notFound('Nie znaleziono sesji nauki')
  return session
}

async function findItem(tx: Tx, sessionId: number, itemId: number): Promise<ItemRecord> {
  const item = await tx.sessionItem.findFirst({ where: { id: itemId, sessionId } })
  if (!item) throw notFound('Nie znaleziono karty w tej sesji')
  return item
}

async function staleConflict(tx: Tx, sessionId: number, day: LocalDay): Promise<never> {
  throw conflict('Sesja została zmieniona w innym miejscu. Wczytano aktualny stan.', await loadSessionState(tx, sessionId, day))
}

async function requireCurrent(tx: Tx, session: SessionRecord, item: ItemRecord, version: number, day: LocalDay) {
  const current = await currentItem(tx, session.id)
  if (session.status !== 'ACTIVE' || current?.id !== item.id || session.version !== version) {
    await staleConflict(tx, session.id, day)
  }
}

async function bumpVersion(tx: Tx, sessionId: number): Promise<void> {
  await tx.studySession.update({ where: { id: sessionId }, data: { version: { increment: 1 } } })
}

export async function checkItem(deps: SessionDeps, sessionId: number, itemId: number, input: CheckRequest): Promise<SessionState> {
  return inTransaction(deps.db, async (tx) => {
    const day = await today(tx, deps.clock)
    const session = await lockSession(tx, sessionId)
    const item = await findItem(tx, sessionId, itemId)
    if (item.status !== 'PENDING') return loadSessionState(tx, sessionId, day)
    await requireCurrent(tx, session, item, input.expectedVersion, day)
    const card = (await loadCardDetails(tx, [item.cardId])).get(item.cardId)
    if (!card) throw notFound('Nie znaleziono karty')
    const result = checkAnswer({
      answer: input.answer,
      giveUp: input.giveUp,
      language: card.direction === 'PL_ES' ? 'es' : 'pl',
      expected: expectedAnswerOf(card),
      variants: await acceptedVariants(tx, card),
    })
    await tx.sessionItem.update({
      where: { id: item.id },
      data: { status: 'CHECKED', answer: input.answer, checkResult: { ...result }, checkedAt: deps.clock.now() },
    })
    await bumpVersion(tx, sessionId)
    return loadSessionState(tx, sessionId, day)
  })
}

/** "Uznaj moją odpowiedź": the user accepts an equivalent translation before grading. */
export async function overrideItem(deps: SessionDeps, sessionId: number, itemId: number, input: OverrideRequest): Promise<SessionState> {
  return inTransaction(deps.db, async (tx) => {
    const day = await today(tx, deps.clock)
    const session = await lockSession(tx, sessionId)
    const item = await findItem(tx, sessionId, itemId)
    const result = item.checkResult as unknown as CheckResult | null
    if (item.status !== 'CHECKED' || !result || result.overridden) return loadSessionState(tx, sessionId, day)
    await requireCurrent(tx, session, item, input.expectedVersion, day)
    if (result.verdict !== 'incorrect') throw conflict('Tę odpowiedź można tylko ocenić')
    await tx.sessionItem.update({ where: { id: item.id }, data: { checkResult: { ...overrideAsCorrect(result) } } })
    await bumpVersion(tx, sessionId)
    return loadSessionState(tx, sessionId, day)
  })
}

/**
 * Only the first presentation of a card counts for SM-2: new cards in learning stages and due
 * cards in stage 3. Corrections, encore and practice are history only.
 */
async function affectsSchedule(tx: Tx, session: SessionRecord, item: ItemRecord, day: LocalDay): Promise<boolean> {
  if (session.kind === 'PRACTICE' || item.kind !== 'PRIMARY') return false
  const state = await tx.reviewState.findUnique({ where: { cardId: item.cardId } })
  if (!state) return false
  if (item.stage < 3) return state.introducedAt === null
  if (!state.introducedAt || !state.dueDay || dateToDay(state.dueDay) > day) return false
  const earlier = await tx.reviewEvent.count({ where: { sessionId: session.id, cardId: item.cardId, affectsSchedule: true } })
  return earlier === 0
}

async function insertCorrection(tx: Tx, item: ItemRecord): Promise<void> {
  const pending = await tx.sessionItem.findMany({
    where: { sessionId: item.sessionId, stage: item.stage, status: { not: 'GRADED' } },
    orderBy: [{ position: 'asc' }, { id: 'asc' }],
    include: { card: { select: { entryId: true } } },
  })
  const card = await tx.card.findUniqueOrThrow({ where: { id: item.cardId } })
  const index = correctionIndex(pending.map((p) => p.card.entryId), card.entryId)
  const target = pending[index]
  let position: number
  if (target) {
    position = target.position
    await tx.sessionItem.updateMany({
      where: { sessionId: item.sessionId, position: { gte: position } },
      data: { position: { increment: 1 } },
    })
  } else {
    const last = await tx.sessionItem.aggregate({ where: { sessionId: item.sessionId }, _max: { position: true } })
    position = (last._max.position ?? 0) + 1
  }
  await tx.sessionItem.create({
    data: { sessionId: item.sessionId, cardId: item.cardId, stage: item.stage, kind: 'CORRECTION', position },
  })
}

async function applyReview(tx: Tx, cardId: number, quality: number, schedule: Sm2Result | null, now: Date): Promise<void> {
  const failed = quality < PASSING_QUALITY
  const base = { lastReviewedAt: now, attemptCount: { increment: 1 }, errorCount: { increment: failed ? 1 : 0 } }
  if (!schedule) {
    await tx.reviewState.update({ where: { cardId }, data: base })
    return
  }
  const state = await tx.reviewState.findUniqueOrThrow({ where: { cardId } })
  await tx.reviewState.update({
    where: { cardId },
    data: {
      ...base,
      introducedAt: state.introducedAt ?? now,
      repetitions: schedule.repetitions,
      intervalDays: schedule.intervalDays,
      easeFactor: schedule.easeFactor,
      dueDay: dayToDate(schedule.dueDay),
    },
  })
}

export async function gradeItem(deps: SessionDeps, sessionId: number, itemId: number, input: GradeRequest): Promise<SessionState> {
  return inTransaction(deps.db, async (tx) => {
    const day = await today(tx, deps.clock)
    const session = await lockSession(tx, sessionId)
    const item = await findItem(tx, sessionId, itemId)
    // A retried request or a second tab: the grade is already stored, return the state unchanged.
    if (item.status === 'GRADED') return loadSessionState(tx, sessionId, day)
    await requireCurrent(tx, session, item, input.expectedVersion, day)
    if (item.status !== 'CHECKED') throw conflict('Najpierw sprawdź odpowiedź')
    const result = item.checkResult as unknown as CheckResult
    const now = deps.clock.now()
    const state = await tx.reviewState.findUniqueOrThrow({ where: { cardId: item.cardId } })
    const schedule = (await affectsSchedule(tx, session, item, day)) ? scheduleReview(state, input.quality, day) : null
    await applyReview(tx, item.cardId, input.quality, schedule, now)
    await tx.reviewEvent.create({
      data: {
        cardId: item.cardId,
        sessionId,
        sessionItemId: item.id,
        quality: input.quality,
        answer: item.answer ?? '',
        verdict: result.verdict,
        overridden: result.overridden,
        affectsSchedule: schedule !== null,
        previousInterval: schedule ? state.intervalDays : null,
        nextInterval: schedule?.intervalDays ?? null,
        previousEase: schedule ? state.easeFactor : null,
        nextEase: schedule?.easeFactor ?? null,
        nextDueDay: schedule ? dayToDate(schedule.dueDay) : null,
        answeredAt: now,
      },
    })
    await tx.sessionItem.update({ where: { id: item.id }, data: { status: 'GRADED', quality: input.quality, gradedAt: now } })
    if (input.quality < PASSING_QUALITY) await insertCorrection(tx, item)
    await advanceIfStageDone(tx, deps, sessionId, day)
    await bumpVersion(tx, sessionId)
    return loadSessionState(tx, sessionId, day)
  })
}
