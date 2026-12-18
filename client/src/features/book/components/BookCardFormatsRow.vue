<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { BookImage, BookOpen, Headphones } from '@lucide/vue'
import type { BookCardLinkInfo, ConcreteBookMediaKind } from '@bookorbit/types'
import { formatList, formatNumber } from '@/i18n/formatters'
import { useLibraries } from '@/features/library/composables/useLibraries'
import ReadAlongIcon from '@/features/read-along-pairs/components/ReadAlongIcon.vue'
import PlaylistIcon from '@/features/playlists/components/PlaylistIcon.vue'
import { readAlongMarkKey } from '@/features/read-along-pairs/i18n'
import CardBadgeTip from './CardBadgeTip.vue'
import { formatKeyCode, formatKeyName } from '../lib/book-formats'
import { cardFormatKinds, type CardFormatKind } from '../lib/card-formats'
import { linkedMediumLabel } from '../lib/book-link'
import { formatChipStyle } from '../lib/format-colors'
import { usePlaylistText } from '@/features/playlists/i18n'

const props = withDefaults(
  defineProps<{
    ownKeys: string[]
    linked?: BookCardLinkInfo | null
    readAlongReady?: boolean
    /** Names of the reader's playlists holding this book; any shows the playlist mark. */
    playlists?: string[]
  }>(),
  { linked: null, readAlongReady: false, playlists: () => [] },
)

const KIND_ICONS: Record<ConcreteBookMediaKind, unknown> = { ebook: BookOpen, comic: BookImage, audiobook: Headphones }

const { t } = useI18n()
const pt = usePlaylistText()
const { libraries } = useLibraries()

const kinds = computed(() => cardFormatKinds(props.ownKeys, props.linked))

function kindTooltip(entry: CardFormatKind): string {
  const libraryNames = new Map(libraries.value.map((library) => [library.id, library.name]))
  const formats = entry.badges.map((badge) => {
    const format = formatKeyName(badge.key)
    const library = badge.linked && badge.libraryId != null ? libraryNames.get(badge.libraryId) : undefined
    return library ? t('book.link.badges.linkedFormat', { format, library }) : format
  })
  return t('book.card.badges.kind', { kind: linkedMediumLabel(entry.kind), formats: formatList(formats) })
}
</script>

<template>
  <span
    v-if="kinds.length > 0 || readAlongReady || playlists.length > 0"
    class="pointer-events-none absolute right-1.5 bottom-1.5 flex max-w-[calc(100%-0.75rem)] flex-wrap items-center justify-end gap-0.5"
    data-testid="card-formats-row"
  >
    <CardBadgeTip v-if="playlists.length > 0" :label="pt('badge', { names: formatList(playlists) })">
      <span class="flex h-4 items-center justify-center rounded-xs bg-primary px-1 text-primary-foreground shadow-sm" data-testid="card-in-playlist">
        <PlaylistIcon :size="13" />
      </span>
    </CardBadgeTip>
    <CardBadgeTip v-if="readAlongReady" :label="t(readAlongMarkKey('ready'))">
      <span class="flex h-4 items-center justify-center rounded-xs bg-success px-1 text-success-foreground shadow-sm" data-testid="card-read-along">
        <ReadAlongIcon :size="13" />
      </span>
    </CardBadgeTip>
    <CardBadgeTip v-for="entry in kinds" :key="entry.kind" :label="kindTooltip(entry)">
      <span
        class="inline-flex h-4 items-center gap-0.5 rounded-xs px-1 text-[8px] font-semibold leading-none tracking-wider text-white shadow-sm"
        :style="formatChipStyle(entry.lead, 'solid')"
        :data-kind="entry.kind"
        data-testid="card-format-chip"
      >
        <component :is="KIND_ICONS[entry.kind]" class="size-2.5 shrink-0" :stroke-width="2.5" aria-hidden="true" />
        <span>{{ formatKeyCode(entry.lead) }}</span>
        <span v-if="entry.extra > 0" class="opacity-90" data-testid="card-format-more">{{
          t('book.card.badges.more', { count: formatNumber(entry.extra) })
        }}</span>
      </span>
    </CardBadgeTip>
  </span>
</template>
