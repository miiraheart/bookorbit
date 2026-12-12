<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { BookOpen, Check, Headphones, MoreHorizontal } from '@lucide/vue'
import type { BookRequestMediaKind, BulkRequestAction, SeriesFormatChip, SeriesVolumeRow } from '@bookorbit/types'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useCoverVersions } from '@/features/book/composables/useCoverVersions'
import { formatDate } from '@/i18n/formatters'
import { SERIES_CATALOG_MESSAGE_ROOT } from '../i18n'
import { asDay, chipTone, isGraphicAudio, omnibusRange } from '../lib/timeline'
import SeriesCover from './SeriesCover.vue'

/**
 * One volume of the timeline: cover, place, title, date, read state, and one chip per format, with
 * every action on it in a menu. Volumes not in the library are dimmed.
 */
const props = defineProps<{
  row: SeriesVolumeRow
  isNext: boolean
  /** An optional volume she passed while reading on. */
  skipped?: boolean
  selecting: boolean
  selected: boolean
  canRequest: boolean
  canFix: boolean
  canPlaylist: boolean
}>()
const emit = defineEmits<{
  toggle: []
  request: [action: BulkRequestAction]
  monitor: []
  read: [read: boolean]
  readUpTo: []
  playlist: []
  fix: []
}>()

const { t } = useI18n()
function st(key: string, params: Record<string, unknown> = {}): string {
  return t(`${SERIES_CATALOG_MESSAGE_ROOT}.${key}`, params)
}
const { coverUrl } = useCoverVersions()

const owned = computed(() => props.row.bookIds.length > 0 || props.row.ebook.state === 'covered')
const prequel = computed(() => props.row.kind === 'main' && props.row.position !== null && props.row.position < 1)
const cover = computed(() => (props.row.bookIds[0] ? coverUrl(props.row.bookIds[0]) : props.row.coverUrl))
const openBookId = computed(() => props.row.ebook.bookId ?? props.row.audiobook.bookId ?? props.row.bookIds[0] ?? null)
const needs = computed(() => ({ ebook: !['owned', 'covered'].includes(props.row.ebook.state), audiobook: !['owned', 'covered'].includes(props.row.audiobook.state) }))
const kindLabel = computed(() => {
  if (props.row.kind === 'novella') return st('timeline.novella')
  if (props.row.kind === 'omnibus') return st('timeline.omnibus', { range: omnibusRange(props.row) })
  if (props.row.kind === 'companion') return st('timeline.companion')
  return null
})

function chipText(chip: SeriesFormatChip): string {
  if (chip.state === 'dated') return chip.releaseDate ? formatDate(asDay(chip.releaseDate)) : st('state.announced')
  if (chip.state === 'covered') return st('state.covered', { name: chip.coveredBy ?? '' })
  return st(`state.${chip.state}`)
}

const chips = computed(() =>
  (['ebook', 'audiobook'] as BookRequestMediaKind[]).map((kind) => ({ kind, chip: kind === 'ebook' ? props.row.ebook : props.row.audiobook })),
)
</script>

