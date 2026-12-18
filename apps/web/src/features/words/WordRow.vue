<script setup lang="ts">
import type { LessonPair } from '@hiszpanski/shared'
import { AUDIO_LABELS } from './word-form'

defineProps<{ pair: LessonPair; highlighted: boolean }>()
const emit = defineEmits<{ edit: []; remove: [] }>()
</script>

<template>
  <div class="word-row" :class="{ 'is-highlighted': highlighted }">
    <p class="word-text">
      <span lang="es">{{ pair.spanish }}</span> – <span lang="pl">{{ pair.polish }}</span>
    </p>
    <p class="word-meta">
      <span v-if="pair.origin === 'manual'" class="badge">Dodane ręcznie</span>
      <span v-if="pair.edited" class="badge">Edytowano</span>
      <span v-if="pair.sourcePage !== null" class="hint">s. {{ pair.sourcePage }}</span>
      <span v-if="AUDIO_LABELS[pair.audio]" class="badge badge-dup">{{ AUDIO_LABELS[pair.audio] }}</span>
      <span v-if="pair.needsReview" class="badge badge-dup">do weryfikacji</span>
      <span v-if="pair.sharedWith.length" class="hint">także w lekcji {{ pair.sharedWith.join(', ') }}</span>
    </p>
    <div class="word-actions">
      <button type="button" class="btn btn-secondary btn-small" :aria-label="`Edytuj ${pair.spanish}`" @click="emit('edit')">
        Edytuj
      </button>
      <button
        type="button"
        class="btn btn-secondary btn-small"
        :aria-label="`Usuń z lekcji ${pair.spanish}`"
        @click="emit('remove')"
      >
        Usuń z lekcji
      </button>
    </div>
  </div>
</template>
