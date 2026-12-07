<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { RouteLocationRaw } from 'vue-router'
import { BookHeadphones, BookOpen, Headphones, Link2 } from '@lucide/vue'
import { recordMediaKinds, type BookCard } from '@bookorbit/types'
import { useReadAlongBookStates } from '@/features/read-along-pairs/composables/useReadAlongBookStates'
import { readAlongMarkKey } from '@/features/read-along-pairs/i18n'

/**
 * Ebook, audiobook and read-along marks for a cover or a list row. A kind kept in another record
 * that reads along with this one shows outlined; a book that can be paired links to the pair sheet.
 * The read-along mark says its state in words wherever there is room, since a tooltip never shows
 * on touch; on a cover that is once the cover is wide enough to fit it on one line beside the other
 * marks and the series badge, and an icon with its tooltip below that. On a narrow cover the marks
 * wrap to a second line rather than run under the badges on the right.
 */
const props = defineProps<{
  book: BookCard
  variant: 'cover' | 'row'
}>()

type Presence = 'own' | 'elsewhere' | null

const { t } = useI18n()
const { stateOf, hasCounterpart, pairTarget } = useReadAlongBookStates()

const kinds = computed(() => recordMediaKinds(props.book.files))
const counterpart = computed(() => hasCounterpart(props.book.id))
const ebook = computed<Presence>(() => (kinds.value.ebook ? 'own' : counterpart.value && kinds.value.audiobook ? 'elsewhere' : null))
const audiobook = computed<Presence>(() => (kinds.value.audiobook ? 'own' : counterpart.value && kinds.value.ebook ? 'elsewhere' : null))
const state = computed(() => stateOf(props.book.id))
const pairLocation = computed<RouteLocationRaw | null>(() => {
  const audiobookId = state.value === 'pairable' ? pairTarget(props.book.id) : null
  return audiobookId === null ? null : { name: 'tools-read-along', query: { book: String(audiobookId) } }
})
const visible = computed(() => ebook.value !== null || audiobook.value !== null || state.value !== null)

const label = (key: Parameters<typeof readAlongMarkKey>[0]) => t(readAlongMarkKey(key))
const stateShortLabel = computed(() => {
  if (state.value === 'ready') return label('readyShort')
  if (state.value === 'paired') return label('pairedShort')
  return label('pair')
})
const ebookLabel = computed(() => label(ebook.value === 'elsewhere' ? 'ebookElsewhere' : 'ebook'))
const audiobookLabel = computed(() => label(audiobook.value === 'elsewhere' ? 'audiobookElsewhere' : 'audiobook'))

const cover = computed(() => props.variant === 'cover')
const markClass = computed(() =>
  cover.value
    ? 'pointer-events-auto flex items-center justify-center rounded-full bg-black/60 p-1 text-white'
    : 'inline-flex h-5 items-center justify-center rounded-xs bg-muted px-1 text-muted-foreground',
)
const elsewhereClass = computed(() => (cover.value ? 'outline-1 outline-dashed outline-white/70 opacity-80' : 'outline-1 outline-dashed outline-border'))
const iconSize = computed(() => (cover.value ? 12 : 13))
const coverTextClass = 'hidden whitespace-nowrap @min-[12.5rem]:inline'
const stateTextClass = computed(() =>
  cover.value ? 'gap-0.5 text-[9px] leading-none font-bold @min-[12.5rem]:px-1.5' : 'gap-1 text-[10px] font-semibold whitespace-nowrap',
)
const stateClass = computed(() => {
  if (state.value === 'ready') return cover.value ? 'bg-emerald-600/90 text-white' : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
  if (state.value === 'paired') return cover.value ? 'text-sky-300' : 'text-sky-700 dark:text-sky-400'
  return cover.value ? 'text-amber-300 outline-1 outline-dashed outline-amber-300/80' : 'text-amber-700 outline-1 outline-dashed outline-amber-500/60 dark:text-amber-400'
})
</script>

<template>
  <div
    v-if="visible"
    data-testid="book-media-marks"
    :data-variant="variant"
    class="flex items-center gap-1"
    :class="cover ? 'flex-wrap' : ''"
    role="group"
    :aria-label="label('group')"
  >
    <span v-if="ebook" data-testid="media-mark-ebook" :data-presence="ebook" :class="[markClass, ebook === 'elsewhere' ? elsewhereClass : '']" role="img" :aria-label="ebookLabel" :title="ebookLabel">
      <BookOpen :size="iconSize" aria-hidden="true" />
    </span>
    <span
      v-if="audiobook"
      data-testid="media-mark-audiobook"
      :data-presence="audiobook"
      :class="[markClass, audiobook === 'elsewhere' ? elsewhereClass : '']"
      role="img"
      :aria-label="audiobookLabel"
      :title="audiobookLabel"
    >
      <Headphones :size="iconSize" aria-hidden="true" />
    </span>
    <RouterLink
      v-if="pairLocation"
      :to="pairLocation"
      data-testid="media-mark-read-along"
      data-state="pairable"
      data-card-click-blocker
      class="gap-0.5 font-bold hover:brightness-125"
      :class="[markClass, stateClass, cover ? 'px-1.5 py-0.5 text-[9px] leading-none' : 'text-[10px]']"
      :aria-label="`${label('pairable')}. ${label('pairHint')}`"
      :title="label('pairHint')"
      @click.stop
    >
      <Link2 :size="iconSize - 2" aria-hidden="true" />
      <span data-testid="media-mark-read-along-text" :class="cover ? coverTextClass : ''">{{ label('pair') }}</span>
    </RouterLink>
    <span
      v-else-if="state"
      data-testid="media-mark-read-along"
      :data-state="state"
      :class="[markClass, stateClass, stateTextClass]"
      role="img"
      :aria-label="label(state)"
      :title="label(state)"
    >
      <BookHeadphones v-if="state === 'ready'" :size="iconSize" aria-hidden="true" />
      <Link2 v-else :size="iconSize" aria-hidden="true" />
      <span data-testid="media-mark-read-along-text" :class="cover ? coverTextClass : ''" aria-hidden="true">{{ stateShortLabel }}</span>
    </span>
  </div>
</template>
