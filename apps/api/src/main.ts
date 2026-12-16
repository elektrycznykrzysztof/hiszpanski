import { createApp } from './app'
import { loadConfig } from './config'
import { AudioService } from './modules/audio/audio-service'
import { AudioStorage } from './modules/audio/audio-storage'
import { AudioWorker } from './modules/audio/audio-worker'
import { createAzureSynthesizer } from './modules/audio/azure-tts-client'
import { isSynthesisConfigured, RECORDING_FORMAT } from './modules/audio/recording-spec'
import { createWebPushSender } from './modules/reminders/push-sender'
import { startReminderLoop } from './modules/reminders/reminder-scheduler'
import { systemClock } from './platform/clock'
import { createDb } from './platform/db'

const config = loadConfig()
const db = createDb(config.databaseUrl)
const storage = new AudioStorage(config.tts.storagePath)
let worker: AudioWorker | null = null

if (config.tts.provider === 'azure' && config.tts.cacheEnabled) await storage.init()
if (isSynthesisConfigured(config.tts)) {
  const synthesizer = createAzureSynthesizer({
    key: config.tts.azureKey as string,
    region: config.tts.azureRegion as string,
    endpoint: config.tts.azureEndpoint,
    timeoutMs: config.tts.timeoutMs,
    format: RECORDING_FORMAT,
  })
  worker = new AudioWorker({
    db,
    storage,
    synthesizer,
    clock: systemClock,
    concurrency: config.tts.concurrency,
    maxAttempts: config.tts.maxAttempts,
    logger: console,
  })
  worker.start()
}

const audio = new AudioService({ db, tts: config.tts, storage, clock: systemClock, onJobsQueued: () => worker?.resume() })
const stopReminders = config.push ? startReminderLoop(db, systemClock, createWebPushSender(config.push)) : () => {}

const app = createApp({ config, db, clock: systemClock, random: Math.random, audio }).listen({
  hostname: config.host,
  port: config.port,
})

console.info(
  `[api] listening on http://${config.host}:${config.port} | tts=${config.tts.provider}` +
    ` synthesis=${worker ? 'on' : 'off'} push=${config.push ? 'on' : 'off'}`,
)

async function shutdown(): Promise<void> {
  stopReminders()
  await worker?.stop()
  await app.stop()
  await db.$disconnect()
  process.exit(0)
}

process.on('SIGTERM', () => void shutdown())
process.on('SIGINT', () => void shutdown())
