/** Calendar day in ISO format (YYYY-MM-DD), interpreted in the user's time zone. */
export type LocalDay = string

const formatters = new Map<string, Intl.DateTimeFormat>()

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
    formatters.set(timeZone, formatter)
  }
  return formatter
}

function parts(instant: Date, timeZone: string): Record<string, string> {
  const result: Record<string, string> = {}
  for (const part of formatterFor(timeZone).formatToParts(instant)) result[part.type] = part.value
  return result
}

export function localDay(instant: Date, timeZone: string): LocalDay {
  const p = parts(instant, timeZone)
  return `${p.year}-${p.month}-${p.day}`
}

/** Local wall-clock time HH:MM. */
export function localTime(instant: Date, timeZone: string): string {
  const p = parts(instant, timeZone)
  return `${p.hour}:${p.minute}`
}

export function addDays(day: LocalDay, days: number): LocalDay {
  const date = dayToDate(day)
  date.setUTCDate(date.getUTCDate() + days)
  return dateToDay(date)
}

/** Whole calendar days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: LocalDay, to: LocalDay): number {
  return Math.round((dayToDate(to).getTime() - dayToDate(from).getTime()) / 86_400_000)
}

/** Maps a calendar day to the UTC-midnight Date used for PostgreSQL DATE columns. */
export function dayToDate(day: LocalDay): Date {
  return new Date(`${day}T00:00:00.000Z`)
}

export function dateToDay(date: Date): LocalDay {
  return date.toISOString().slice(0, 10)
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
    return true
  } catch {
    return false
  }
}
