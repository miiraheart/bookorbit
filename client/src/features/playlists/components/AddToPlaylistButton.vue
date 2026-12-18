<script setup lang="ts">
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import PlaylistIcon from './PlaylistIcon.vue'
import { useAddToPlaylist, type WantedBook } from '../composables/useAddToPlaylist'
import { usePlaylistText } from '../i18n'

/**
 * "Add to playlist" on a book's detail surfaces: the library copy when there is one, else the book as a
 * wanted row. `icon` is the quick view's square action; the default is the detail pages' full-width button.
 */
const props = defineProps<{ bookId: number | null; wanted?: WantedBook | null; icon?: boolean }>()

const pt = usePlaylistText()
const picker = useAddToPlaylist()

function handleOpen() {
  if (props.bookId !== null) picker.openPicker([props.bookId])
  else if (props.wanted) picker.openPickerForWanted(props.wanted)
}
</script>

<template>
  <Tooltip v-if="icon">
    <TooltipTrigger as-child>
      <button
        type="button"
        class="flex h-9 items-center justify-center gap-1.5 rounded-md border border-input bg-background px-3 text-sm transition-colors hover:bg-muted"
        :aria-label="pt('addTo')"
        data-testid="add-to-playlist"
        @click="handleOpen"
      >
        <PlaylistIcon :size="14" />
      </button>
    </TooltipTrigger>
    <TooltipContent>{{ pt('addTo') }}</TooltipContent>
  </Tooltip>
  <button
    v-else-if="bookId !== null || wanted"
    type="button"
    class="inline-flex h-9 items-center justify-center gap-2 rounded-md border border-input bg-background px-3 text-sm font-medium transition-colors hover:bg-muted"
    data-testid="add-to-playlist"
    @click="handleOpen"
  >
    <PlaylistIcon :size="16" />{{ pt('addTo') }}
  </button>
</template>
