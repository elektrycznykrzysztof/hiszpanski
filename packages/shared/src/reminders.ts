export interface ReminderSettings {
  enabled: boolean
  /** Local time HH:MM. */
  time: string
  timeZone: string
  pushAvailable: boolean
  vapidPublicKey: string | null
  pushSubscriptions: number
}

export interface UpdateReminderSettings {
  enabled: boolean
  time: string
  timeZone: string
}

export interface PushSubscriptionInput {
  endpoint: string
  keys: { p256dh: string; auth: string }
}

export const DEFAULT_REMINDER_TIME = '19:00'
export const DEFAULT_TIME_ZONE = 'Europe/Warsaw'

export function isValidTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
}
