import type { SessionState, StartReviewResult } from '@hiszpanski/shared'
import { localDay, type LocalDay } from '../../platform/calendar'
import type { Clock } from '../../platform/clock'
import { inTransaction, type Db, type Tx } from '../../platform/db'
import { loadSettings } from '../reminders/settings-repository'
import { appendItems, newLessonCards, practiceQueue, reviewQueue, stageTwoOrder } from './session-builder'
import { loadSessionState, nextDueDay } from './session-state'

export interface SessionDeps {
  db: Db
  clock: Clock
  random: () => number
}

interface SessionRow {
  id: number
  kind: 'LEARN' | 'REVIEW' | 'PRACTICE'
  stage: number
  lessonId: number | null
}

export async function today(db: Db | Tx, clock: Clock): Promise<LocalDay> {
  const { timeZone } = await loadSettings(db)
  return localDay(clock.now(), timeZone)
}

/** Serializes session creation: only one session may be ACTIVE at a time. */
async function lockSessionCreation(tx: Tx): Promise<void> {
  await tx.$queryRaw`SELECT id FROM settings WHERE id = 1 FOR UPDATE`
}

async function abandonActive(tx: Tx): Promise<void> {
  await tx.studySession.updateMany({ where: { status: 'ACTIVE' }, data: { status: 'ABANDONED' } })
}

async function complete(tx: Tx, session: SessionRow, now: Date): Promise<void> {
  await tx.studySession.update({ where: { id: session.id }, data: { status: 'COMPLETED', completedAt: now } })
}

/**
 * Fills the given stage; empty stages are skipped. LEARN: 1 (ES→PL, lesson order),
 * 2 (PL→ES, shuffled), 3 (review of all lessons + encore). REVIEW/PRACTICE have one stage.
 */
export async function enterStage(tx: Tx, deps: SessionDeps, session: SessionRow, stage: number, day: LocalDay): Promise<void> {
  await tx.studySession.update({ where: { id: session.id }, data: { stage } })
  const cards = await stageCards(tx, deps, session, stage, day)
  if (cards.length > 0) return appendItems(tx, session.id, stage, cards)
  if (session.kind === 'LEARN' && stage < 3) return enterStage(tx, deps, session, stage + 1, day)
  return complete(tx, session, deps.clock.now())
}

async function stageCards(tx: Tx, deps: SessionDeps, session: SessionRow, stage: number, day: LocalDay) {
  if (session.kind === 'PRACTICE') return practiceQueue(tx)
  if (session.kind === 'LEARN' && session.lessonId !== null && stage === 1) {
    return newLessonCards(tx, session.lessonId, 'ES_PL')
  }
  if (session.kind === 'LEARN' && session.lessonId !== null && stage === 2) {
    return stageTwoOrder(await newLessonCards(tx, session.lessonId, 'PL_ES'), deps.random)
  }
  const encoreFrom = session.kind === 'LEARN' ? session.id : null
  return (await reviewQueue(tx, day, encoreFrom)).cards
}

/** Moves to the next stage (or completes) once every item of the current stage is graded. */
export async function advanceIfStageDone(tx: Tx, deps: SessionDeps, sessionId: number, day: LocalDay): Promise<void> {
  const open = await tx.sessionItem.count({ where: { sessionId, status: { not: 'GRADED' } } })
  if (open > 0) return
  const session = await tx.studySession.findUniqueOrThrow({ where: { id: sessionId } })
  if (session.kind === 'LEARN' && session.stage < 3) return enterStage(tx, deps, session, session.stage + 1, day)
  return complete(tx, session, deps.clock.now())
}

export async function startLearning(deps: SessionDeps, lessonId: number): Promise<SessionState> {
  return inTransaction(deps.db, async (tx) => {
    await lockSessionCreation(tx)
    const day = await today(tx, deps.clock)
    const active = await tx.studySession.findFirst({ where: { status: 'ACTIVE', kind: 'LEARN', lessonId } })
    if (active) return loadSessionState(tx, active.id, day)
    await abandonActive(tx)
    const session = await tx.studySession.create({ data: { kind: 'LEARN', stage: 1, lessonId } })
    await enterStage(tx, deps, session, 1, day)
    return loadSessionState(tx, session.id, day)
  })
}

export async function startReview(deps: SessionDeps): Promise<StartReviewResult> {
  return inTransaction(deps.db, async (tx) => {
    await lockSessionCreation(tx)
    const day = await today(tx, deps.clock)
    const queue = await reviewQueue(tx, day, null)
    if (queue.cards.length === 0) return { session: null, nextDueDay: await nextDueDay(tx, day) }
    await abandonActive(tx)
    const session = await tx.studySession.create({ data: { kind: 'REVIEW', stage: 3 } })
    await appendItems(tx, session.id, 3, queue.cards)
    return { session: await loadSessionState(tx, session.id, day), nextDueDay: null }
  })
}

/** Optional mixed training before cards are due; it never changes the schedule. */
export async function startPractice(deps: SessionDeps): Promise<SessionState | null> {
  return inTransaction(deps.db, async (tx) => {
    await lockSessionCreation(tx)
    const day = await today(tx, deps.clock)
    const cards = await practiceQueue(tx)
    if (cards.length === 0) return null
    await abandonActive(tx)
    const session = await tx.studySession.create({ data: { kind: 'PRACTICE', stage: 3 } })
    await appendItems(tx, session.id, 3, cards)
    return loadSessionState(tx, session.id, day)
  })
}

export async function activeSession(deps: SessionDeps): Promise<SessionState | null> {
  const day = await today(deps.db, deps.clock)
  const active = await deps.db.studySession.findFirst({ where: { status: 'ACTIVE' }, orderBy: { id: 'desc' } })
  return active ? loadSessionState(deps.db, active.id, day) : null
}

export async function sessionState(deps: SessionDeps, sessionId: number): Promise<SessionState> {
  return loadSessionState(deps.db, sessionId, await today(deps.db, deps.clock))
}
