<script setup lang="ts">
import { LESSON_ITEM_MAX_LENGTH, type LessonPair } from '@hiszpanski/shared'
import { onMounted, ref, useId } from 'vue'
import { ApiError } from '../../api/client'
import ErrorMessage from '../../components/ErrorMessage.vue'
import { newRequestId } from './request-id'
import { draftError, sameDraft, type WordDraft } from './word-form'

export type SaveWord = (draft: WordDraft, requestId: string, expectedVersion: number) => Promise<void>

const props = defineProps<{
  heading: string
  lessonName: string
  submitLabel: string
  initial: WordDraft
  /** Version of the edited item; absent when adding. */
  version?: number
  save: SaveWord
}>()
const emit = defineEmits<{ cancel: []; saved: []; duplicate: [itemId: number]; stale: [] }>()

const id = useId()
const spanish = ref(props.initial.spanish)
const polish = ref(props.initial.polish)
const busy = ref(false)
const error = ref<string | null>(null)
const conflict = ref<LessonPair | null>(null)
const spanishInput = ref<HTMLInputElement | null>(null)
let expectedVersion = props.version ?? 0
let requestId = newRequestId()

onMounted(() => spanishInput.value?.focus())

function handleError(e: unknown): void {
  if (!(e instanceof ApiError)) {
    error.value = (e as Error).message
    return
  }
  const details = e.details as { itemId?: number; current?: LessonPair } | undefined
  if (e.code === 'duplicate' && details?.itemId) {
    error.value = 'Ta para już jest w tej lekcji (zaznaczona na liście). Popraw tekst albo anuluj.'
    emit('duplicate', details.itemId)
  } else if (e.code === 'conflict' && details?.current) {
    conflict.value = details.current
  } else {
    error.value = e.isNetwork ? `${e.message} Twój tekst został w formularzu.` : e.message
    if (e.status === 404) emit('stale')
  }
}

async function submit(): Promise<void> {
  if (busy.value) return
  const draft = { spanish: spanish.value, polish: polish.value }
  error.value = draftError(draft)
  if (error.value) return
  if (props.version !== undefined && !conflict.value && sameDraft(draft, props.initial)) {
    emit('cancel') // nothing changed: nothing to save
    return
  }
  busy.value = true
  conflict.value = null
  try {
    await props.save(draft, requestId, expectedVersion)
    emit('saved')
  } catch (e) {
    handleError(e)
  } finally {
    busy.value = false
  }
}

function keepMine(): void {
  if (!conflict.value) return
  expectedVersion = conflict.value.version
  requestId = newRequestId()
  void submit()
}

function takeTheirs(): void {
  if (!conflict.value) return
  spanish.value = conflict.value.spanish
  polish.value = conflict.value.polish
  expectedVersion = conflict.value.version
  requestId = newRequestId()
  conflict.value = null
  emit('stale')
}
</script>

<template>
  <form class="word-form" :aria-labelledby="`${id}-title`" novalidate @submit.prevent="submit">
    <h3 :id="`${id}-title`">{{ heading }}</h3>
    <p class="hint">Lekcja: <strong>{{ lessonName }}</strong></p>
    <label class="field">
      <span>Słowo lub zwrot po hiszpańsku</span>
      <input
        ref="spanishInput"
        v-model="spanish"
        type="text"
        lang="es"
        required
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        :maxlength="LESSON_ITEM_MAX_LENGTH"
      />
    </label>
    <label class="field">
      <span>Tłumaczenie po polsku</span>
      <input v-model="polish" type="text" lang="pl" required autocomplete="off" :maxlength="LESSON_ITEM_MAX_LENGTH" />
    </label>
    <div v-if="conflict" class="alert alert-warning" role="alert">
      <p>
        To słówko zmieniono w międzyczasie, np. na innym urządzeniu. Teraz zapisane jest:
        <strong><span lang="es">{{ conflict.spanish }}</span> – <span lang="pl">{{ conflict.polish }}</span></strong>.
        Twój tekst został w formularzu.
      </p>
      <div class="actions">
        <button type="button" class="btn btn-primary" :disabled="busy" @click="keepMine">Zapisz moją wersję</button>
        <button type="button" class="btn btn-secondary" @click="takeTheirs">Użyj zapisanej wersji</button>
      </div>
    </div>
    <ErrorMessage :message="error" />
    <div v-if="!conflict" class="actions">
      <button type="submit" class="btn btn-primary" :disabled="busy">{{ busy ? 'Zapisywanie…' : submitLabel }}</button>
      <button type="button" class="btn btn-secondary" @click="emit('cancel')">Anuluj</button>
    </div>
    <div v-else class="actions">
      <button type="button" class="btn btn-secondary" @click="emit('cancel')">Anuluj</button>
    </div>
  </form>
</template>
