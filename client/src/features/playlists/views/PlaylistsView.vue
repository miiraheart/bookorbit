<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { toast } from 'vue-sonner'
import { FileUp, Pin, Plus, Sparkles } from '@lucide/vue'
import type { PlaylistDetail, PlaylistKind, PlaylistSummary } from '@bookorbit/types'
import EmptyState from '@/components/EmptyState.vue'
import PageTitleRow from '@/components/page-header/PageTitleRow.vue'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useDraggableList } from '@/features/dashboard/composables/useDraggableList'
import PlaylistCover from '../components/PlaylistCover.vue'
import PlaylistEditSheet from '../components/PlaylistEditSheet.vue'
import PlaylistIcon from '../components/PlaylistIcon.vue'
import PlaylistImportDialog from '../components/PlaylistImportDialog.vue'
import UpNextStrip from '../components/UpNextStrip.vue'
import { usePlaylists } from '../composables/usePlaylists'
import { splitLength } from '../lib/playlist-plan'
import { usePlaylistText } from '../i18n'

defineOptions({ name: 'PlaylistsView' })

const pt = usePlaylistText()
const router = useRouter()
const { playlists, loaded, refresh, reorder } = usePlaylists()

const tiles = ref<PlaylistSummary[]>([])
const createKind = ref<PlaylistKind | null>(null)
const importOpen = ref(false)

const { dragOverIndex, onDragStart, onDragOver, onDrop, onDragEnd } = useDraggableList(tiles)

watch(playlists, (next) => (tiles.value = [...next]), { immediate: true })
onMounted(() => void refresh())

function drop(index: number) {
  const previous = tiles.value
  onDrop(index)
  if (tiles.value === previous) return
  reorder(tiles.value.map((tile) => tile.id)).catch(() => {
    tiles.value = previous
    toast.error(pt('detail.reorderFailed'))
  })
}

function opened(playlist: PlaylistDetail) {
  void router.push({ name: 'playlist', params: { id: playlist.id } })
}

function openImport() {
  importOpen.value = true
}

function createSmart() {
  createKind.value = 'smart'
}

function createManual() {
  createKind.value = 'manual'
}

function handleCreateOpen(open: boolean) {
  if (!open) createKind.value = null
}
</script>

<template>
  <div class="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 sm:px-6">
    <PageTitleRow :title="pt('title')" :icon="PlaylistIcon">
      <template #subtitle>{{ pt('subtitle') }}</template>
      <template #actions>
        <Button variant="outline" size="sm" data-testid="playlists-import" @click="openImport"
          ><FileUp class="mr-1 size-4" />{{ pt('import.open') }}</Button
        >
        <Button variant="outline" size="sm" data-testid="playlists-new-smart" @click="createSmart"
          ><Sparkles class="mr-1 size-4" />{{ pt('newSmart') }}</Button
        >
        <Button size="sm" data-testid="playlists-new" @click="createManual"><Plus class="mr-1 size-4" />{{ pt('new') }}</Button>
      </template>
    </PageTitleRow>

    <UpNextStrip />

    <div v-if="!loaded" class="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5" aria-busy="true">
      <Skeleton v-for="n in 5" :key="n" class="aspect-square rounded-lg" />
    </div>

    <EmptyState v-else-if="tiles.length === 0" icon="ListVideo" :title="pt('empty')" :hint="pt('emptyHint')" data-testid="playlists-empty">
      <template #actions>
        <Button size="sm" @click="createManual"><Plus class="mr-1 size-4" />{{ pt('new') }}</Button>
      </template>
    </EmptyState>

    <ol v-else class="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5" data-testid="playlists-grid">
      <li
        v-for="(playlist, index) in tiles"
        :key="playlist.id"
        draggable="true"
        :class="dragOverIndex === index ? 'rounded-lg ring-2 ring-primary/40' : ''"
        @dragstart="onDragStart(index)"
        @dragover="onDragOver($event, index)"
        @drop="drop(index)"
        @dragend="onDragEnd"
      >
        <RouterLink
          :to="{ name: 'playlist', params: { id: playlist.id } }"
          class="group block rounded-lg p-1.5 transition-colors hover:bg-card/70"
          :data-testid="`playlist-tile-${playlist.id}`"
        >
          <PlaylistCover :playlist="playlist" class="w-full shadow-sm transition-transform group-hover:-translate-y-0.5" />
          <p class="mt-2 flex items-center gap-1 truncate text-sm font-medium">
            <Sparkles v-if="playlist.kind === 'smart'" class="size-3.5 shrink-0 text-primary" />
            <span class="truncate">{{ playlist.name }}</span>
            <Pin v-if="playlist.pinnedHome || playlist.pinnedSidebar" class="size-3 shrink-0 text-muted-foreground" />
          </p>
          <p class="truncate text-xs text-muted-foreground">
            {{ pt('bookCount', { count: playlist.itemCount })
            }}<template v-if="playlist.totalSeconds > 0"> · {{ pt('length', splitLength(playlist.totalSeconds)) }}</template>
          </p>
          <div v-if="playlist.itemCount > 0" class="mt-1.5 h-1 overflow-hidden rounded-full bg-muted">
            <div class="h-full rounded-full bg-primary" :style="{ width: `${Math.round((playlist.finishedCount / playlist.itemCount) * 100)}%` }" />
          </div>
        </RouterLink>
      </li>
    </ol>

    <PlaylistEditSheet
      :open="createKind !== null"
      :playlist="null"
      :create-kind="createKind ?? 'manual'"
      @update:open="handleCreateOpen"
      @saved="opened"
    />
    <PlaylistImportDialog v-model:open="importOpen" @imported="opened" />
  </div>
</template>
