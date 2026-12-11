<script setup lang="ts">
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import PlaylistIcon from './PlaylistIcon.vue'
import { useAddToPlaylist } from '../composables/useAddToPlaylist'
import { usePlaylistText } from '../i18n'

/** "Add to playlist" for any book menu; `popover` renders it as a plain button for popover menus. */
const props = defineProps<{ bookId: number; popover?: boolean }>()
const emit = defineEmits<{ done: [] }>()

const pt = usePlaylistText()
const { openPicker } = useAddToPlaylist()

function open() {
  emit('done')
  openPicker([props.bookId])
}
</script>

<template>
  <button
    v-if="popover"
    class="flex w-full items-center gap-2 rounded-xs px-2 py-1.5 text-start text-sm text-foreground transition-colors hover:bg-muted"
    data-testid="detail-add-to-playlist"
    @click="open"
  >
    <PlaylistIcon :size="14" class="shrink-0" />
    {{ pt('addTo') }}
  </button>
  <DropdownMenuItem v-else data-testid="book-menu-add-to-playlist" @click="open">
    <PlaylistIcon :size="16" class="mr-2" />
    {{ pt('addTo') }}
  </DropdownMenuItem>
</template>
