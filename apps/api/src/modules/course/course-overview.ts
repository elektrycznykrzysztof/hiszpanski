import { formatLessonName, type AudioStats, type CourseLessonAudio, type CourseOverview } from '@hiszpanski/shared'
import type { AppContext } from '../../app-context'
import type { Db } from '../../platform/db'
import { emptyStats } from '../audio/audio-stats'
import { RECORDING_FORMAT } from '../audio/recording-spec'
import type { CourseDefinition } from './course-catalog'

export async function courseLessons(db: Db, course: CourseDefinition) {
  return db.lesson.findMany({ where: { sourceId: course.sourceId }, orderBy: [{ sourceUnit: 'asc' }, { sourcePart: 'asc' }] })
}

export async function courseLessonIds(db: Db, course: CourseDefinition): Promise<number[]> {
  return (await courseLessons(db, course)).map((l) => l.id)
}

interface Coverage {
  sourceItems: number
  removedSourceItems: number
  editedItems: number
  manualItems: number
}

function emptyCoverage(): Coverage {
  return { sourceItems: 0, removedSourceItems: 0, editedItems: 0, manualItems: 0 }
}

/** Book material of each lesson versus the user's active word list. */
async function lessonCoverage(db: Db, lessonIds: number[]): Promise<Map<number, Coverage>> {
  const rows = await db.lessonEntry.groupBy({
    by: ['lessonId', 'origin', 'status', 'edited'],
    where: { lessonId: { in: lessonIds } },
    _count: { _all: true },
  })
  const result = new Map<number, Coverage>()
  for (const row of rows) {
    const c = result.get(row.lessonId) ?? emptyCoverage()
    const n = row._count._all
    if (row.origin === 'SOURCE') c.sourceItems += n
    if (row.origin === 'SOURCE' && row.status === 'REMOVED') c.removedSourceItems += n
    if (row.origin === 'MANUAL' && row.status === 'ACTIVE') c.manualItems += n
    if (row.edited && row.status === 'ACTIVE') c.editedItems += n
    result.set(row.lessonId, c)
  }
  return result
}

/** Per-lesson and course-wide summary shown before the user approves any synthesis. */
export async function courseOverview(ctx: AppContext, course: CourseDefinition): Promise<CourseOverview> {
  const lessons = await courseLessons(ctx.db, course)
  const { perLesson, total } = await ctx.audio.stats(lessons.map((l) => l.id))
  const coverage = await lessonCoverage(ctx.db, lessons.map((l) => l.id))
  return {
    sourceId: course.sourceId,
    title: course.title,
    imported: lessons.length > 0,
    units: course.units,
    lessons: course.units.flatMap((unit): CourseLessonAudio[] => {
      const parts = lessons.filter((l) => l.sourceUnit === unit.unit)
      if (parts.length === 0) {
        const displayName = formatLessonName(0, unit.title, { id: course.sourceId, unit: unit.unit, part: null })
        return [{ ...emptyStats(), ...emptyCoverage(), unit: unit.unit, part: 1, parts: 1, title: unit.title, lessonNumber: null, displayName }]
      }
      return parts.map((lesson) => {
        const source = { id: course.sourceId, unit: unit.unit, part: lesson.sourcePart }
        const stats: AudioStats = perLesson.get(lesson.id) ?? emptyStats()
        return {
          ...stats,
          ...(coverage.get(lesson.id) ?? emptyCoverage()),
          unit: unit.unit,
          part: lesson.sourcePart ?? 1,
          parts: parts.length,
          title: lesson.title ?? unit.title,
          lessonNumber: lesson.number,
          displayName: formatLessonName(lesson.number, lesson.title, source),
        }
      })
    }),
    total,
    mode: ctx.config.tts.provider,
    synthesisAvailable: ctx.audio.synthesisEnabled,
    pausedReason: await ctx.audio.pausedReason(),
    voice: ctx.config.tts.voice,
    format: RECORDING_FORMAT,
  }
}
