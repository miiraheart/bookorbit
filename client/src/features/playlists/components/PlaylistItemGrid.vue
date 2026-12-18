<script setup lang="ts">
import type { BookCard, PlaylistItemView } from '@bookorbit/types'
import { Badge } from '@/components/ui/badge'
import BookCoverCard from '@/features/book/components/BookCoverCard.vue'
import BookCoverPlaceholder from '@/features/book/components/BookCoverPlaceholder.vue'
import { usePlaylistText } from '../i18n'
import type { PlaylistBookAction } from './PlaylistBookDialogs.vue'

/** A playlist as covers: the library's book cards in list order, a placeholder for a book the library lacks. */
defineProps<{ items: PlaylistItemView[]; selecting: boolean; selected: Set<number> }>()
const emit = defineEmits<{ toggleSelect: [itemId: number | null]; action: [book: BookCard, action: PlaylistBookAction] }>()

const pt = usePlaylistText()

function handleSelect(item: PlaylistItemView) {
  emit('toggleSelect', item.id)
}

function handleAction(book: BookCard, action: PlaylistBookAction) {
  emit('action', book, action)
}
</script>

<template>
  <ol class="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-6" data-testid="playlist-grid">
    <li v-for="(item, index) in items" :key="item.id ?? `book-${item.bookId}`" class="flex flex-col gap-1">
      <span class="text-[11px] tabular-nums text-muted-foreground">{{ item.label || index + 1 }}</span>
      <BookCoverCard
        v-if="item.book"
        :book="item.book"
        cover-aspect-ratio="2/3"
        show-label
        :selection-mode="selecting"
        :selected="item.id !== null && selected.has(item.id)"
        @select="handleSelect(item)"
        @action="handleAction(item.book, $event)"
      />
      <template v-else>
        <div class="relative w-full overflow-hidden rounded-md" :style="{ aspectRatio: '2/3' }">
          <BookCoverPlaceholder :title="item.wanted?.title ?? ''" :author-line="item.wanted?.author ?? ''" :seed="`wanted-${item.id ?? index}`" />
        </div>
        <span class="truncate text-xs font-medium">{{ item.wanted?.title }}</span>
        <Badge variant="secondary">{{ item.wanted?.requestStatus ? pt('detail.requested') : pt('detail.wanted') }}</Badge>
      </template>
    </li>
  </ol>
</template>
