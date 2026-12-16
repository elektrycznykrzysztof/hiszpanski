<script setup lang="ts">
import type { LessonSummary } from '@hiszpanski/shared'
import { RouterLink } from 'vue-router'
import { plural } from '../../components/format'

defineProps<{ lessons: LessonSummary[] }>()
</script>

<template>
  <section aria-labelledby="lessons-title">
    <h2 id="lessons-title">Lekcje</h2>
    <p v-if="lessons.length === 0" class="empty">Nie masz jeszcze lekcji. Dodaj pierwszą i zaimportuj plik TXT z parami.</p>
    <ul v-else class="lesson-list">
      <li v-for="lesson in lessons" :key="lesson.number">
        <RouterLink :to="`/lessons/${lesson.number}`" class="lesson-link">
          <span class="lesson-name">{{ lesson.displayName }}</span>
          <span class="lesson-meta">
            {{ plural(lesson.pairCount, 'para', 'pary', 'par') }}
            <template v-if="lesson.newCardCount > 0"> · {{ plural(lesson.newCardCount, 'nowa karta', 'nowe karty', 'nowych kart') }}</template>
          </span>
        </RouterLink>
      </li>
    </ul>
  </section>
</template>
