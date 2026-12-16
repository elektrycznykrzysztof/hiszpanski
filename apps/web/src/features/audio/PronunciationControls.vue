<script setup lang="ts">
import { watch } from 'vue'
import { usePronunciation } from './usePronunciation'

const props = defineProps<{ entryId: number; text: string; enabled: boolean }>()
const { status, play, repeat, stop } = usePronunciation()

// Switching cards (or locking playback) stops audio and cancels a pending repeat.
watch(
  () => [props.entryId, props.enabled],
  () => stop(),
)
</script>

<template>
  <div class="pronunciation" role="group" aria-label="Wymowa hiszpańska">
    <button type="button" class="btn btn-secondary" :disabled="!enabled" @click="play(entryId, text, 'normal')">
      🔊 Normalnie
    </button>
    <button type="button" class="btn btn-secondary" :disabled="!enabled" @click="play(entryId, text, 'slow')">
      🐢 Wolniej
    </button>
    <button type="button" class="btn btn-secondary" :disabled="!enabled" @click="repeat(entryId, text)">🔁 Powtórz</button>
    <p v-if="!enabled" class="hint">Odsłuch będzie dostępny po sprawdzeniu odpowiedzi.</p>
    <p v-else-if="status?.message" class="hint" role="status">{{ status.message }}</p>
  </div>
</template>
