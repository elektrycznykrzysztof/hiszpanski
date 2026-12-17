import { describe, expect, test } from 'bun:test'
import { PronunciationPlayer, REPEAT_PAUSE_MS, type AudioElementLike, type PlaybackStatus, type PlayerDeps, type SpeechLike, type UtteranceLike } from './pronunciation-player'
import type { VoiceLike } from './voice-selection'

class FakeAudio implements AudioElementLike {
  listeners: Record<string, (() => void)[]> = {}
  paused = false
  playbackRate = 1
  preservesPitch = false
  constructor(
    readonly url: string,
    private readonly available: boolean,
  ) {}
  play(): Promise<void> {
    if (!this.available) {
      queueMicrotask(() => this.emit('error'))
      return Promise.reject(new Error('404'))
    }
    return Promise.resolve()
  }
  pause(): void {
    this.paused = true
  }
  addEventListener(type: 'ended' | 'error', listener: () => void): void {
    ;(this.listeners[type] ??= []).push(listener)
  }
  removeAttribute(): void {}
  load(): void {}
  emit(type: string): void {
    for (const l of this.listeners[type] ?? []) l()
  }
}

class FakeSpeech implements SpeechLike {
  spoken: UtteranceLike[] = []
  cancelled = 0
  constructor(private voices: VoiceLike[]) {}
  speak(u: UtteranceLike): void {
    this.spoken.push(u)
  }
  cancel(): void {
    this.cancelled++
  }
  getVoices(): VoiceLike[] {
    return this.voices
  }
  addEventListener(): void {}
  removeEventListener(): void {}
}

function setup(options: { recordings?: boolean; available?: boolean; voices?: VoiceLike[] } = {}) {
  const audios: FakeAudio[] = []
  const timers: { callback: () => void; ms: number; cleared: boolean }[] = []
  const statuses: PlaybackStatus[] = []
  const speech = new FakeSpeech(options.voices ?? [{ lang: 'es-ES', name: 'Monica' }])
  const deps: PlayerDeps = {
    createAudio: (url) => {
      const audio = new FakeAudio(url, options.available ?? true)
      audios.push(audio)
      return audio
    },
    createUtterance: (text) => ({ text, lang: '', rate: 1, voice: null, onend: null, onerror: null }) as UtteranceLike,
    speech,
    audioUrl: (id) => `/api/audio/entries/${id}`,
    setTimer: (callback, ms) => {
      const timer = { callback, ms, cleared: false }
      timers.push(timer)
      return timer
    },
    clearTimer: (handle) => {
      ;(handle as { cleared: boolean }).cleared = true
    },
  }
  const player = new PronunciationPlayer(
    deps,
    { recordingsEnabled: options.recordings ?? true, browserFallback: true, slowRate: 0.85 },
    (s) => statuses.push(s),
  )
  return { player, audios, timers, statuses, speech }
}

const tick = () => new Promise((r) => setTimeout(r, 0))
const phrase = { entryId: 7, text: '¿Cómo te llamas?' }

describe('pronunciation player', () => {
  test('"Odtwórz" and "Wolniej" play the same stored MP3; slow is 0.85 with pitch preserved', async () => {
    const { player, audios } = setup()
    void player.play(phrase, 'normal')
    void player.play(phrase, 'slow')
    expect(audios.map((a) => a.url)).toEqual(['/api/audio/entries/7', '/api/audio/entries/7'])
    expect(audios.map((a) => a.playbackRate)).toEqual([1, 0.85])
    expect(audios.every((a) => a.preservesPitch)).toBe(true)
    expect(audios[0]?.paused).toBe(true) // a new click stops the previous playback
  })

  test('"Powtórz" plays the last variant twice with a 1.5 s pause using the same file', async () => {
    const { player, audios, timers } = setup()
    const first = player.play(phrase, 'slow')
    await tick()
    audios[0]?.emit('ended')
    await first
    const repeat = player.repeat(phrase)
    await tick()
    audios[1]?.emit('ended')
    await tick()
    expect(timers.at(-1)?.ms).toBe(REPEAT_PAUSE_MS)
    timers.at(-1)?.callback()
    await tick()
    audios[2]?.emit('ended')
    await repeat
    expect(audios.slice(1).map((a) => [a.url, a.playbackRate])).toEqual([
      ['/api/audio/entries/7', 0.85],
      ['/api/audio/entries/7', 0.85],
    ])
  })

  test('changing the card cancels a pending repeat', async () => {
    const { player, audios, timers } = setup()
    const repeat = player.repeat(phrase)
    await tick()
    audios[0]?.emit('ended')
    await tick()
    player.stop()
    await repeat
    expect(timers.at(-1)?.cleared).toBe(true)
    timers.at(-1)?.callback()
    await tick()
    expect(audios).toHaveLength(1)
  })

  test('missing recording falls back to the browser es-ES voice and says so', async () => {
    const { player, speech, statuses } = setup({ available: false, voices: [{ lang: 'en-US', name: 'Sam' }, { lang: 'es-MX', name: 'Paulina' }, { lang: 'es-ES', name: 'Jorge' }] })
    void player.play(phrase, 'slow')
    await tick()
    await tick()
    expect(speech.spoken).toHaveLength(1)
    expect(speech.spoken[0]?.voice?.name).toBe('Jorge')
    expect(speech.spoken[0]?.rate).toBe(0.85)
    expect(statuses.at(-1)?.source).toBe('browser')
    expect(statuses.at(-1)?.message).toContain('Brak nagrania')
  })

  test('browser without a Spanish voice shows "Brak dostępnej wymowy" and does not throw', async () => {
    const { player, statuses, speech } = setup({ recordings: false, voices: [{ lang: 'en-GB', name: 'Daniel' }] })
    await player.play(phrase, 'normal')
    expect(speech.spoken).toHaveLength(0)
    expect(statuses.at(-1)).toEqual({ source: 'none', message: 'Brak dostępnej wymowy' })
  })

  test('without recordings the request is skipped entirely', async () => {
    const { player, audios, speech } = setup({ recordings: false })
    void player.play(phrase, 'normal')
    await tick()
    expect(audios).toHaveLength(0)
    expect(speech.spoken).toHaveLength(1)
  })
})
