import { cleanText, normalizeSpeech } from '../import/text-normalize'
import type { CourseDefinition } from './course-catalog'

export interface CourseItem {
  unit: number
  page: number
  /** Order inside the unit, starting at 1. */
  position: number
  spanish: string
  polish: string
  speechText: string
  needsReview: boolean
}

export interface CourseDataError {
  lineNumber: number
  reason: string
}

/** Grammar notation that must never be read aloud. */
const NOT_SPEAKABLE = /[/()[\]]|\b(?:adj|sust|inf|m\.|f\.|pl\.)\b/u

function parseLine(fields: string[], course: CourseDefinition): Omit<CourseItem, 'position'> | string {
  const [unitText = '', pageText = '', spanishRaw = '', polishRaw = '', speechRaw = '', flag = ''] = fields
  const unit = course.units.find((u) => String(u.unit) === unitText.trim())
  if (!unit) return `nieznany rozdział „${unitText}”`
  const page = Number(pageText)
  if (!Number.isInteger(page) || page < unit.firstPage || page > unit.lastPage) {
    return `strona ${pageText} poza zakresem rozdziału ${unit.unit} (${unit.firstPage}–${unit.lastPage})`
  }
  const spanish = cleanText(spanishRaw)
  const polish = cleanText(polishRaw)
  if (!spanish || !polish) return 'brak tekstu hiszpańskiego lub polskiego'
  const speechText = normalizeSpeech(speechRaw || spanish)
  const needsReview = flag.trim() === 'review'
  if (!needsReview && NOT_SPEAKABLE.test(speechText)) return `tekst do wymowy zawiera zapis gramatyczny: „${speechText}”`
  return { unit: unit.unit, page, spanish, polish, speechText, needsReview }
}

/** Parses `unit|page|spanish|polish[|speech][|review]` lines; `#` starts a comment line. */
export function parseCourseData(text: string, course: CourseDefinition): { items: CourseItem[]; errors: CourseDataError[] } {
  const items: CourseItem[] = []
  const errors: CourseDataError[] = []
  const positions = new Map<number, number>()
  text.split(/\r?\n/u).forEach((line, index) => {
    if (!line.trim() || line.trimStart().startsWith('#')) return
    const parsed = parseLine(line.split('|'), course)
    if (typeof parsed === 'string') {
      errors.push({ lineNumber: index + 1, reason: parsed })
      return
    }
    const position = (positions.get(parsed.unit) ?? 0) + 1
    positions.set(parsed.unit, position)
    items.push({ ...parsed, position })
  })
  return { items, errors }
}

export async function loadCourseItems(course: CourseDefinition): Promise<CourseItem[]> {
  const { items, errors } = parseCourseData(await Bun.file(course.dataFile).text(), course)
  if (errors.length > 0) {
    const first = errors[0] as CourseDataError
    throw new Error(`Course data has ${errors.length} invalid line(s); line ${first.lineNumber}: ${first.reason}`)
  }
  return items
}
