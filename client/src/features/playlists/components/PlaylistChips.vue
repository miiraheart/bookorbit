<script setup lang="ts">
import { computed } from 'vue'
import PlaylistIcon from './PlaylistIcon.vue'
import { usePlaylists } from '../composables/usePlaylists'
import { usePlaylistText } from '../i18n'

/** The reader's playlists that hold a book, as links; nothing when there are none. */
const props = defineProps<{ bookId: number }>()

const pt = usePlaylistText()
const { bookIndex, ensureIndex } = usePlaylists()
void ensureIndex()

const holding = computed(() => {
  const ids = new Set(bookIndex.value.books[props.bookId] ?? [])
  return bookIndex.value.playlists.filter((playlist) => ids.has(playlist.id))
})
</script>

<template>
  <div v-if="holding.length > 0" class="flex flex-wrap items-center gap-1.5" data-testid="book-playlist-chips">
    <span class="sr-only">{{ pt('inPlaylists') }}</span>
    <RouterLink
      v-for="playlist in holding"
      :key="playlist.id"
      :to="{ name: 'playlist', params: { id: playlist.id } }"
      class="inline-flex items-center gap-1 rounded-full border border-border bg-background/70 px-2 py-0.5 text-xs hover:bg-muted"
    >
      <PlaylistIcon :size="12" class="text-violet-600" />{{ playlist.name }}
    </RouterLink>
  </div>
</template>
