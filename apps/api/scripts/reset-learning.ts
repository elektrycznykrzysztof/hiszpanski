/**
 * Deletes the user's own lessons and all learning progress, keeping the Aula course lessons,
 * their vocabulary and all MP3 recordings. Without --yes it only prints what would be removed.
 *   bun run --cwd apps/api learning:reset          # preview
 *   bun run --cwd apps/api learning:reset --yes    # do it
 */
import { previewResetLearning, resetLearning } from '../src/modules/maintenance/reset-learning'
import { createDb } from '../src/platform/db'

const url = process.env.DATABASE_URL
if (!url) throw new Error('DATABASE_URL is required')
const db = createDb(url)
try {
  const confirmed = process.argv.includes('--yes')
  const summary = confirmed ? await resetLearning(db) : await previewResetLearning(db)
  console.info(confirmed ? 'Usunięto:' : 'Podgląd (nic nie zmieniono, dodaj --yes aby wykonać):')
  console.info(`  własne lekcje: ${summary.ownLessons}`)
  console.info(`  pary tylko z własnych lekcji: ${summary.orphanEntries}`)
  console.info(`  sesje nauki: ${summary.sessions}`)
  console.info(`  zapisane odpowiedzi: ${summary.reviewEvents}`)
  console.info(`  karty z postępem (wracają do „nowych”): ${summary.startedCards}`)
  console.info('Zachowane: lekcje kursu Aula, ich słownictwo i wszystkie nagrania MP3.')
} finally {
  await db.$disconnect()
}
