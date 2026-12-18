<script setup lang="ts">
import { computed } from 'vue'
import type { PlaylistSummary } from '@bookorbit/types'
import BookCoverImage from '@/features/book/components/BookCoverImage.vue'
import PlaylistIcon from './PlaylistIcon.vue'
import { playlistsApi } from '../lib/playlists-api'

/** A square cover: the uploaded picture, else a mosaic of the first four books, else the playlist mark. */
const props = defineProps<{ playlist: Pick<PlaylistSummary, 'id' | 'coverMode' | 'coverVersion' | 'coverBookIds' | 'color'> }>()

const custom = computed(() =>
  props.playlist.coverMode === 'custom' && props.playlist.coverVersion > 0
    ? playlistsApi.coverUrl(props.playlist.id, props.playlist.coverVersion)
    : null,
)
const tiles = computed(() => props.playlist.coverBookIds.slice(0, 4))
</script>

<template>
  <div
    class="relative aspect-square overflow-hidden rounded-md bg-muted ring-1 ring-border/60"
    :style="playlist.color ? { backgroundColor: playlist.color } : undefined"
    data-testid="playlist-cover"
  >
    <img v-if="custom" :src="custom" alt="" class="absolute inset-0 h-full w-full object-cover" loading="lazy" />
    <div v-else-if="tiles.length >= 4" class="absolute inset-0 grid grid-cols-2 grid-rows-2">
      <BookCoverImage v-for="bookId in tiles" :key="bookId" :book-id="bookId" class="h-full w-full object-cover" />
    </div>
    <BookCoverImage v-else-if="tiles.length > 0" :book-id="tiles[0]!" class="absolute inset-0 h-full w-full object-cover" />
    <div v-else class="absolute inset-0 grid place-items-center text-muted-foreground">
      <PlaylistIcon :size="28" />
    </div>
  </div>
</template>
