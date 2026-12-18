<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { RouteLocationRaw } from 'vue-router'
import { BookHeadphones, BookOpen, Headphones, Link2 } from '@lucide/vue'
import { recordMediaKinds } from '@bookorbit/types'
import { useReadAlongBookStates } from '@/features/read-along-pairs/composables/useReadAlongBookStates'
import { readAlongMarkKey } from '@/features/read-along-pairs/i18n'
import type { ReadAlongRecord } from '@/features/read-along-pairs/lib/read-along-subject'

/**
 * Ebook, audiobook and read-along marks for a list row. A kind kept in another record that reads
 * along with this one shows outlined; a book that can be paired links to the pair sheet. The
 * read-along mark says its state in words, since a tooltip never shows on touch. `stateOnly` keeps
 * just the read-along mark, for a view that already shows the formats.
 */
const props = defineProps<{ book: Pick<ReadAlongRecord, 'id' | 'files'>; stateOnly?: boolean }>()

type Presence = 'own' | 'elsewhere' | null

const { t } = useI18n()
const { stateOf, hasCounterpart, pairTarget } = useReadAlongBookStates()

const kinds = computed(() => recordMediaKinds(props.book.files))
const counterpart = computed(() => hasCounterpart(props.book.id))
function presence(own: boolean, other: boolean): Presence {
  if (props.stateOnly) return null
  return own ? 'own' : counterpart.value && other ? 'elsewhere' : null
}
const ebook = computed(() => presence(kinds.value.ebook, kinds.value.audiobook))
const audiobook = computed(() => presence(kinds.value.audiobook, kinds.value.ebook))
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

const markClass = 'inline-flex h-5 items-center justify-center rounded-xs bg-muted px-1 text-muted-foreground'
const elsewhereClass = 'outline-1 outline-dashed outline-border'
const iconSize = 13
const stateTextClass = 'gap-1 text-[10px] font-semibold whitespace-nowrap'
const stateClass = computed(() => {
  if (state.value === 'ready') return 'bg-success/15 text-success'
  if (state.value === 'paired') return 'text-info'
  return 'text-warning outline-1 outline-dashed outline-warning/60'
})
</script>

<template>
  <div v-if="visible" data-testid="book-media-marks" class="flex items-center gap-1" role="group" :aria-label="label('group')">
    <span
      v-if="ebook"
      data-testid="media-mark-ebook"
      :data-presence="ebook"
      :class="[markClass, ebook === 'elsewhere' ? elsewhereClass : '']"
      role="img"
      :aria-label="ebookLabel"
      :title="ebookLabel"
    >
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
      :class="[markClass, stateClass, 'text-[10px]']"
      :aria-label="`${label('pairable')}. ${label('pairHint')}`"
      :title="label('pairHint')"
      @click.stop
    >
      <Link2 :size="iconSize - 2" aria-hidden="true" />
      <span data-testid="media-mark-read-along-text">{{ label('pair') }}</span>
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
      <span data-testid="media-mark-read-along-text" aria-hidden="true">{{ stateShortLabel }}</span>
    </span>
  </div>
</template>
