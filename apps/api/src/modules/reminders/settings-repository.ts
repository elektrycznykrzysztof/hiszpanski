import type { Db, Tx } from '../../platform/db'

export interface UserSettings {
  timeZone: string
  reminderEnabled: boolean
  reminderTime: string
}

export async function loadSettings(db: Db | Tx): Promise<UserSettings> {
  const row = await db.settings.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} })
  return { timeZone: row.timeZone, reminderEnabled: row.reminderEnabled, reminderTime: row.reminderTime }
}

export async function saveSettings(db: Db, settings: UserSettings): Promise<UserSettings> {
  await db.settings.upsert({ where: { id: 1 }, create: { id: 1, ...settings }, update: settings })
  return settings
}
