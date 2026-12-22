import type { DataSummary } from '@hiszpanski/shared'
import { inTransaction, type Db, type Tx } from '../../platform/db'
import { cancelUnusedJobs } from '../audio/audio-repository'
import { lockLearningData } from './data-lock'

const BULK_TIMEOUT_MS = 60_000

const STARTED = { OR: [{ introducedAt: { not: null } }, { attemptCount: { gt: 0 } }] }

export async function dataSummary(db: Db | Tx): Promise<DataSummary> {
  const [lessons, words, startedCards, answers] = await Promise.all([
    db.lesson.count(),
    db.vocabularyEntry.count(),
    db.reviewState.count({ where: STARTED }),
    db.reviewEvent.count(),
  ])
  return { lessons, words, startedCards, answers }
}

/** Removes all sessions and answers and puts every card back to "new". */
export async function resetProgress(tx: Tx): Promise<void> {
  await tx.reviewEvent.deleteMany({})
  await tx.studySession.deleteMany({}) // session items cascade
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
}

/** „Wyczyść postępy nauki”: lessons, words and recordings stay. Returns the state afterwards. */
export function clearProgress(db: Db): Promise<DataSummary> {
  return inTransaction(
    db,
    async (tx) => {
      await lockLearningData(tx)
      await resetProgress(tx)
      return dataSummary(tx)
    },
    BULK_TIMEOUT_MS,
  )
}

/**
 * „Wyczyść bazę słówek”: removes every pair, and with it all progress, which cannot exist
 * without the pairs. Lessons stay (empty) and stored MP3s stay, so words that are imported
 * again get their recordings back at no cost.
 */
export function clearWords(db: Db): Promise<DataSummary> {
  return inTransaction(
    db,
    async (tx) => {
      await lockLearningData(tx)
      await tx.reviewEvent.deleteMany({})
      await tx.studySession.deleteMany({})
      await tx.lessonEntry.deleteMany({})
      await tx.vocabularyEntry.deleteMany({}) // cards and review states cascade
      await cancelUnusedJobs(tx)
      return dataSummary(tx)
    },
    BULK_TIMEOUT_MS,
  )
}
