<script setup lang="ts">
import { computed } from 'vue'
import { Copy, FolderInput, Trash2, X } from '@lucide/vue'
import SelectionActionBar from '@/components/SelectionActionBar.vue'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { usePlaylists } from '../composables/usePlaylists'
import { usePlaylistText } from '../i18n'

/** The library's selection bar with a playlist's own actions: move or copy the chosen rows, or remove them. */
const props = defineProps<{ visible: boolean; playlistId: number; selected: Set<number> }>()
const emit = defineEmits<{ remove: []; move: [targetId: number, copy: boolean, name: string]; exit: [] }>()

const pt = usePlaylistText()
const { manualPlaylists, ensureLoaded } = usePlaylists()
void ensureLoaded()

const targets = computed(() => manualPlaylists.value.filter((playlist) => playlist.id !== props.playlistId))
const count = computed(() => props.selected.size)
const canMove = computed(() => count.value > 0 && targets.value.length > 0)

function handleMove(target: { id: number; name: string }, copy: boolean) {
  emit('move', target.id, copy, target.name)
}

function handleRemove() {
  emit('remove')
}

function handleExit() {
  emit('exit')
}
</script>

<template>
  <SelectionActionBar :visible="visible" :count="count" @exit="handleExit">
    <template #content>
      <span
        class="rounded-full bg-primary/10 px-2.5 py-0.5 text-sm font-semibold whitespace-nowrap text-primary tabular-nums"
        data-testid="playlist-selection-count"
        >{{ pt('detail.selectedCount', { count }) }}</span
      >
      <div class="mx-1 h-5 w-px shrink-0 bg-border" />
      <DropdownMenu v-for="copy in [false, true]" :key="String(copy)">
        <DropdownMenuTrigger as-child>
          <Button variant="ghost" size="sm" class="rounded-full" :disabled="!canMove">
            <Copy v-if="copy" class="size-4" />
            <FolderInput v-else class="size-4" />
            <span class="hidden sm:inline">{{ copy ? pt('detail.copyTo') : pt('detail.moveTo') }}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" class="max-h-72 overflow-y-auto">
          <DropdownMenuLabel>{{ copy ? pt('detail.copyTo') : pt('detail.moveTo') }}</DropdownMenuLabel>
          <DropdownMenuItem v-for="target in targets" :key="target.id" @click="handleMove(target, copy)">{{ target.name }}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Button
        variant="ghost"
        size="sm"
        class="rounded-full text-destructive"
        :disabled="count === 0"
        data-testid="playlist-bulk-remove"
        @click="handleRemove"
      >
        <Trash2 class="size-4" /><span class="hidden sm:inline">{{ pt('detail.remove') }}</span>
      </Button>
      <div class="mx-1 h-5 w-px shrink-0 bg-border" />
      <Button
        variant="ghost"
        size="icon"
        class="rounded-full"
        :aria-label="pt('detail.doneSelecting')"
        data-testid="playlist-selection-exit"
        @click="handleExit"
        ><X class="size-4"
      /></Button>
    </template>
  </SelectionActionBar>
</template>
