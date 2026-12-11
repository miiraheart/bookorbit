<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { BookOpen, Check, Circle, CircleDashed, Contrast, Headphones } from '@lucide/vue'
import type { DiscoverItem } from '@bookorbit/types'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { formatKeyCode } from '@/features/book/lib/book-formats'
import { formatChipStyle } from '@/features/book/lib/format-colors'
import { DISCOVER_MESSAGE_ROOT } from '../i18n'
import { holdingsLabel } from '../lib/discoverLabels'

type State = 'owned' | 'partial' | 'absent' | 'checking'

/**
 * What the library holds of a Discover book, drawn inside the cover like the library cards: a status icon in
 * the top left corner (green check, half circle for one medium, red hollow circle, grey dotted circle while
 * matching) and the format chips in the bottom right. Every badge says what it means on hover or long press.
 */
const props = defineProps<{ item: Pick<DiscoverItem, 'bookIds' | 'holdings' | 'checking'> }>()

const { t } = useI18n()
const dt = (key: string, params: Record<string, unknown> = {}) => t(`${DISCOVER_MESSAGE_ROOT}.${key}`, params)

const AUDIO = new Set(['M4B', 'MP3', 'M4A', 'FLAC', 'OGG', 'OPUS', 'AAC'])

const state = computed<State>(() => {
  if (props.item.bookIds.length > 0) return props.item.holdings && !(props.item.holdings.ebook && props.item.holdings.audiobook) ? 'partial' : 'owned'
  return props.item.checking ? 'checking' : 'absent'
})

const label = computed(() => {
  if (state.value === 'checking') return dt('holdings.checkingHint')
  if (state.value === 'absent') return dt('holdings.absent')
  return holdingsLabel(dt, props.item.holdings) ?? dt('holdings.owned')
})

const chips = computed(() => {
  const formats = props.item.bookIds.length > 0 ? (props.item.holdings?.formats ?? []) : []
  const ebook = formats.filter((format) => !AUDIO.has(format))
  const audio = formats.filter((format) => AUDIO.has(format))
  return [
    ...(ebook.length ? [{ kind: 'ebook' as const, lead: ebook[0]!, extra: ebook.length - 1 }] : []),
    ...(audio.length ? [{ kind: 'audiobook' as const, lead: audio[0]!, extra: audio.length - 1 }] : []),
  ]
})

const ICON = { owned: Check, partial: Contrast, absent: Circle, checking: CircleDashed }
const TONE: Record<State, string> = {
  owned: 'bg-emerald-600 text-white',
  partial: 'bg-amber-500 text-white',
  absent: 'bg-white/90 text-red-600',
  checking: 'bg-white/90 text-zinc-500',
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
    <span v-if="chips.length" class="absolute right-1.5 bottom-1.5 flex flex-wrap items-center justify-end gap-0.5" data-testid="discover-format-chips">
      <span
        v-for="chip in chips"
        :key="chip.kind"
        class="inline-flex h-4 items-center gap-0.5 rounded-xs px-1 text-[8px] leading-none font-semibold tracking-wider text-white shadow-sm"
        :style="formatChipStyle(chip.lead.toLowerCase(), 'solid')"
        data-testid="discover-format-chip"
      >
        <component :is="chip.kind === 'ebook' ? BookOpen : Headphones" class="size-2.5 shrink-0" :stroke-width="2.5" aria-hidden="true" />
        <span>{{ formatKeyCode(chip.lead.toLowerCase()) }}</span>
        <span v-if="chip.extra > 0" class="opacity-90">+{{ chip.extra }}</span>
      </span>
    </span>
  </span>
</template>
