<script setup lang="ts">
import { IMPORT_LIMITS, type ImportCommitResult, type ImportLineError, type ImportPreview } from '@hiszpanski/shared'
import { computed, ref } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { ApiError } from '../../api/client'
import { api } from '../../api/endpoints'
import ErrorMessage from '../../components/ErrorMessage.vue'
import { pairsToSave, toDraft, unresolvedErrors, type DraftLine } from './import-draft'
import ImportLineRow from './ImportLineRow.vue'

const props = defineProps<{ number: number }>()
const router = useRouter()
const preview = ref<ImportPreview | null>(null)
const lines = ref<DraftLine[]>([])
const error = ref<string | null>(null)
const busy = ref(false)
const result = ref<ImportCommitResult | null>(null)
const fileName = ref('')

const pending = computed(() => unresolvedErrors(lines.value))
const toSave = computed(() => pairsToSave(lines.value))

async function choose(event: Event): Promise<void> {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (!file) return
  error.value = null
  preview.value = null
  if (file.size > IMPORT_LIMITS.maxFileBytes) {
    error.value = `Plik jest większy niż ${IMPORT_LIMITS.maxFileBytes / 1024} KB`
    return
  }
  busy.value = true
  fileName.value = file.name
  try {
    preview.value = await api.previewImport(props.number, await file.arrayBuffer())
    lines.value = toDraft(preview.value)
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}

function applyServerErrors(errors: ImportLineError[]): void {
  for (const item of errors) {
    const line = lines.value.find((l) => l.lineNumber === item.lineNumber)
    if (line) Object.assign(line, { status: 'error', reason: item.reason, edited: false })
  }
}

async function save(): Promise<void> {
  if (busy.value || pending.value.length > 0 || toSave.value.length === 0) return
  busy.value = true
  error.value = null
  try {
    result.value = await api.commitImport(props.number, toSave.value)
  } catch (e) {
    error.value = (e as Error).message
    if (e instanceof ApiError && Array.isArray(e.details)) applyServerErrors(e.details as ImportLineError[])
  } finally {
    busy.value = false
  }
}

function cancel(): void {
  void router.push(`/lessons/${props.number}`)
}
</script>

<template>
  <RouterLink :to="`/lessons/${number}`" class="back-link">← Wróć do lekcji</RouterLink>
  <h1>Import TXT — Lekcja {{ number }}</h1>

  <section v-if="result" class="card" role="status">
    <h2>Import zapisany</h2>
    <ul>
      <li>Dodane pary: {{ result.added }}</li>
      <li>Pominięte (już były lub powtórzone): {{ result.skippedDuplicates }}</li>
      <li v-if="result.linkedFromOtherLessons">Powiązane z innymi lekcjami: {{ result.linkedFromOtherLessons }}</li>
      <li v-if="result.audioJobsQueued">Nagrania w kolejce: {{ result.audioJobsQueued }}</li>
    </ul>
    <RouterLink :to="`/lessons/${number}`" class="btn btn-primary">Przejdź do lekcji</RouterLink>
  </section>

  <template v-else>
    <section class="card stack">
      <label class="field">
        <span>Plik TXT (UTF-8, jedna para w wierszu: „hiszpański - polski”, maks. {{ IMPORT_LIMITS.maxFileBytes / 1024 }} KB)</span>
        <input type="file" accept=".txt,text/plain" :disabled="busy" @change="choose" />
      </label>
      <p class="hint">Podgląd nie zapisuje danych. Anulowanie niczego nie zmienia.</p>
    </section>
    <ErrorMessage :message="error" />

    <section v-if="preview" class="card" aria-labelledby="preview-title">
      <h2 id="preview-title">Podgląd: {{ fileName }}</h2>
      <p class="counts" role="status">
        <span class="badge badge-ok">✔ Poprawne: {{ preview.counts.valid }}</span>
        <span class="badge badge-error">✖ Błędne: {{ preview.counts.invalid }}</span>
        <span class="badge badge-dup">≡ Powtórzone: {{ preview.counts.duplicate }}</span>
      </p>
      <p v-if="preview.audio.willSynthesize" class="alert alert-warning">
        Brakujące nagrania wymowy: {{ preview.audio.missingRecordings }}. Po zatwierdzeniu importu hiszpańskie teksty zostaną
        wysłane do Azure Speech, co może generować koszt. Tłumaczenia nie są wysyłane.
      </p>
      <ol class="import-lines">
        <ImportLineRow v-for="line in lines" :key="line.lineNumber" :line="line" />
      </ol>
      <p v-if="pending.length" class="alert alert-warning">
        Popraw lub pomiń błędne wiersze: {{ pending.map((l) => l.lineNumber).join(', ') }}.
      </p>
      <div class="actions sticky-actions">
        <button type="button" class="btn btn-primary" :disabled="busy || pending.length > 0 || toSave.length === 0" @click="save">
          Zatwierdź import ({{ toSave.length }})
        </button>
        <button type="button" class="btn btn-secondary" @click="cancel">Anuluj</button>
      </div>
    </section>
  </template>
</template>
