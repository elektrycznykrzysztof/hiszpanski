import type { AppConfig } from './config'
import type { AudioService } from './modules/audio/audio-service'
import type { Clock } from './platform/clock'
import type { Db } from './platform/db'

/** Dependencies shared by HTTP routes; created once in main.ts (or per test). */
export interface AppContext {
  config: AppConfig
  db: Db
  clock: Clock
  random: () => number
  audio: AudioService
}
