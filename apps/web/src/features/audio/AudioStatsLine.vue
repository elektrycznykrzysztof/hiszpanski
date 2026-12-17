<script setup lang="ts">
import type { AudioStats } from '@hiszpanski/shared'

defineProps<{ stats: AudioStats }>()
</script>

<template>
  <p class="audio-stats">
    Gotowe: <strong>{{ stats.ready }}</strong> / {{ stats.utterances }} · Brakujące: <strong>{{ stats.missing }}</strong>
    <template v-if="stats.pending"> · W kolejce: {{ stats.pending }}</template>
    <template v-if="stats.uncertain"> · Do sprawdzenia: {{ stats.uncertain }}</template>
    <template v-if="stats.failed"> · Błędy: {{ stats.failed }}</template>
    <template v-if="stats.needsReview"> · Do weryfikacji: {{ stats.needsReview }}</template>
  </p>
</template>
