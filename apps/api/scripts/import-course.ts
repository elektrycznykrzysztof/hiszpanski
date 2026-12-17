/**
 * Imports (or updates) the Aula Internacional Plus 1 course, units 0–9, from the bundled data
 * file. Safe to run repeatedly; it never contacts Azure.
 *   bun run --cwd apps/api course:import
 */
import { AULA_COURSE } from '../src/modules/course/course-catalog'
import { loadCourseItems } from '../src/modules/course/course-data'
import { importCourse } from '../src/modules/course/course-import'
import { createDb } from '../src/platform/db'

const url = process.env.DATABASE_URL
if (!url) throw new Error('DATABASE_URL is required')
const db = createDb(url)
try {
  const result = await importCourse(db, AULA_COURSE, await loadCourseItems(AULA_COURSE))
  console.info(JSON.stringify(result, null, 2))
} finally {
  await db.$disconnect()
}
