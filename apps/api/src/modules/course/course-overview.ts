import { formatLessonName, type AudioStats, type CourseOverview } from '@hiszpanski/shared'
import type { AppContext } from '../../app-context'
import type { Db } from '../../platform/db'
import { emptyStats } from '../audio/audio-stats'
import { RECORDING_FORMAT } from '../audio/recording-spec'
import type { CourseDefinition } from './course-catalog'

export async function courseLessons(db: Db, course: CourseDefinition) {
  return db.lesson.findMany({ where: { sourceId: course.sourceId }, orderBy: { sourceUnit: 'asc' } })
}

export async function courseLessonIds(db: Db, course: CourseDefinition): Promise<number[]> {
  return (await courseLessons(db, course)).map((l) => l.id)
}

/** Per-lesson and course-wide summary shown before the user approves any synthesis. */
export async function courseOverview(ctx: AppContext, course: CourseDefinition): Promise<CourseOverview> {
  const lessons = await courseLessons(ctx.db, course)
  const { perLesson, total } = await ctx.audio.stats(lessons.map((l) => l.id))
  return {
    sourceId: course.sourceId,
    title: course.title,
    imported: lessons.length > 0,
    units: course.units,
    lessons: course.units.map((unit) => {
      const lesson = lessons.find((l) => l.sourceUnit === unit.unit)
      const stats: AudioStats = (lesson && perLesson.get(lesson.id)) || emptyStats()
      return {
        ...stats,
        unit: unit.unit,
        title: unit.title,
        lessonNumber: lesson?.number ?? null,
        displayName: formatLessonName(lesson?.number ?? 0, unit.title, { id: course.sourceId, unit: unit.unit }),
      }
    }),
    total,
    mode: ctx.config.tts.provider,
    synthesisAvailable: ctx.audio.synthesisEnabled,
    pausedReason: await ctx.audio.pausedReason(),
    voice: ctx.config.tts.voice,
    format: RECORDING_FORMAT,
  }
}
