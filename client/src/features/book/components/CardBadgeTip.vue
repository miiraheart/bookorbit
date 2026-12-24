<script setup lang="ts">
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useLongPressTip } from '../composables/useLongPressTip'

const props = defineProps<{ label: string }>()

const { open, press, release } = useLongPressTip()
</script>

<template>
  <Tooltip v-model:open="open">
    <TooltipTrigger as-child>
      <span
        class="pointer-events-auto"
        role="img"
        :aria-label="props.label"
        data-long-press-tip
        data-testid="card-badge"
        @pointerdown="press"
        @pointerup="release"
        @pointercancel="release"
        @pointerleave="release"
      >
        <slot />
      </span>
    </TooltipTrigger>
    <TooltipContent>{{ props.label }}</TooltipContent>
  </Tooltip>
</template>
