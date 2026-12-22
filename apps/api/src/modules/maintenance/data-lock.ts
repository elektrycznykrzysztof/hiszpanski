import type { Tx } from '../../platform/db'
import { AULA_COURSE } from '../course/course-catalog'

/**
 * Makes a bulk removal wait for running writes and blocks new ones until it commits. Uses the
 * same locks as those writes: session start (settings row), course import (advisory lock),
 * word-list changes and TXT import (lesson rows), grading (session rows).
 */
export async function lockLearningData(tx: Tx): Promise<void> {
  await tx.$queryRaw`SELECT id FROM settings WHERE id = 1 FOR UPDATE`
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${AULA_COURSE.sourceId}))`
  await tx.$queryRaw`SELECT id FROM lessons ORDER BY id FOR UPDATE`
  await tx.$queryRaw`SELECT id FROM study_sessions ORDER BY id FOR UPDATE`
}
