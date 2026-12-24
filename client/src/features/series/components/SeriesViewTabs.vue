<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { segmentItem, segmentTrack } from '@/components/browse-header/browse-header'
import { cn } from '@/lib/utils'
import type { SeriesDetailTab } from '../types/series'

const props = defineProps<{ tab: SeriesDetailTab }>()
const emit = defineEmits<{ select: [tab: SeriesDetailTab] }>()

const { t } = useI18n()
const tabs = computed(() => [
  { value: 'full' as const, label: t('seriesCatalog.tabs.full') },
  { value: 'library' as const, label: t('seriesCatalog.tabs.library') },
])

function handleSelect(value: SeriesDetailTab) {
  if (value !== props.tab) emit('select', value)
}
</script>

<template>
  <div :class="cn(segmentTrack, 'max-w-full')" role="tablist" :aria-label="t('seriesCatalog.tabs.label')">
    <button
      v-for="item in tabs"
      :key="item.value"
      type="button"
      role="tab"
      :class="segmentItem"
      :aria-selected="tab === item.value"
      :data-testid="`series-view-tab-${item.value}`"
      @click="handleSelect(item.value)"
    >
      {{ item.label }}
    </button>
  </div>
</template>
