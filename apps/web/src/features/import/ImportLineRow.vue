<script setup lang="ts">
import type { DraftLine } from './import-draft'

const props = defineProps<{ line: DraftLine }>()

function edit(field: 'spanish' | 'polish', event: Event): void {
  props.line[field] = (event.target as HTMLInputElement).value
  props.line.edited = true
}
</script>

<template>
  <li class="import-line" :class="`is-${line.status}`">
    <div class="line-head">
      <span class="line-number">Wiersz {{ line.lineNumber }}</span>
      <span v-if="line.status === 'valid'" class="badge badge-ok">✔ OK</span>
      <span v-else-if="line.status === 'duplicate'" class="badge badge-dup">≡ {{ line.reason }}</span>
      <span v-else class="badge badge-error">✖ {{ line.reason }}</span>
      <span v-if="line.linkedLessons.length" class="hint">już w lekcji {{ line.linkedLessons.join(', ') }} — zostanie powiązana</span>
    </div>
    <div v-if="line.status !== 'error'" class="pair-columns">
      <span lang="es">{{ line.spanish }}</span>
      <span lang="pl">{{ line.polish }}</span>
    </div>
    <div v-else class="stack">
      <code class="raw">{{ line.raw }}</code>
      <div class="pair-columns">
        <label class="field">
          <span>Hiszpański</span>
          <input type="text" lang="es" :value="line.spanish" :disabled="line.skip" @input="edit('spanish', $event)" />
        </label>
        <label class="field">
          <span>Polski</span>
          <input type="text" lang="pl" :value="line.polish" :disabled="line.skip" @input="edit('polish', $event)" />
        </label>
      </div>
      <label class="checkbox"><input v-model="line.skip" type="checkbox" /> Pomiń ten wiersz</label>
    </div>
  </li>
</template>
