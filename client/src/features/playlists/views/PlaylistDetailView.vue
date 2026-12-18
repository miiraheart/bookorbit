<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useLocalStorage } from '@vueuse/core'
import { toast } from 'vue-sonner'
import { CheckSquare, LayoutGrid, List, Plus, Sparkles } from '@lucide/vue'
import { PLAYLIST_ITEM_SORTS, type BookCard, type PlaylistFormat, type PlaylistItemSort, type PlaylistItemView } from '@bookorbit/types'
import EmptyState from '@/components/EmptyState.vue'
import EntityNotFound from '@/components/EntityNotFound.vue'
import PageTitleRow from '@/components/page-header/PageTitleRow.vue'
import { Button } from '@/components/ui/button'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import { Select } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { useDraggableList } from '@/features/dashboard/composables/useDraggableList'
import { useRefreshOnBookChanges } from '@/features/book/composables/useRefreshOnBookChanges'
import { usePermissions } from '@/features/auth/composables/usePermissions'
import PlaylistAddBooks from '../components/PlaylistAddBooks.vue'
import PlaylistBookDialogs, { type PlaylistBookAction } from '../components/PlaylistBookDialogs.vue'
import PlaylistDetailHeader from '../components/PlaylistDetailHeader.vue'
import PlaylistEditSheet from '../components/PlaylistEditSheet.vue'
import PlaylistIcon from '../components/PlaylistIcon.vue'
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
const bookDialogs = ref<InstanceType<typeof PlaylistBookDialogs> | null>(null)
const pageTitle = computed(() => (playlist.value?.kind === 'queue' ? pt('upNext.title') : (playlist.value?.name ?? '')))
const kindLabel = computed(() => {
  const kind = playlist.value?.kind
  return kind === 'smart' ? pt('smartBadge') : kind === 'queue' ? pt('queueBadge') : pt('kindManual')
})
const emptyTitle = computed(() => (playlist.value?.kind === 'smart' ? pt('smart.empty') : pt('detail.empty')))
const emptyHint = computed(() => (playlist.value?.kind === 'smart' ? pt('smart.emptyHint') : pt('detail.emptyHint')))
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

function handleToggleSelecting() {
  if (selecting.value) exitSelect()
  else selecting.value = true
}

function handleToggleAdding() {
  adding.value = !adding.value
}

function handleListLayout() {
  layout.value = 'list'
}

function handleGridLayout() {
  layout.value = 'grid'
}

function handleSort(value: string | number) {
  sort.value = String(value) as PlaylistItemSort
}

function openEdit() {
  editOpen.value = true
}

function askDelete() {
  confirmDelete.value = true
}

function cancelDelete() {
  confirmDelete.value = false
}

function reloadQuietly() {
  void detail.load(true)
}

function handleBookAction(book: BookCard, action: PlaylistBookAction) {
  bookDialogs.value?.handle(book, action)
}

function handleDragStart(index: number) {
  if (canDrag.value) onDragStart(index)
}

function handleDragOver(event: DragEvent, index: number) {
  if (canDrag.value) onDragOver(event, index)
}

function handleDrop(index: number) {
  if (canDrag.value) reorderWith(() => onDrop(index))
}

function handleMoveUp(index: number) {
  reorderWith(() => moveUp(index))
}

function handleMoveDown(index: number) {
  reorderWith(() => moveDown(index))
}

function handleRemoveItem(item: PlaylistItemView) {
  if (item.id !== null) void detail.removeItems([item.id])
}

function handleToggleItem(item: PlaylistItemView) {
  detail.toggleSelected(item.id)
}

function handleUpdateItem(item: PlaylistItemView, patch: { note?: string | null; dueDate?: string | null; format?: PlaylistFormat }) {
  if (item.id !== null) void detail.updateItem(item.id, patch)
}

function handleRequestItem(item: PlaylistItemView) {
  void detail.requestWanted(item)
}

function handleRemoveSelected() {
  void detail.removeItems([...selected.value])
}

