const dayFormat = new Intl.DateTimeFormat('pl-PL', { weekday: 'short', day: 'numeric', month: 'long', timeZone: 'UTC' })

/** Formats a YYYY-MM-DD calendar day without shifting it through the local time zone. */
export function formatDay(day: string | null): string {
  if (!day) return '—'
  return dayFormat.format(new Date(`${day}T00:00:00Z`))
}

export function plural(count: number, one: string, few: string, many: string): string {
  if (count === 1) return `${count} ${one}`
  const lastTwo = count % 100
  const last = count % 10
  if (last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14)) return `${count} ${few}`
  return `${count} ${many}`
}
