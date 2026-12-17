import type { Db, Tx } from '../../platform/db'

export interface ResetLearningSummary {
  ownLessons: number
  orphanEntries: number
  sessions: number
  reviewEvents: number
  startedCards: number
}

async function summarize(db: Db | Tx): Promise<ResetLearningSummary> {
  const [ownLessons, orphanEntries, sessions, reviewEvents, startedCards] = await Promise.all([
    db.lesson.count({ where: { sourceId: null } }),
    db.vocabularyEntry.count({ where: { lessons: { none: { lesson: { sourceId: { not: null } } } } } }),
    db.studySession.count(),
    db.reviewEvent.count(),
    db.reviewState.count({ where: { introducedAt: { not: null } } }),
  ])
  return { ownLessons, orphanEntries, sessions, reviewEvents, startedCards }
}

/** What a reset would remove; changes nothing. */
export function previewResetLearning(db: Db): Promise<ResetLearningSummary> {
  return summarize(db)
}

/**
 * One-time clean start: removes the user's own (manually created) lessons and the pairs used
 * only by them, all sessions and answer history, and puts every card back to "new".
 * Course lessons, their pairs and every stored MP3 recording are kept. One transaction.
 */
export async function resetLearning(db: Db): Promise<ResetLearningSummary> {
  return db.$transaction(
    async (tx) => {
      const summary = await summarize(tx)
      await tx.reviewEvent.deleteMany({})
      await tx.studySession.deleteMany({}) // session items cascade
      await tx.lesson.deleteMany({ where: { sourceId: null } }) // their lesson links cascade
      // Pairs no longer in any lesson (cards and states cascade); recordings stay for reuse.
      await tx.vocabularyEntry.deleteMany({ where: { lessons: { none: {} } } })
      await tx.reviewState.updateMany({
        data: {
          introducedAt: null,
          repetitions: 0,
          intervalDays: 0,
          easeFactor: 2.5,
          dueDay: null,
          lastReviewedAt: null,
          errorCount: 0,
          attemptCount: 0,
        },
      })
      return summary
    },
    { timeout: 60_000 },
  )
}
