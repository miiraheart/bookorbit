<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { ArrowDown, ArrowUp, Minus, Sparkles } from '@lucide/vue'
import type { DiscoverMovement } from '@bookorbit/types'
import { DISCOVER_MESSAGE_ROOT } from '../i18n'
import { movementText } from '../lib/discoverLabels'

/** A place's movement against the same ranking one period earlier: up, down, same or new. Nothing without an earlier ranking. */
const props = defineProps<{ movement: DiscoverMovement | null; comparedWith: string | null }>()

const { t } = useI18n()
const ICONS = { up: ArrowUp, down: ArrowDown, same: Minus, new: Sparkles } as const
const TONES = { up: 'text-emerald-600 dark:text-emerald-400', down: 'text-rose-600 dark:text-rose-400', same: 'text-muted-foreground', new: 'text-primary' } as const
const label = computed(() =>
  props.movement ? movementText((key, params) => t(`${DISCOVER_MESSAGE_ROOT}.${key}`, params ?? {}), props.movement, props.comparedWith) : null,
)
</script>

<template>
  <span
    v-if="movement && label"
    class="inline-flex size-5 items-center justify-center rounded-full bg-background/90 shadow-sm"
    :class="TONES[movement]"
    :title="label"
    :aria-label="label"
    role="img"
    :data-testid="`discover-movement-${movement}`"
  >
    <component :is="ICONS[movement]" class="size-3.5" aria-hidden="true" />
  </span>
</template>
