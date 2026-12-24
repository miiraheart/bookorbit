<script setup lang="ts">
import { coverOf } from '@/features/goodreads/lib/cover'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check, Circle, CircleDashed, Contrast, ImageOff } from '@lucide/vue'
import type { DiscoverItem } from '@bookorbit/types'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import BookCardFormatsRow from '@/features/book/components/BookCardFormatsRow.vue'
import { DISCOVER_MESSAGE_ROOT } from '../i18n'
import { holdingsLabel } from '../lib/discoverLabels'

type State = 'owned' | 'partial' | 'absent' | 'checking'

/**
 * What the library holds of a Discover book, drawn inside the cover like the library cards: a status icon in
 * the top left corner (green check, half circle for one medium, red hollow circle, grey dotted circle while
 * matching) and the format chips in the bottom right; a book with no cover found says so in the bottom left.
 * Every badge says what it means on hover or long press.
 */
const props = defineProps<{ item: Pick<DiscoverItem, 'bookIds' | 'holdings' | 'checking' | 'coverUrl' | 'coverSrc'> }>()
const noCover = computed(() => coverOf(props.item) === null)

const { t } = useI18n()
const dt = (key: string, params: Record<string, unknown> = {}) => t(`${DISCOVER_MESSAGE_ROOT}.${key}`, params)

const state = computed<State>(() => {
  if (props.item.bookIds.length > 0) return props.item.holdings && !(props.item.holdings.ebook && props.item.holdings.audiobook) ? 'partial' : 'owned'
  return props.item.checking ? 'checking' : 'absent'
})

const label = computed(() => {
  if (state.value === 'checking') return dt('holdings.checkingHint')
  if (state.value === 'absent') return dt('holdings.absent')
  return holdingsLabel(dt, props.item.holdings) ?? dt('holdings.owned')
})

const ownKeys = computed(() => (props.item.bookIds.length > 0 ? (props.item.holdings?.formats ?? []).map((format) => format.toLowerCase()) : []))

const ICON = { owned: Check, partial: Contrast, absent: Circle, checking: CircleDashed }
const TONE: Record<State, string> = {
  owned: 'bg-success text-success-foreground',
  partial: 'bg-warning text-warning-foreground',
  absent: 'bg-background/90 text-destructive',
  checking: 'bg-background/90 text-muted-foreground',
}
</script>

<template>
  <span class="pointer-events-none absolute inset-0" data-testid="discover-ownership">
    <Tooltip>
      <TooltipTrigger as-child>
        <span
          class="pointer-events-auto absolute top-1.5 left-1.5 flex size-5 items-center justify-center rounded-full shadow-sm transition-opacity duration-150 group-hover:opacity-0"
          :class="TONE[state]"
          role="img"
          :aria-label="label"
          :data-state="state"
          data-testid="discover-ownership-icon"
        >
          <component :is="ICON[state]" class="size-3.5" :stroke-width="state === 'owned' ? 3 : 2.5" aria-hidden="true" />
        </span>
      </TooltipTrigger>
      <TooltipContent>{{ label }}</TooltipContent>
    </Tooltip>
    <Tooltip v-if="noCover">
      <TooltipTrigger as-child>
        <span
          class="pointer-events-auto absolute bottom-1.5 left-1.5 flex size-5 items-center justify-center rounded-full bg-background/90 text-muted-foreground shadow-sm"
          role="img"
          :aria-label="dt('holdings.noCover')"
          data-testid="discover-no-cover"
        >
          <ImageOff class="size-3" aria-hidden="true" />
        </span>
      </TooltipTrigger>
      <TooltipContent>{{ dt('holdings.noCover') }}</TooltipContent>
    </Tooltip>
    <BookCardFormatsRow v-if="ownKeys.length" :own-keys="ownKeys" />
  </span>
</template>
