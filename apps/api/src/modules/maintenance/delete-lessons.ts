import type { DeleteLessonsResult } from '@hiszpanski/shared'
import { inTransaction, type Tx } from '../../platform/db'
import { cancelUnusedJobs } from '../audio/audio-repository'
import type { SessionDeps } from '../sessions/session-flow'
import { dropPausedEntriesFromSessions } from '../sessions/session-sync'
import { lockLearningData } from './data-lock'

async function entryIdsOf(tx: Tx, lessonIds: number[]): Promise<number[]> {
  const links = await tx.lessonEntry.findMany({
    where: { lessonId: { in: lessonIds } },
    distinct: ['entryId'],
    select: { entryId: true },
  })
  return links.map((link) => link.entryId)
}

/**
 * „Usuń zaznaczone lekcje”: removes whole lessons with their learning sessions and the pairs
 * no other lesson contains. Pairs shared with another lesson keep their progress and history;
 * every stored MP3 is kept.
 */
export function deleteLessons(deps: SessionDeps, numbers: number[]): Promise<DeleteLessonsResult> {
  return inTransaction(
    deps.db,
    async (tx) => {
      await lockLearningData(tx)
      const lessons = await tx.lesson.findMany({ where: { number: { in: numbers } }, select: { id: true } })
      const lessonIds = lessons.map((lesson) => lesson.id)
      const entryIds = await entryIdsOf(tx, lessonIds)
      await tx.studySession.deleteMany({ where: { lessonId: { in: lessonIds } } })
      await tx.lesson.deleteMany({ where: { id: { in: lessonIds } } }) // lesson items cascade
      await dropPausedEntriesFromSessions(tx, deps, entryIds)
      const words = await tx.vocabularyEntry.deleteMany({ where: { id: { in: entryIds }, lessons: { none: {} } } })
      await cancelUnusedJobs(tx)
      return { lessons: lessons.length, words: words.count }
    },
    60_000,
  )
}
