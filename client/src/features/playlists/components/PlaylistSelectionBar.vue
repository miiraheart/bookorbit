<script setup lang="ts">
import { computed } from 'vue'
import { Copy, FolderInput, Trash2, X } from '@lucide/vue'
import type { PlaylistItemView } from '@bookorbit/types'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { usePlaylists } from '../composables/usePlaylists'
import { usePlaylistText } from '../i18n'

/** The bar a playlist page shows in select mode: remove, move or copy the chosen rows. */
const props = defineProps<{ playlistId: number; selected: Set<number>; items: PlaylistItemView[] }>()
const emit = defineEmits<{ remove: []; move: [targetId: number, copy: boolean, name: string]; exit: [] }>()

const pt = usePlaylistText()
const { manualPlaylists, ensureLoaded } = usePlaylists()
void ensureLoaded()

const targets = computed(() => manualPlaylists.value.filter((playlist) => playlist.id !== props.playlistId))
const count = computed(() => props.selected.size)
</script>

<template>
  <div
    class="fixed inset-x-3 bottom-4 z-40 mx-auto flex max-w-xl items-center gap-2 rounded-xl border border-border bg-popover/90 p-2 shadow-lg backdrop-blur-md"
    data-testid="playlist-selection-bar"
  >
    <span class="px-2 text-sm tabular-nums">{{ pt('detail.selectedCount', { count }) }}</span>
    <div class="ml-auto flex items-center gap-1">
      <DropdownMenu v-for="copy in [false, true]" :key="String(copy)">
        <DropdownMenuTrigger as-child>
          <Button variant="ghost" size="sm" :disabled="count === 0 || targets.length === 0">
            <Copy v-if="copy" class="mr-1 size-4" />
            <FolderInput v-else class="mr-1 size-4" />
            <span class="hidden sm:inline">{{ copy ? pt('detail.copyTo') : pt('detail.moveTo') }}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" class="max-h-72 overflow-y-auto">
          <DropdownMenuLabel>{{ copy ? pt('detail.copyTo') : pt('detail.moveTo') }}</DropdownMenuLabel>
          <DropdownMenuItem v-for="target in targets" :key="target.id" @click="emit('move', target.id, copy, target.name)">{{ target.name }}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Button variant="ghost" size="sm" class="text-destructive" :disabled="count === 0" data-testid="playlist-bulk-remove" @click="emit('remove')">
        <Trash2 class="mr-1 size-4" /><span class="hidden sm:inline">{{ pt('detail.remove') }}</span>
      </Button>
      <Button variant="ghost" size="icon" :aria-label="pt('detail.doneSelecting')" @click="emit('exit')"><X class="size-4" /></Button>
    </div>
  </div>
</template>
