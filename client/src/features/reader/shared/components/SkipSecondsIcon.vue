<script setup lang="ts">
import { RotateCcw, RotateCw } from '@lucide/vue'

defineProps<{ direction: 'back' | 'forward'; seconds: number }>()
</script>

<template>
  <span class="relative inline-flex items-center justify-center" aria-hidden="true">
    <RotateCcw v-if="direction === 'back'" class="w-full h-full" />
    <RotateCw v-else class="w-full h-full" />
    <span class="absolute text-[8px] font-bold leading-none mt-0.5 tabular-nums">{{ seconds }}</span>
  </span>
</template>
