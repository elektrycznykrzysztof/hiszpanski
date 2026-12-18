<script setup lang="ts">
import type { LessonDetail, LessonPair } from '@hiszpanski/shared'
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { api } from '../../api/endpoints'
import ErrorMessage from '../../components/ErrorMessage.vue'
import WordForm, { type SaveWord } from './WordForm.vue'
import WordRow from './WordRow.vue'

const props = defineProps<{ lesson: LessonDetail }>()
const emit = defineEmits<{ changed: [] }>()

const adding = ref(false)
const editingId = ref<number | null>(null)
const confirming = ref<LessonPair | null>(null)
const removed = ref<LessonPair | null>(null)
const highlighted = ref<number | null>(null)
const busy = ref(false)
const error = ref<string | null>(null)
const status = ref<string | null>(null)
let statusTimer: ReturnType<typeof setTimeout> | undefined

watch(status, (text) => {
  clearTimeout(statusTimer)
  if (text) statusTimer = setTimeout(() => (status.value = null), 5000)
})
onBeforeUnmount(() => clearTimeout(statusTimer))

function reset(): void {
  error.value = null
  status.value = null
  highlighted.value = null
}

function openAdd(): void {
  reset()
  editingId.value = null
  confirming.value = null
  adding.value = true
}

function openEdit(pair: LessonPair): void {
  reset()
  adding.value = false
  confirming.value = null
  editingId.value = pair.itemId
}

async function highlight(itemId: number): Promise<void> {
  highlighted.value = itemId
  await nextTick()
  document.getElementById(`word-${itemId}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
}

const addWord: SaveWord = async (draft, requestId) => {
  const result = await api.addItem(props.lesson.number, { ...draft, requestId })
  status.value = result.restored
    ? `Przywrócono „${result.item.spanish} – ${result.item.polish}” razem z postępami.`
    : `Dodano „${result.item.spanish} – ${result.item.polish}”.`
  removed.value = null
  emit('changed')
}

function editWord(itemId: number): SaveWord {
  return async (draft, requestId, expectedVersion) => {
    const result = await api.updateItem(props.lesson.number, itemId, { ...draft, requestId, expectedVersion })
    status.value = `Zapisano zmiany: „${result.item.spanish} – ${result.item.polish}”.`
    emit('changed')
  }
}

function askRemove(pair: LessonPair): void {
  reset()
  adding.value = false
  editingId.value = null
  confirming.value = pair
}

async function remove(): Promise<void> {
  const pair = confirming.value
  if (!pair || busy.value) return
  busy.value = true
  error.value = null
  try {
    await api.removeItem(props.lesson.number, pair.itemId)
    confirming.value = null
    removed.value = pair
    emit('changed')
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}

async function undo(): Promise<void> {
  const pair = removed.value
  if (!pair || busy.value) return
  busy.value = true
  error.value = null
  try {
    await api.restoreItem(props.lesson.number, pair.itemId)
    removed.value = null
    status.value = `Przywrócono „${pair.spanish} – ${pair.polish}”.`
    emit('changed')
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <section class="card words" aria-labelledby="words-title">
    <div class="words-head">
      <h2 id="words-title">Słówka</h2>
      <p class="hint">
        {{ lesson.displayName }} · <strong>{{ lesson.pairCount }}</strong>
        {{ lesson.pairCount === 1 ? 'para' : 'par' }} do nauki
      </p>
    </div>

    <div v-if="removed" class="alert alert-ok toast" role="status">
      <span>Usunięto z lekcji „{{ removed.spanish }} – {{ removed.polish }}”. Postępy i nagranie zostają zachowane.</span>
      <span class="actions">
        <button type="button" class="btn btn-primary" :disabled="busy" @click="undo">Cofnij</button>
        <button type="button" class="btn btn-secondary" @click="removed = null">Zamknij</button>
      </span>
    </div>
    <p v-else-if="status" class="alert alert-ok toast" role="status">{{ status }}</p>
    <ErrorMessage :message="error" />

    <WordForm
      v-if="adding"
      heading="Nowe słówko"
      :lesson-name="lesson.displayName"
      submit-label="Zapisz"
      :initial="{ spanish: '', polish: '' }"
      :save="addWord"
      @saved="adding = false"
      @cancel="adding = false"
      @duplicate="highlight"
      @stale="emit('changed')"
    />
    <button v-else type="button" class="btn btn-primary" @click="openAdd">＋ Dodaj słówko</button>

    <p v-if="lesson.pairs.length === 0" class="hint">
      Ta lekcja nie ma jeszcze słówek. Dodaj je powyżej albo
      <RouterLink :to="`/lessons/${lesson.number}/import`">zaimportuj plik TXT</RouterLink>.
    </p>
    <ol v-else class="pair-list words-list">
      <li v-for="pair in lesson.pairs" :id="`word-${pair.itemId}`" :key="pair.itemId">
        <WordForm
          v-if="editingId === pair.itemId"
          heading="Edytuj słówko"
          :lesson-name="lesson.displayName"
          submit-label="Zapisz zmiany"
          :initial="{ spanish: pair.spanish, polish: pair.polish }"
          :version="pair.version"
          :save="editWord(pair.itemId)"
          @saved="editingId = null"
          @cancel="editingId = null"
          @duplicate="highlight"
          @stale="emit('changed')"
        />
        <div v-else-if="confirming?.itemId === pair.itemId" class="alert alert-warning" role="alertdialog" aria-modal="false">
          <span>
            Usunąć z lekcji {{ lesson.displayName }} parę «<span lang="es">{{ pair.spanish }}</span> –
            <span lang="pl">{{ pair.polish }}</span>»?
          </span>
          <div class="actions">
            <button type="button" class="btn btn-primary" :disabled="busy" @click="remove">Usuń z lekcji</button>
            <button type="button" class="btn btn-secondary" @click="confirming = null">Anuluj</button>
          </div>
        </div>
        <WordRow
          v-else
          :pair="pair"
          :highlighted="highlighted === pair.itemId"
          @edit="openEdit(pair)"
          @remove="askRemove(pair)"
        />
      </li>
    </ol>
  </section>
</template>
