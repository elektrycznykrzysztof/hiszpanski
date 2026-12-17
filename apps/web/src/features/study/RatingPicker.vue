<script setup lang="ts">
import { QUALITIES, QUALITY_LABELS, type Quality } from '@hiszpanski/shared'

defineProps<{ suggested: Quality }>()
const model = defineModel<Quality>({ required: true })
</script>

<template>
  <fieldset class="rating">
    <legend>Ocena (proponowana: {{ QUALITY_LABELS[suggested] }})</legend>
    <label v-for="q in QUALITIES" :key="q" class="rating-option" :class="{ selected: model === q }">
      <input v-model="model" type="radio" name="quality" :value="q" />
      <span>{{ QUALITY_LABELS[q] }}</span>
    </label>
    <p v-if="model < 3" class="hint">Ocena poniżej „Trudne” oznacza, że karta wróci do poprawki w tej sesji.</p>
  </fieldset>
</template>
