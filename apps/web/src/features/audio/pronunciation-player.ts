import { REPEAT_PAUSE_MS } from '@hiszpanski/shared'
import { pickSpanishVoice, type VoiceLike } from './voice-selection'

export interface AudioElementLike {
  playbackRate: number
  preservesPitch: boolean
  play(): Promise<void>
  pause(): void
  addEventListener(type: 'ended' | 'error', listener: () => void): void
  removeAttribute(name: 'src'): void
  load(): void
}

export interface UtteranceLike {
  lang: string
  rate: number
  voice: VoiceLike | null
  onend: (() => void) | null
  onerror: (() => void) | null
}

export interface SpeechLike {
  speak(utterance: UtteranceLike): void
  cancel(): void
  getVoices(): VoiceLike[]
  addEventListener(type: 'voiceschanged', listener: () => void): void
  removeEventListener(type: 'voiceschanged', listener: () => void): void
}

export interface PlayerDeps {
  createAudio(url: string): AudioElementLike
  createUtterance(text: string): UtteranceLike
  speech: SpeechLike | null
  audioUrl(entryId: number): string
  setTimer(callback: () => void, ms: number): unknown
  clearTimer(handle: unknown): void
}

export interface PlayerOptions {
  /** Stored MP3s are tried first; false only in tests or when the API is unreachable. */
  recordingsEnabled: boolean
  browserFallback: boolean
  /** "Wolniej" plays the same MP3 at this rate with pitch preserved (no second recording). */
  slowRate: number
}

export type PlaybackSource = 'recording' | 'browser' | 'none'

export interface PlaybackStatus {
  source: PlaybackSource
  message: string | null
}

export interface Phrase {
  entryId: number
  text: string
}

/** "Odtwórz" = normal, "Wolniej" = slow. Both use the same recording. */
export type PlaybackSpeed = 'normal' | 'slow'

export { REPEAT_PAUSE_MS }
const VOICES_WAIT_MS = 1000

type Outcome = 'ended' | 'failed' | 'cancelled'

/**
 * Plays server MP3 recordings and falls back to the browser voice. Every new request
 * (or stop) increments a generation counter so pending callbacks of older requests are ignored.
 */
export class PronunciationPlayer {
  private generation = 0
  private audio: AudioElementLike | null = null
  private timer: unknown = null
  private pendingResolve: (() => void) | null = null
  private lastVariant: PlaybackSpeed = 'normal'

  constructor(
    private readonly deps: PlayerDeps,
    private readonly options: PlayerOptions,
    private readonly onStatus: (status: PlaybackStatus) => void = () => {},
  ) {}

  get variant(): PlaybackSpeed {
    return this.lastVariant
  }

  async play(phrase: Phrase, variant: PlaybackSpeed): Promise<void> {
    const generation = this.restart()
    this.lastVariant = variant
    await this.playOnce(phrase, variant, generation)
  }

  /** Plays the last chosen speed twice with a 1.5 s pause, reusing the same recording. */
  async repeat(phrase: Phrase): Promise<void> {
    const generation = this.restart()
    const variant = this.lastVariant
    if ((await this.playOnce(phrase, variant, generation)) !== 'ended') return
    if (!(await this.wait(REPEAT_PAUSE_MS, generation))) return
    await this.playOnce(phrase, variant, generation)
  }

  stop(): void {
    this.restart()
  }

  private restart(): number {
    this.generation++
    if (this.timer !== null) this.deps.clearTimer(this.timer)
    this.timer = null
    this.pendingResolve?.()
    this.pendingResolve = null
    this.stopAudio()
    this.deps.speech?.cancel()
    return this.generation
  }

  private stopAudio(): void {
    if (!this.audio) return
    this.audio.pause()
    this.audio.removeAttribute('src')
    this.audio.load()
    this.audio = null
  }

  private isCurrent(generation: number): boolean {
    return generation === this.generation
  }

  private async playOnce(phrase: Phrase, variant: PlaybackSpeed, generation: number): Promise<Outcome> {
    if (this.options.recordingsEnabled) {
      const outcome = await this.playRecording(phrase, variant, generation)
      if (outcome !== 'failed') return outcome
    }
    if (!this.isCurrent(generation)) return 'cancelled'
    return this.speak(phrase.text, variant, generation)
  }

  private playRecording(phrase: Phrase, variant: PlaybackSpeed, generation: number): Promise<Outcome> {
    return new Promise((resolve) => {
      const audio = this.deps.createAudio(this.deps.audioUrl(phrase.entryId))
      audio.preservesPitch = true
      audio.playbackRate = variant === 'slow' ? this.options.slowRate : 1
      this.audio = audio
      let settled = false
      const finish = (outcome: Outcome) => {
        if (settled) return
        settled = true
        resolve(this.isCurrent(generation) ? outcome : 'cancelled')
      }
      this.pendingResolve = () => finish('cancelled')
      audio.addEventListener('ended', () => finish('ended'))
      audio.addEventListener('error', () => finish('failed'))
      audio.play().then(
        () => this.isCurrent(generation) && this.onStatus({ source: 'recording', message: null }),
        () => finish('failed'),
      )
    })
  }

  private async speak(text: string, variant: PlaybackSpeed, generation: number): Promise<Outcome> {
    const speech = this.options.browserFallback ? this.deps.speech : null
    const voice = speech ? await this.findVoice(speech) : null
    if (!this.isCurrent(generation)) return 'cancelled'
    if (!speech || !voice) {
      this.onStatus({ source: 'none', message: 'Brak dostępnej wymowy' })
      return 'failed'
    }
    const reason = this.options.recordingsEnabled ? 'Brak nagrania — ' : ''
    this.onStatus({ source: 'browser', message: `${reason}głos zastępczy przeglądarki (${voice.name})` })
    return new Promise((resolve) => {
      const utterance = this.deps.createUtterance(text)
      utterance.lang = voice.lang
      utterance.voice = voice
      utterance.rate = variant === 'slow' ? this.options.slowRate : 1
      utterance.onend = () => resolve(this.isCurrent(generation) ? 'ended' : 'cancelled')
      utterance.onerror = () => resolve('failed')
      this.pendingResolve = () => resolve('cancelled')
      speech.speak(utterance)
    })
  }

  /** getVoices() is often empty until the voiceschanged event fires. */
  private findVoice(speech: SpeechLike): Promise<VoiceLike | null> {
    const immediate = pickSpanishVoice(speech.getVoices())
    if (immediate || speech.getVoices().length > 0) return Promise.resolve(immediate)
    return new Promise((resolve) => {
      const done = () => {
        speech.removeEventListener('voiceschanged', done)
        resolve(pickSpanishVoice(speech.getVoices()))
      }
      speech.addEventListener('voiceschanged', done)
      this.deps.setTimer(done, VOICES_WAIT_MS)
    })
  }

  private wait(ms: number, generation: number): Promise<boolean> {
    return new Promise((resolve) => {
      this.pendingResolve = () => resolve(false)
      this.timer = this.deps.setTimer(() => {
        this.timer = null
        this.pendingResolve = null
        resolve(this.isCurrent(generation))
      }, ms)
    })
  }
}
