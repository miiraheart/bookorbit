<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { DiscoverSourceFill } from '@bookorbit/types'
import { Badge } from '@/components/ui/badge'
import { DISCOVER_MESSAGE_ROOT } from '../i18n'

/** Where the newest Discover pass stands with one source, for its row in Settings. Nothing when that pass does not read it. */
const props = defineProps<{ fill: DiscoverSourceFill | null }>()

const { t } = useI18n()
const dt = (key: string, params: Record<string, unknown> = {}) => t(`${DISCOVER_MESSAGE_ROOT}.fill.states.${key}`, params)

const VARIANTS = { reading: 'default', done: 'secondary', failed: 'destructive', waiting: 'outline', 'not-reached': 'outline' } as const

const label = computed(() => {
  const fill = props.fill
  if (!fill) return null
  if (fill.state === 'failed') return fill.error ? dt('failed', { error: fill.error }) : dt('failedNoReason')
  return dt(fill.state)
})
</script>

<template>
  <Badge v-if="fill && label" :variant="VARIANTS[fill.state]" class="mt-1 max-w-full whitespace-normal" :data-testid="`discover-source-fill-${fill.state}`">{{
    label
  }}</Badge>
</template>
