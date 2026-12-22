<script setup lang="ts">
import type { LessonSummary } from '@hiszpanski/shared'
import { computed } from 'vue'
import { plural } from '../../components/format'

const props = defineProps<{ lessons: LessonSummary[]; disabled: boolean }>()
const selected = defineModel<number[]>({ required: true })
const all = computed(() => selected.value.length === props.lessons.length)

function toggleAll(): void {
  selected.value = all.value ? [] : props.lessons.map((lesson) => lesson.number)
}
</script>

<template>
  <label class="checkbox">
    <input type="checkbox" :checked="all" :disabled="disabled" @change="toggleAll" /> <strong>Zaznacz wszystkie</strong>
  </label>
  <ul class="lesson-picker" aria-label="Lekcje do usunięcia">
    <li v-for="lesson in lessons" :key="lesson.number">
      <label class="checkbox">
        <input v-model="selected" type="checkbox" :value="lesson.number" :disabled="disabled" />
        <span>{{ lesson.displayName }}</span>
        <span class="lesson-meta">{{ plural(lesson.pairCount, 'para', 'pary', 'par') }}</span>
      </label>
    </li>
  </ul>
</template>
