<script setup lang="ts">
import { useRouter } from 'vue-router'
import { BookOpen, CircleCheck } from '@lucide/vue'
import type { PlaylistItemView } from '@bookorbit/types'
import BookCoverArtwork from '@/features/book/components/BookCoverArtwork.vue'
import { useCoverVersions } from '@/features/book/composables/useCoverVersions'
import { usePlaylistText } from '../i18n'

defineProps<{ items: PlaylistItemView[]; selecting: boolean; selected: Set<number> }>()
const emit = defineEmits<{ toggleSelect: [itemId: number | null] }>()

const pt = usePlaylistText()
const router = useRouter()
const { coverUrl } = useCoverVersions()

function activate(item: PlaylistItemView, selecting: boolean) {
  if (selecting) emit('toggleSelect', item.id)
  else if (item.book) void router.push({ name: 'book-detail', params: { bookId: item.book.id } })
}
</script>

<template>
  <ol class="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-6">
    <li v-for="(item, index) in items" :key="item.id ?? `book-${item.bookId}`">
      <button
        type="button"
        class="group block w-full text-start"
        :class="item.id !== null && selected.has(item.id) ? 'rounded-md ring-2 ring-primary ring-offset-2 ring-offset-background' : ''"
        @click="activate(item, selecting)"
      >
        <span class="relative block overflow-hidden rounded-md" :style="{ aspectRatio: '2/3' }">
          <BookCoverArtwork
            v-if="item.book"
            :src="coverUrl(item.book.id, 'thumbnail', item.book.coverVersion)"
            :has-cover="!!item.book.hasCover"
            :title="item.book.title"
            :author-line="item.book.authors.join(', ')"
            :seed="`book-${item.book.id}`"
            alt=""
            frame-aspect-ratio="2/3"
          />
          <span v-else class="absolute inset-0 grid place-items-center border border-dashed text-muted-foreground"><BookOpen class="size-5" /></span>
          <span class="absolute left-1 top-1 rounded bg-background/80 px-1.5 text-[11px] tabular-nums backdrop-blur-sm">{{ item.label || index + 1 }}</span>
          <CircleCheck v-if="item.finished" class="absolute right-1 top-1 size-4 rounded-full bg-background/80 text-primary" :aria-label="pt('detail.finished')" />
        </span>
        <span class="mt-1 block truncate text-xs font-medium">{{ item.book?.title ?? item.wanted?.title }}</span>
      </button>
    </li>
  </ol>
</template>
