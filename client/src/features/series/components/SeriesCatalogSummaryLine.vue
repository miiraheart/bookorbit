<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { SeriesCatalogSummary } from '@bookorbit/types'

import { formatNumber, formatRelativeTimeFromNow } from '@/i18n/formatters'

/** How much of the series the reader has, and how the list was last checked; or why there is no list. */
const props = defineProps<{ summary: SeriesCatalogSummary | null; failed: boolean; canPick: boolean }>()
const emit = defineEmits<{ retry: [] }>()

const { t } = useI18n()

const counts = computed(() => {
  const summary = props.summary
  if (summary?.state !== 'linked' || summary.total + summary.upcoming === 0) return null
  return [
    t('seriesCatalog.summary.have', { owned: formatNumber(summary.owned), total: formatNumber(summary.total) }),
    ...(['missing', 'toCheck', 'upcoming'] as const)
      .filter((key) => summary[key] > 0)
      .map((key) => t(`seriesCatalog.summary.${key}`, { count: summary[key] })),
  ].join(' ')
})

const state = computed(() => {
  const summary = props.summary
  if (props.failed || !summary) return t('seriesCatalog.summary.failed')
  if (summary.state === 'linked') {
    return summary.checkedAt
      ? t('seriesCatalog.summary.checked', { when: formatRelativeTimeFromNow(summary.checkedAt) })
      : t('seriesCatalog.summary.reading')
  }
  if (summary.state === 'not_found') return t('seriesCatalog.summary.notFound')
  return t(`seriesCatalog.summary.${summary.state}`)
})

function handleRetry() {
  emit('retry')
}
</script>

<template>
  <div class="min-w-0" data-testid="series-catalog-summary">
    <p v-if="counts && !failed" class="text-sm font-medium text-foreground">{{ counts }}</p>
    <p class="text-xs text-muted-foreground">
      {{ state }}
      <button v-if="failed" type="button" class="text-primary underline-offset-2 hover:underline" @click="handleRetry">
        {{ t('common.retry') }}
      </button>
      <RouterLink
        v-else-if="summary?.state === 'ambiguous' && canPick"
        :to="{ name: 'jobs-series-to-pick' }"
        class="text-primary underline-offset-2 hover:underline"
        >{{ t('seriesCatalog.summary.pick') }}</RouterLink
      >
    </p>
  </div>
</template>