function handleMoveSelected(target: number, copy: boolean, name: string) {
  void detail.moveItems([...selected.value], target, copy, name)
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
  <div class="mx-auto w-full max-w-5xl space-y-6 px-4 py-6 pb-28 sm:px-6">
    <div v-if="loading" class="space-y-3" aria-busy="true">
      <Skeleton class="h-11 w-64" />
      <Skeleton class="h-40 rounded-xl" />
      <Skeleton v-for="n in 4" :key="n" class="h-20 rounded-lg" />
    </div>

    <EntityNotFound v-else-if="missing || !playlist" :entity="pt('detail.entityName')" />

    <template v-else>
      <PageTitleRow :title="pageTitle" :eyebrow="kindLabel" :icon="PlaylistIcon" heading-test-id="playlist-title" />

      <PlaylistDetailHeader
        :playlist="playlist"
        :items="items"
        :next-title="nextItem?.book?.title ?? null"
        @play-all="playAll"
        @continue="continueNext"
        @edit="openEdit"
        @duplicate="duplicate"
        @freeze="freeze"
        @delete="askDelete"
      />

      <UpNextExtras
        v-if="detail.isQueue.value"
        :now="detail.now.value"
        :history="detail.history.value"
        @undo="detail.undoFinished"
        @changed="reloadQuietly"
      />

      <div class="flex flex-wrap items-center gap-2">
        <Button v-if="editable" variant="outline" size="sm" data-testid="playlist-toggle-add" @click="handleToggleAdding">
          <Plus class="mr-1 size-4" />{{ pt('detail.addBooks') }}
        </Button>
        <Button
          v-if="editable"
          variant="outline"
          size="sm"
          :class="selecting ? 'border-primary text-primary' : ''"
          data-testid="playlist-select"
          @click="handleToggleSelecting"
        >
          <CheckSquare class="mr-1 size-4" />{{ selecting ? pt('detail.doneSelecting') : pt('detail.select') }}
        </Button>
        <span v-if="playlist.kind === 'smart'" class="flex items-center gap-1 text-xs text-muted-foreground"
          ><Sparkles class="size-3.5" />{{ pt('smart.liveNote') }}</span
        >
        <div class="ml-auto flex items-center gap-2">
          <Select
            :model-value="sort"
            class="h-8 w-auto text-xs"
            :aria-label="pt('detail.sortLabel')"
            data-testid="playlist-sort"
            @update:model-value="handleSort"
          >
            <option v-for="option in PLAYLIST_ITEM_SORTS" :key="option" :value="option">{{ pt(`sort.${option}`) }}</option>
          </Select>
          <div class="flex rounded-md border border-border">
            <Button
              variant="ghost"
              size="icon"
              class="size-8 rounded-none"
              :class="layout === 'list' ? 'bg-muted' : 'text-muted-foreground'"
              :aria-label="pt('detail.listView')"
              :aria-pressed="layout === 'list'"
              @click="handleListLayout"
              ><List class="size-4"
            /></Button>
            <Button
              variant="ghost"
              size="icon"
              class="size-8 rounded-none"
              :class="layout === 'grid' ? 'bg-muted' : 'text-muted-foreground'"
              :aria-label="pt('detail.gridView')"
              :aria-pressed="layout === 'grid'"
              @click="handleGridLayout"
              ><LayoutGrid class="size-4"
            /></Button>
          </div>
        </div>
      </div>

      <PlaylistAddBooks v-if="adding && editable" :held-book-ids="detail.heldBookIds.value" @add="detail.addBook" />

      <EmptyState v-if="items.length === 0" icon="ListVideo" :title="emptyTitle" :hint="emptyHint" data-testid="playlist-empty" />

      <PlaylistItemGrid
        v-else-if="layout === 'grid'"
        :items="shown"
        :selecting="selecting"
        :selected="selected"
        @toggle-select="detail.toggleSelected"
        @action="handleBookAction"
      />

      <ol v-else class="space-y-1">
        <li
          v-for="(item, index) in shown"
          :key="item.id ?? `book-${item.bookId}`"
          :draggable="canDrag"
          @dragstart="handleDragStart(index)"
          @dragover="handleDragOver($event, index)"
          @drop="handleDrop(index)"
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
            @move-up="handleMoveUp(index)"
            @move-down="handleMoveDown(index)"
            @remove="handleRemoveItem(item)"
            @toggle-select="handleToggleItem(item)"
            @update="handleUpdateItem(item, $event)"
            @request="handleRequestItem(item)"
            @action="handleBookAction"
          />
        </li>
      </ol>
    </template>

    <PlaylistSelectionBar
      v-if="playlist"
      :visible="selecting"
      :playlist-id="playlist.id"
      :selected="selected"
      @remove="handleRemoveSelected"
      @move="handleMoveSelected"
      @exit="exitSelect"
    />

    <PlaylistBookDialogs ref="bookDialogs" @deleted="reloadQuietly" />
    <PlaylistEditSheet v-model:open="editOpen" :playlist="playlist" @saved="detail.changed" />
    <ConfirmDialog
      :open="confirmDelete"
      :title="pt('detail.deleteTitle')"
      :description="pt('detail.deleteBody', { name: playlist?.name ?? '' })"
      :confirm-label="pt('detail.delete')"
      @confirm="remove"
      @cancel="cancelDelete"
    />
  </div>
</template>
