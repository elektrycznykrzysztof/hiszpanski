import { Prisma } from '../../generated/prisma/client'
import type { Tx } from '../../platform/db'
import { advanceIfStageDone, today, type SessionDeps } from './session-flow'

/**
 * Keeps running sessions consistent with edits of a lesson's word list. Only items that were
 * not graded yet are touched, so nothing is counted twice and no answer is penalised.
 */

/** Sessions affected by a change of an item in `lessonId`; `global` adds review/practice sessions. */
async function affectedItems(tx: Tx, cardIds: number[], lessonId: number, global: boolean) {
  return tx.sessionItem.findMany({
    where: {
      cardId: { in: cardIds },
      status: { not: 'GRADED' },
      session: {
        status: 'ACTIVE',
        OR: global ? [{ lessonId }, { kind: { in: ['REVIEW', 'PRACTICE'] } }, { kind: 'LEARN', stage: 3 }] : [{ lessonId }],
      },
    },
    select: { id: true, sessionId: true, cardId: true },
  })
}

async function bumpVersions(tx: Tx, sessionIds: number[]): Promise<void> {
  if (sessionIds.length === 0) return
  await tx.studySession.updateMany({ where: { id: { in: sessionIds } }, data: { version: { increment: 1 } } })
}

/** An edited pair: open questions about the old pair now ask the corrected one, as unanswered. */
export async function swapEntryInSessions(
  tx: Tx,
  lessonId: number,
  oldEntryId: number,
  newEntryId: number,
  global: boolean,
): Promise<void> {
  const [oldCards, newCards] = await Promise.all([
    tx.card.findMany({ where: { entryId: oldEntryId } }),
    tx.card.findMany({ where: { entryId: newEntryId } }),
  ])
  const replacement = new Map(
    oldCards.map((card) => [card.id, newCards.find((c) => c.direction === card.direction)?.id] as const),
  )
  const items = await affectedItems(tx, oldCards.map((c) => c.id), lessonId, global)
  for (const item of items) {
    const cardId = replacement.get(item.cardId)
    if (cardId === undefined) continue
    await tx.sessionItem.update({
      where: { id: item.id },
      data: { cardId, status: 'PENDING', answer: null, checkResult: Prisma.DbNull, checkedAt: null },
    })
  }
  await bumpVersions(tx, [...new Set(items.map((i) => i.sessionId))])
}

/** A removed pair: its open questions disappear from the session without any grade. */
export async function dropEntryFromSessions(
  tx: Tx,
  deps: SessionDeps,
  lessonId: number,
  entryId: number,
  global: boolean,
): Promise<void> {
  const cards = await tx.card.findMany({ where: { entryId }, select: { id: true } })
  const items = await affectedItems(tx, cards.map((c) => c.id), lessonId, global)
  if (items.length === 0) return
  await tx.sessionItem.deleteMany({ where: { id: { in: items.map((i) => i.id) } } })
  const sessionIds = [...new Set(items.map((i) => i.sessionId))]
  await bumpVersions(tx, sessionIds)
  const day = await today(tx, deps.clock)
  for (const sessionId of sessionIds) await advanceIfStageDone(tx, deps, sessionId, day)
}
