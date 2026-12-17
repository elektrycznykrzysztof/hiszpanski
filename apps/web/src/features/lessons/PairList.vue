<script setup lang="ts">
import type { LessonPair } from '@hiszpanski/shared'
import { RouterLink } from 'vue-router'

defineProps<{ pairs: LessonPair[]; number: number }>()
</script>

<template>
  <section class="card" aria-labelledby="pairs-title">
    <h2 id="pairs-title">Pary w tej lekcji ({{ pairs.length }})</h2>
    <div v-if="pairs.length === 0" class="empty">
      <p>Ta lekcja jest pusta. Przygotuj plik TXT w UTF-8 z jedną parą w każdym wierszu:</p>
      <pre class="example">Buenos días - Dzień dobry
¿Cómo te llamas? - Jak masz na imię?</pre>
      <p>Następnie wybierz <RouterLink :to="`/lessons/${number}/import`">„Importuj TXT”</RouterLink>.</p>
    </div>
    <ol v-else class="pair-list">
      <li v-for="pair in pairs" :key="pair.entryId">
        <span lang="es">{{ pair.spanish }}</span> - <span lang="pl">{{ pair.polish }}</span>
        <small v-if="pair.sourcePage !== null" class="hint"> · s. {{ pair.sourcePage }}</small>
        <small v-if="pair.needsReview" class="badge badge-dup">do weryfikacji</small>
        <small v-if="pair.sharedWith.length" class="hint">
          (także w lekcji {{ pair.sharedWith.join(', ') }} — wspólna historia nauki)
        </small>
      </li>
    </ol>
  </section>
</template>
