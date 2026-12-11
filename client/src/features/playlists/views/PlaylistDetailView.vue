<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useLocalStorage } from '@vueuse/core'
import { toast } from 'vue-sonner'
import { CheckSquare, LayoutGrid, List, Play, Plus, Sparkles } from '@lucide/vue'
import { PLAYLIST_ITEM_SORTS, type PlaylistItemSort } from '@bookorbit/types'
import { Button } from '@/components/ui/button'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import { useDraggableList } from '@/features/dashboard/composables/useDraggableList'
import { useRefreshOnBookChanges } from '@/features/book/composables/useRefreshOnBookChanges'
import { usePermissions } from '@/features/auth/composables/usePermissions'
import PlaylistAddBooks from '../components/PlaylistAddBooks.vue'
import PlaylistDetailHeader from '../components/PlaylistDetailHeader.vue'
import PlaylistEditSheet from '../components/PlaylistEditSheet.vue'
import PlaylistItemGrid from '../components/PlaylistItemGrid.vue'
import PlaylistItemRow from '../components/PlaylistItemRow.vue'
import PlaylistSelectionBar from '../components/PlaylistSelectionBar.vue'
import UpNextExtras from '../components/UpNextExtras.vue'
import { sortItems, usePlaylistDetail, type PlaylistRouteId } from '../composables/usePlaylistDetail'
import { usePlaylistPlayback } from '../composables/usePlaylistPlayback'
import { usePlaylists } from '../composables/usePlaylists'
import { fileFor, readerLocation, resolveFormat } from '../lib/playlist-open'
import { playlistsApi } from '../lib/playlists-api'
import { usePlaylistText } from '../i18n'

defineOptions({ name: 'PlaylistDetailView' })

const pt = usePlaylistText()
const route = useRoute()
const router = useRouter()
const { hasPermission } = usePermissions()
const { refresh: refreshLists } = usePlaylists()
const playback = usePlaylistPlayback()

const id = computed<PlaylistRouteId>(() => (route.name === 'playlists-up-next' ? 'up-next' : Number(route.params.id)))
const detail = usePlaylistDetail(id)
const { playlist, items, loading, missing, selected, editable } = detail

const sort = useLocalStorage<PlaylistItemSort>('bookorbit:playlist:sort', 'manual')
const layout = useLocalStorage<'list' | 'grid'>('bookorbit:playlist:layout', 'list')
const selecting = ref(false)
const adding = ref(false)
const editOpen = ref(false)
const confirmDelete = ref(false)

const shown = computed(() => sortItems(items.value, sort.value))
const canDrag = computed(() => editable.value && sort.value === 'manual' && !selecting.value && layout.value === 'list')
const canRequest = computed(() => hasPermission('book_request_access'))
const nextItem = computed(() => items.value.find((item) => item.book && !item.finished) ?? null)

const { dragOverIndex, onDragStart, onDragOver, onDrop, onDragEnd, moveUp, moveDown } = useDraggableList(items)

watch(id, () => void detail.load(), { immediate: true })
useRefreshOnBookChanges(() => detail.load(true), false)

function reorderWith(change: () => void) {
  const previous = items.value
  change()
  if (items.value !== previous) void detail.persistOrder(previous)
}

function playAll() {
  if (playlist.value) playback.playAll(router, playlist.value, shown.value)
}

function continueNext() {
  const item = nextItem.value
  if (!item?.book) return
  const format = resolveFormat(item.book, item.format)
  const file = format ? fileFor(item.book, format) : null
  if (file) void router.push(readerLocation(item.book.id, file))
}

function exitSelect() {
  selecting.value = false
  selected.value = new Set()
}

async function freeze() {
  if (!playlist.value) return
  try {
    const frozen = await playlistsApi.freeze(playlist.value.id)
    void refreshLists()
    toast.success(pt('smart.frozen', { name: frozen.name }))
    void router.push({ name: 'playlist', params: { id: frozen.id } })
  } catch {
    toast.error(pt('smart.freezeFailed'))
  }
}

async function duplicate() {
  if (!playlist.value) return
  try {
    const copy = await playlistsApi.duplicate(playlist.value.id)
    void refreshLists()
    void router.push({ name: 'playlist', params: { id: copy.id } })
  } catch {
    toast.error(pt('detail.duplicateFailed'))
  }
}

async function remove() {
  if (!playlist.value) return
  try {
    await playlistsApi.remove(playlist.value.id)
    void refreshLists()
    void router.push({ name: 'playlists' })
  } catch {
    toast.error(pt('detail.deleteFailed'))
  } finally {
    confirmDelete.value = false
  }
}
</script>