<template>
  <li
    class="relative flex items-start gap-3 rounded-lg border p-2.5 transition-colors"
    :class="[isNext ? 'border-primary/60 bg-primary/5' : 'border-border bg-card', owned ? '' : 'opacity-80']"
    data-testid="series-volume-row"
  >
    <input
      v-if="selecting"
      type="checkbox"
      class="mt-1 size-4 shrink-0 accent-primary"
      :checked="selected"
      :aria-label="st('timeline.row.actions', { title: row.title })"
      data-testid="series-volume-select"
      @change="emit('toggle')"
    />
    <div class="h-[72px] w-12 shrink-0 overflow-hidden rounded-sm bg-muted" :class="owned ? '' : 'grayscale'">
      <SeriesCover :src="cover ?? null" />
    </div>
    <div class="min-w-0 flex-1 space-y-1">
      <p class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span v-if="row.label" class="text-sm font-bold text-muted-foreground tabular-nums">#{{ row.label }}</span>
        <RouterLink v-if="openBookId" :to="{ name: 'book-detail', params: { bookId: openBookId } }" class="font-medium break-words text-foreground hover:underline">{{ row.title }}</RouterLink>
        <span v-else class="font-medium break-words text-foreground">{{ row.title }}</span>
        <span v-if="kindLabel" class="rounded-full border border-border px-1.5 text-[10px] text-muted-foreground">{{ kindLabel }}</span>
        <span v-if="row.hidden" class="rounded-full border border-border px-1.5 text-[10px] text-muted-foreground">{{ st('timeline.hidden') }}</span>
        <span v-if="isNext" class="rounded-full bg-primary px-1.5 text-[10px] font-semibold text-primary-foreground">{{ st('timeline.next') }}</span>
        <span v-else-if="skipped" class="rounded-full border border-border px-1.5 text-[10px] text-muted-foreground" data-testid="series-skipped">{{ st('timeline.skipped') }}</span>
        <span v-else-if="prequel" class="rounded-full border border-border px-1.5 text-[10px] text-muted-foreground" data-testid="series-prequel">{{ st('timeline.prequel') }}</span>
      </p>
      <p class="flex flex-wrap items-center gap-1.5 text-xs">
        <span
          class="inline-flex items-center gap-1 rounded-full border px-2 py-0.5"
          :class="row.read === 'read' ? 'border-success/40 text-success' : row.read === 'reading' ? 'border-info/40 text-info' : 'border-border text-muted-foreground'"
          data-testid="series-read-chip"
        >
          <Check v-if="row.read === 'read'" class="size-3" aria-hidden="true" />{{ st(`read.${row.read}`) }}
          <span v-if="row.readSource === 'goodreads'" class="text-[10px] opacity-80">{{ st('read.goodreads') }}</span>
        </span>
        <span
          v-for="entry in chips"
          :key="entry.kind"
          class="inline-flex items-center gap-1 rounded-full border px-2 py-0.5"
          :class="chipTone(entry.chip)"
          :data-testid="`series-chip-${entry.kind}`"
        >
          <component :is="entry.kind === 'ebook' ? BookOpen : Headphones" class="size-3" aria-hidden="true" />
          <span class="sr-only">{{ st(`formats.${entry.kind}`) }}:</span>{{ chipText(entry.chip) }}
        </span>
        <span v-if="row.readAlong" class="rounded-full border border-success/40 px-2 py-0.5 text-success">{{ st('timeline.readAlong') }}</span>
        <span v-if="isGraphicAudio(row)" class="rounded-full border border-primary/40 px-2 py-0.5 text-primary">{{ st('timeline.graphicAudio') }}</span>
      </p>
      <p v-if="row.narrators.length" class="truncate text-[11px] text-muted-foreground">{{ st('timeline.narratedBy', { names: row.narrators.slice(0, 3).join(', ') }) }}</p>
    </div>
    <DropdownMenu>
      <DropdownMenuTrigger as-child>
        <button
          type="button"
          class="inline-flex size-8 shrink-0 items-center justify-center rounded-md hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          :aria-label="st('timeline.row.actions', { title: row.title })"
          data-testid="series-volume-menu"
        >
          <MoreHorizontal class="size-4" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" :collision-padding="8">
        <DropdownMenuItem v-if="openBookId" as-child>
          <RouterLink :to="{ name: 'book-detail', params: { bookId: openBookId } }">{{ row.ebook.bookId ? st('timeline.row.readNow') : st('timeline.row.listenNow') }}</RouterLink>
        </DropdownMenuItem>
        <template v-if="canRequest && row.id > 0">
          <DropdownMenuItem v-if="needs.ebook" @select="emit('request', 'ebook')">{{ st('timeline.row.getEbook') }}</DropdownMenuItem>
          <DropdownMenuItem v-if="needs.audiobook" @select="emit('request', 'audiobook')">{{ st('timeline.row.getAudiobook') }}</DropdownMenuItem>
          <DropdownMenuItem v-if="needs.ebook && needs.audiobook" @select="emit('request', 'both')">{{ st('timeline.row.getBoth') }}</DropdownMenuItem>
          <DropdownMenuItem @select="emit('request', 'complete')">{{ st('timeline.row.getComplete') }}</DropdownMenuItem>
          <DropdownMenuItem v-if="needs.ebook || needs.audiobook" @select="emit('monitor')">
            {{ row.watchId ? st('timeline.row.monitoring') : st('timeline.row.monitor') }}
          </DropdownMenuItem>
          <DropdownMenuItem v-else-if="openBookId" data-testid="volume-watch-upgrade" @select="emit('monitor')">
            {{ row.watchId ? st('timeline.row.monitoring') : st('timeline.row.watchUpgrade') }}
          </DropdownMenuItem>
        </template>
        <DropdownMenuItem v-if="canPlaylist && openBookId" @select="emit('playlist')">{{ st('timeline.bulk.addToPlaylist') }}</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem @select="emit('read', row.read !== 'read')">{{ row.read === 'read' ? st('timeline.row.markUnread') : st('timeline.row.markRead') }}</DropdownMenuItem>
        <DropdownMenuItem @select="emit('readUpTo')">{{ st('timeline.bulk.markReadUpTo') }}</DropdownMenuItem>
        <template v-if="canFix && row.id > 0">
          <DropdownMenuSeparator />
          <DropdownMenuItem @select="emit('fix')">{{ st('timeline.row.fix') }}</DropdownMenuItem>
        </template>
      </DropdownMenuContent>
    </DropdownMenu>
  </li>
</template>
