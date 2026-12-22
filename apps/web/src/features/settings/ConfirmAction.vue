<script setup lang="ts">
import { nextTick, ref, useId } from 'vue'

/** Button for an irreversible action: the first click only shows what will be lost. */
const props = defineProps<{ label: string; question: string; confirmLabel: string; disabled?: boolean; run: () => Promise<void> }>()
const confirming = ref(false)
const busy = ref(false)
const cancelButton = ref<HTMLButtonElement | null>(null)
const titleId = useId()

async function ask(): Promise<void> {
  confirming.value = true
  await nextTick()
  cancelButton.value?.focus()
}

async function confirm(): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    await props.run()
  } finally {
    busy.value = false
    confirming.value = false
  }
}
</script>

<template>
  <div class="confirm-action">
    <button v-if="!confirming" type="button" class="btn btn-secondary" :disabled="disabled" @click="ask">{{ label }}</button>
    <div v-else class="alert alert-error" role="alertdialog" :aria-labelledby="titleId" @keydown.esc="confirming = busy">
      <p :id="titleId"><strong>{{ question }}</strong></p>
      <slot />
      <p>Tej operacji nie można cofnąć.</p>
      <div class="actions">
        <button type="button" class="btn btn-danger" :disabled="busy || disabled" @click="confirm">{{ confirmLabel }}</button>
        <button ref="cancelButton" type="button" class="btn btn-secondary" :disabled="busy" @click="confirming = false">Anuluj</button>
      </div>
    </div>
  </div>
</template>
