<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Info, Lightbulb } from '@lucide/vue'
import type { SeriesIndexMembershipSuggestions, SeriesIndexSuggestion } from '@bookorbit/types'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { suggestionSourcesLabel } from '@/features/series/lib/series-index-suggestion-label'

defineProps<{
  membership: SeriesIndexMembershipSuggestions
  disabled?: boolean
}>()

const emit = defineEmits<{ select: [value: string] }>()

const { t } = useI18n()
const open = ref(false)

function handleSelect(suggestion: SeriesIndexSuggestion) {
  emit('select', suggestion.value)
  open.value = false
}
</script>

<template>
  <Popover v-model:open="open">
    <PopoverTrigger as-child>
      <button
        type="button"
        data-testid="series-index-suggestion-trigger"
        class="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
        :disabled="disabled"
        :aria-label="t('book.detail.seriesMembership.suggestion.triggerLabel', { series: membership.seriesName })"
        :title="t('book.detail.seriesMembership.suggestion.triggerLabel', { series: membership.seriesName })"
      >
        <Lightbulb class="size-3.5" aria-hidden="true" />
      </button>
    </PopoverTrigger>
    <PopoverContent align="end" class="w-80 max-w-[calc(100vw-2rem)] p-0">
      <div class="border-b border-border px-3 py-2.5">
        <p class="text-sm font-semibold">{{ t('book.detail.seriesMembership.suggestion.heading') }}</p>
        <p class="mt-0.5 text-xs text-muted-foreground">{{ t('book.detail.seriesMembership.suggestion.description') }}</p>
      </div>

      <p v-if="membership.singleVolumeName" class="flex items-start gap-2 px-3 py-2.5 text-xs text-foreground" role="status">
        <Info class="mt-px size-3.5 shrink-0" aria-hidden="true" />
        {{ t('book.detail.seriesMembership.suggestion.singleVolumeName', { series: membership.seriesName }) }}
      </p>

      <ul v-else class="p-1.5">
        <li v-for="suggestion in membership.suggestions" :key="suggestion.value">
          <button
            type="button"
            data-testid="series-index-suggestion"
            class="w-full rounded-md px-2 py-2 text-start transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            @click="handleSelect(suggestion)"
          >
            <span class="text-sm font-semibold text-foreground tabular-nums">#{{ suggestion.value }}</span>
            <span class="mt-0.5 block text-xs text-muted-foreground">
              {{
                t('book.detail.seriesMembership.suggestion.evidence', {
                  text: suggestion.evidence,
                  sources: suggestionSourcesLabel(t, suggestion.sources),
                })
              }}
            </span>
          </button>
        </li>
      </ul>
    </PopoverContent>
  </Popover>
</template>