<template>
  <div class="mx-auto w-full max-w-5xl px-4 py-6 pb-28 sm:px-6">
    <div v-if="loading" class="space-y-3" aria-busy="true">
      <div class="h-40 animate-pulse rounded-xl bg-muted" />
      <div v-for="n in 4" :key="n" class="h-20 animate-pulse rounded-lg bg-muted" />
    </div>

    <p v-else-if="missing || !playlist" class="rounded-lg border border-destructive/40 p-4 text-sm text-destructive">{{ pt('detail.notFound') }}</p>

    <template v-else>
      <PlaylistDetailHeader
        :playlist="playlist"
        :items="items"
        :next-title="nextItem?.book?.title ?? null"
        @play-all="playAll"
        @continue="continueNext"
        @edit="editOpen = true"
        @duplicate="duplicate"
        @freeze="freeze"
        @delete="confirmDelete = true"
      />

      <UpNextExtras
        v-if="detail.isQueue.value"
        :now="detail.now.value"
        :history="detail.history.value"
        @undo="detail.undoFinished"
        @changed="detail.load(true)"
      />

      <div class="mt-6 flex flex-wrap items-center gap-2">
        <Button v-if="editable" variant="outline" size="sm" data-testid="playlist-toggle-add" @click="adding = !adding">
          <Plus class="mr-1 size-4" />{{ pt('detail.addBooks') }}
        </Button>
        <Button v-if="editable" variant="outline" size="sm" :class="selecting ? 'border-primary text-primary' : ''" data-testid="playlist-select" @click="selecting ? exitSelect() : (selecting = true)">
          <CheckSquare class="mr-1 size-4" />{{ selecting ? pt('detail.doneSelecting') : pt('detail.select') }}
        </Button>
        <span v-if="playlist.kind === 'smart'" class="flex items-center gap-1 text-xs text-muted-foreground"><Sparkles class="size-3.5" />{{ pt('smart.liveNote') }}</span>
        <div class="ml-auto flex items-center gap-2">
          <select v-model="sort" class="h-8 rounded-md border border-border bg-background px-2 text-xs" :aria-label="pt('detail.sortLabel')" data-testid="playlist-sort">
            <option v-for="option in PLAYLIST_ITEM_SORTS" :key="option" :value="option">{{ pt(`sort.${option}`) }}</option>
          </select>
          <div class="flex rounded-md border border-border">
            <button class="flex size-8 items-center justify-center" :class="layout === 'list' ? 'bg-muted text-foreground' : 'text-muted-foreground'" :aria-label="pt('detail.listView')" @click="layout = 'list'"><List class="size-4" /></button>
            <button class="flex size-8 items-center justify-center" :class="layout === 'grid' ? 'bg-muted text-foreground' : 'text-muted-foreground'" :aria-label="pt('detail.gridView')" @click="layout = 'grid'"><LayoutGrid class="size-4" /></button>
          </div>
        </div>
      </div>

      <PlaylistAddBooks v-if="adding && editable" class="mt-3" :held-book-ids="detail.heldBookIds.value" @add="detail.addBook" />

      <div v-if="items.length === 0" class="mt-6 flex flex-col items-center gap-2 rounded-lg border border-dashed p-10 text-center">
        <Play class="size-6 text-muted-foreground" />
        <p class="text-sm font-medium">{{ playlist.kind === 'smart' ? pt('smart.empty') : pt('detail.empty') }}</p>
        <p class="text-sm text-muted-foreground">{{ playlist.kind === 'smart' ? pt('smart.emptyHint') : pt('detail.emptyHint') }}</p>
      </div>

      <PlaylistItemGrid
        v-else-if="layout === 'grid'"
        class="mt-4"
        :items="shown"
        :selecting="selecting"
        :selected="selected"
        @toggle-select="detail.toggleSelected"
      />

      <ol v-else class="mt-4 space-y-2">
        <li
          v-for="(item, index) in shown"
          :key="item.id ?? `book-${item.bookId}`"
          :draggable="canDrag"
          @dragstart="canDrag && onDragStart(index)"
          @dragover="canDrag && onDragOver($event, index)"
          @drop="canDrag && reorderWith(() => onDrop(index))"
          @dragend="onDragEnd"
        >
          <PlaylistItemRow
            :item="item"
            :index="index"
            :count="shown.length"
            :editable="editable && sort === 'manual'"
            :selecting="selecting"
            :selected="item.id !== null && selected.has(item.id)"
            :drag-over="dragOverIndex === index"
            :can-request="canRequest"
            :requesting="detail.requesting.value === item.id"
            @move-up="reorderWith(() => moveUp(index))"
            @move-down="reorderWith(() => moveDown(index))"
            @remove="item.id !== null && detail.removeItems([item.id])"
            @toggle-select="detail.toggleSelected(item.id)"
            @update="item.id !== null && detail.updateItem(item.id, $event)"
            @request="detail.requestWanted(item)"
          />
        </li>
      </ol>
    </template>

    <PlaylistSelectionBar
      v-if="selecting && playlist"
      :playlist-id="playlist.id"
      :selected="selected"
      :items="items"
      @remove="detail.removeItems([...selected])"
      @move="(target, copy, name) => detail.moveItems([...selected], target, copy, name)"
      @exit="exitSelect"
    />

    <PlaylistEditSheet v-model:open="editOpen" :playlist="playlist" @saved="detail.changed" />
    <ConfirmDialog
      :open="confirmDelete"
      :title="pt('detail.deleteTitle')"
      :description="pt('detail.deleteBody', { name: playlist?.name ?? '' })"
      :confirm-label="pt('detail.delete')"
      @confirm="remove"
      @cancel="confirmDelete = false"
    />
  </div>
</template>
