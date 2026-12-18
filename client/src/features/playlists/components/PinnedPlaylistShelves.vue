<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import { ChevronRight } from '@lucide/vue'
import type { PlaylistItemView } from '@bookorbit/types'
import BookCoverArtwork from '@/features/book/components/BookCoverArtwork.vue'
import { useCoverVersions } from '@/features/book/composables/useCoverVersions'
import PlaylistIcon from './PlaylistIcon.vue'
import { usePlaylists } from '../composables/usePlaylists'
import { playlistsApi } from '../lib/playlists-api'
import { usePlaylistText } from '../i18n'

const SHELF_SIZE = 20

/** One shelf per playlist pinned to Home, unfinished books first. */
const pt = usePlaylistText()
const { coverUrl } = useCoverVersions()
const { homePlaylists, ensureLoaded } = usePlaylists()

const rows = ref<Record<number, PlaylistItemView[]>>({})

async function loadRows() {
  const next: Record<number, PlaylistItemView[]> = {}
  await Promise.all(
    homePlaylists.value.map(async (playlist) => {
      try {
        const { items } = await playlistsApi.items(playlist.id)
        next[playlist.id] = [...items.filter((item) => item.book && !item.finished), ...items.filter((item) => item.book && item.finished)].slice(
          0,
          SHELF_SIZE,
        )
      } catch {
        next[playlist.id] = []
      }
    }),
  )
  rows.value = next
}

onMounted(() => void ensureLoaded())
watch(
  () => homePlaylists.value.map((playlist) => `${playlist.id}:${playlist.updatedAt}`).join(','),
  () => void loadRows(),
  { immediate: true },
)
</script>

<template>
  <section v-for="playlist in homePlaylists" :key="playlist.id" class="min-w-0 animate-fade-up" :data-testid="`home-playlist-${playlist.id}`">
    <RouterLink :to="{ name: 'playlist', params: { id: playlist.id } }" class="group mb-2 flex items-center gap-2 px-1">
      <PlaylistIcon :size="16" class="text-primary" />
      <h2 class="truncate text-[15px] font-semibold">{{ playlist.name }}</h2>
      <span class="text-xs text-muted-foreground">{{ pt('progress', { done: playlist.finishedCount, total: playlist.itemCount }) }}</span>
      <ChevronRight class="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
    </RouterLink>
    <p v-if="rows[playlist.id]?.length === 0" class="px-1 text-sm text-muted-foreground">{{ pt('detail.empty') }}</p>
    <ol v-else class="flex gap-3 overflow-x-auto pb-1">
      <li v-for="item in rows[playlist.id] ?? []" :key="item.bookId!" class="w-24 shrink-0 sm:w-28">
        <RouterLink :to="{ name: 'book-detail', params: { bookId: item.book!.id } }" class="block" :class="item.finished ? 'opacity-60' : ''">
          <span class="relative block overflow-hidden rounded-md" :style="{ aspectRatio: '2/3' }">
            <BookCoverArtwork
              :src="coverUrl(item.book!.id, 'thumbnail', item.book!.coverVersion)"
              :has-cover="!!item.book!.hasCover"
              :title="item.book!.title"
              :author-line="item.book!.authors.join(', ')"
              :seed="`book-${item.book!.id}`"
              alt=""
              frame-aspect-ratio="2/3"
            />
          </span>
          <span class="mt-1 block truncate text-xs">{{ item.book!.title }}</span>
        </RouterLink>
      </li>
    </ol>
  </section>
</template>
