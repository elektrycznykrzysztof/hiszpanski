/**
 * Prints the recording report of the Aula course straight from the database: per lesson and
 * for the whole course (shared texts once). Read-only; never contacts Azure.
 *   bun run --cwd apps/api audio:report
 */
import { loadConfig } from '../src/config'
import { AudioService } from '../src/modules/audio/audio-service'
import { AULA_COURSE } from '../src/modules/course/course-catalog'
import { courseOverview } from '../src/modules/course/course-overview'
import { systemClock } from '../src/platform/clock'
import { createDb } from '../src/platform/db'

const config = loadConfig()
const db = createDb(config.databaseUrl)
try {
  const audio = new AudioService({ db, tts: config.tts, clock: systemClock, onJobsQueued: () => {} })
  const overview = await courseOverview({ config, db, clock: systemClock, random: Math.random, audio }, AULA_COURSE)
  const rows = [
    ...overview.lessons.map((l) => ({ lesson: l.displayName, ...l })),
    { lesson: 'RAZEM (wspólne teksty raz)', ...overview.total },
  ].map((r) => ({
    lekcja: r.lesson,
    pary: r.pairs,
    unikalne: r.utterances,
    gotowe: r.ready,
    brakujące: r.missing,
    znaki: r.missingCharacters,
    ponownieUżyte: r.reusedPairs,
    wKolejce: r.pending,
    doSprawdzenia: r.uncertain,
    błędy: r.failed,
    doWeryfikacji: r.needsReview,
  }))
  console.table(rows)
  const stored = await db.pronunciationAsset.aggregate({ where: { status: 'READY', audio: { not: null } }, _count: true, _sum: { byteSize: true } })
  console.info(`MP3 w bazie (status READY z danymi): ${stored._count}, ${stored._sum.byteSize ?? 0} B`)
} finally {
  await db.$disconnect()
}
