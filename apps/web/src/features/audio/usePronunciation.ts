import { SLOW_PLAYBACK_RATE, type AudioConfig } from '@hiszpanski/shared'
import { onBeforeUnmount, ref } from 'vue'
import { api, audioUrl } from '../../api/endpoints'
import { PronunciationPlayer, type PlaybackSpeed, type PlaybackStatus, type PlayerDeps, type SpeechLike, type UtteranceLike } from './pronunciation-player'

let configPromise: Promise<AudioConfig> | null = null

function loadConfig(): Promise<AudioConfig> {
  configPromise ??= api.audioConfig().catch(() => ({
    mode: 'browser' as const,
    synthesisAvailable: false,
    browserFallback: true,
    slowPlaybackRate: SLOW_PLAYBACK_RATE,
  }))
  return configPromise
}

function browserDeps(): PlayerDeps {
  const speech = 'speechSynthesis' in window ? (window.speechSynthesis as unknown as SpeechLike) : null
  return {
    createAudio: (url) => new Audio(url),
    createUtterance: (text) => new SpeechSynthesisUtterance(text) as unknown as UtteranceLike,
    speech,
    audioUrl,
    setTimer: (callback, ms) => window.setTimeout(callback, ms),
    clearTimer: (handle) => window.clearTimeout(handle as number),
  }
}

/** One player per component; it stops when the component unmounts or the card changes. */
export function usePronunciation() {
  const status = ref<PlaybackStatus | null>(null)
  let player: PronunciationPlayer | null = null

  async function ensurePlayer(): Promise<PronunciationPlayer> {
    if (player) return player
    const config = await loadConfig()
    player = new PronunciationPlayer(
      browserDeps(),
      // Stored recordings play in every mode; they never need Azure.
      { recordingsEnabled: true, browserFallback: config.browserFallback, slowRate: config.slowPlaybackRate },
      (next) => (status.value = next),
    )
    return player
  }

  onBeforeUnmount(() => player?.stop())

  return {
    status,
    play: async (entryId: number, text: string, variant: PlaybackSpeed) =>
      (await ensurePlayer()).play({ entryId, text }, variant),
    repeat: async (entryId: number, text: string) => (await ensurePlayer()).repeat({ entryId, text }),
    stop: () => {
      player?.stop()
      status.value = null
    },
  }
}
