<script setup lang="ts">
import { ref, watch } from 'vue'
import { BookOpen } from '@lucide/vue'

/** A cover that falls back to a plain book mark when there is none or it cannot load. */
const props = defineProps<{ src: string | null }>()
const failed = ref(false)
watch(
  () => props.src,
  () => {
    failed.value = false
  },
)
</script>

<template>
  <img v-if="src && !failed" :src="src" alt="" class="size-full object-cover" loading="lazy" @error="failed = true" />
  <span v-else class="flex size-full items-center justify-center text-muted-foreground/60" aria-hidden="true"><BookOpen class="size-4" /></span>
</template>
