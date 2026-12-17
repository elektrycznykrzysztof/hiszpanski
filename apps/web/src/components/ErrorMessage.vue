<script setup lang="ts">
defineProps<{ message: string | null; retryLabel?: string }>()
defineEmits<{ retry: [] }>()
</script>

<template>
  <div v-if="message" class="alert alert-error" role="alert">
    <span><strong>Błąd:</strong> {{ message }}</span>
    <button v-if="retryLabel" type="button" class="btn btn-secondary" @click="$emit('retry')">{{ retryLabel }}</button>
  </div>
</template>
