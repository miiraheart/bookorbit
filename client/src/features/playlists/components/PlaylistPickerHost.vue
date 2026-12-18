<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import { Check, LoaderCircle, Plus } from '@lucide/vue'
import type { PlaylistSummary } from '@bookorbit/types'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useVirtualKeyboard } from '@/composables/useVirtualKeyboard'
import PlaylistIcon from './PlaylistIcon.vue'
import PlaylistCover from './PlaylistCover.vue'
import { useAddToPlaylist } from '../composables/useAddToPlaylist'
import { usePlaylists } from '../composables/usePlaylists'
import { usePlaylistText } from '../i18n'

const pt = usePlaylistText()
const { keyboardHeight } = useVirtualKeyboard()
const { pickerSelection, addBooks, addToNew, closePicker } = useAddToPlaylist()
const { manualPlaylists, bookIndex, ensureLoaded, ensureIndex } = usePlaylists()

const filter = ref('')
const newName = ref('')
const busyId = ref<number | 'new' | null>(null)
const changed = ref(false)

const open = computed(() => pickerSelection.value !== null)
const total = computed(() => (pickerSelection.value ? pickerSelection.value.bookIds.length + pickerSelection.value.wanted.length : 0))

watch(open, (isOpen) => {
  if (!isOpen) return
  filter.value = ''
  newName.value = ''
  changed.value = false
  void ensureLoaded()
  void ensureIndex()
})

const visible = computed(() => {
  const query = filter.value.trim().toLowerCase()
  return query ? manualPlaylists.value.filter((playlist) => playlist.name.toLowerCase().includes(query)) : manualPlaylists.value
})

function heldCount(playlist: PlaylistSummary): number {
  const ids = pickerSelection.value?.bookIds ?? []
  return ids.filter((id) => bookIndex.value.books[id]?.includes(playlist.id)).length
}

function stateLabel(playlist: PlaylistSummary): string {
  const held = heldCount(playlist)
  if (total.value > 0 && held === total.value) return total.value === 1 ? pt('picker.inList') : pt('picker.allIn', { total: total.value })
  if (held > 0) return pt('picker.someIn', { held, total: total.value })
  return pt('bookCount', { count: playlist.itemCount })
}

async function add(playlist: PlaylistSummary) {
  const selection = pickerSelection.value
  if (busyId.value !== null || !selection) return
  busyId.value = playlist.id
  try {
    const result = await addBooks(playlist.id, selection.bookIds, undefined, selection.wanted)
    changed.value = true
    toast.success(
      result.skipped > 0 && result.added > 0
        ? pt('picker.addedSome', { added: result.added, skipped: result.skipped, name: playlist.name })
        : result.added > 0
          ? pt('picker.added', { count: result.added, name: playlist.name })
          : pt('picker.nothingNew', { name: playlist.name }),
    )
  } catch {
    toast.error(pt('picker.addFailed'))
  } finally {
    busyId.value = null
  }
}

async function create() {
  const name = newName.value.trim()
  const selection = pickerSelection.value
  if (!name || busyId.value !== null || !selection) return
  busyId.value = 'new'
  try {
    await addToNew(name, selection.bookIds, selection.wanted)
    changed.value = true
    newName.value = ''
    toast.success(pt('picker.created', { name, count: total.value }))
  } catch {
    toast.error(pt('picker.createFailed'))
  } finally {
    busyId.value = null
  }
}

function close() {
  setOpen(false)
}

function setOpen(value: boolean) {
  if (!value) closePicker(changed.value)
}
</script>

<template>
  <Sheet :open="open" @update:open="setOpen">
    <SheetContent
      side="bottom"
      data-testid="playlist-picker"
      class="max-h-[80vh] overflow-y-auto sm:inset-x-auto sm:right-auto sm:left-1/2 sm:-translate-x-1/2 sm:w-full sm:max-w-lg sm:rounded-t-lg"
      :style="keyboardHeight > 0 ? { bottom: `${keyboardHeight}px` } : undefined"
    >
      <SheetHeader>
        <SheetTitle class="flex items-center gap-2">
          <PlaylistIcon :size="16" />
          {{ pt('picker.title') }}
        </SheetTitle>
      </SheetHeader>

      <div class="px-4 pb-4 space-y-4">
        <p class="text-xs text-muted-foreground">{{ pt('picker.selected', { count: total }) }}</p>

        <div class="space-y-2">
          <p class="text-xs font-medium uppercase tracking-wider">{{ pt('picker.newPlaylist') }}</p>
          <div class="flex items-center gap-2">
            <Input v-model="newName" :placeholder="pt('namePlaceholder')" class="flex-1 min-w-0" @keydown.enter="create" />
            <Button :disabled="!newName.trim() || busyId !== null" class="shrink-0" @click="create">
              <LoaderCircle v-if="busyId === 'new'" :size="14" class="animate-spin motion-reduce:animate-none mr-1" />
              <Plus v-else :size="14" class="mr-1" />
              {{ pt('picker.create') }}
            </Button>
          </div>
        </div>

        <div v-if="manualPlaylists.length > 0" class="pt-4 border-t border-border space-y-2">
          <div class="flex items-center justify-between gap-2">
            <p class="text-xs font-medium uppercase tracking-wider">{{ pt('title') }}</p>
            <Input v-if="manualPlaylists.length > 6" v-model="filter" :placeholder="pt('picker.filter')" class="h-8 max-w-[12rem]" />
          </div>
          <ul class="space-y-1">
            <li v-for="playlist in visible" :key="playlist.id">
              <button
                type="button"
                class="w-full flex items-center gap-3 rounded-md px-2 py-1.5 text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                :disabled="busyId !== null"
                :data-testid="`playlist-picker-${playlist.id}`"
                @click="add(playlist)"
              >
                <PlaylistCover :playlist="playlist" class="w-9 shrink-0" />
                <span class="flex-1 min-w-0">
                  <span class="block truncate text-sm">{{ playlist.name }}</span>
                  <span class="block text-xs text-muted-foreground">{{ stateLabel(playlist) }}</span>
                </span>
                <LoaderCircle v-if="busyId === playlist.id" :size="14" class="animate-spin motion-reduce:animate-none" />
                <Check v-else-if="total > 0 && heldCount(playlist) === total" :size="14" class="text-primary" />
                <Plus v-else :size="14" class="text-muted-foreground" />
              </button>
            </li>
          </ul>
        </div>
        <p v-else class="text-center py-4 border-t border-border text-xs text-muted-foreground">{{ pt('picker.empty') }}</p>

        <div class="pt-2 border-t border-border">
          <Button variant="outline" class="w-full" @click="close">{{ pt('picker.done') }}</Button>
        </div>
      </div>
    </SheetContent>
  </Sheet>
</template>
