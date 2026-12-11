<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { toast } from 'vue-sonner'
import { FileUp, Pin, Plus, Sparkles } from '@lucide/vue'
import type { PlaylistDetail, PlaylistKind, PlaylistSummary } from '@bookorbit/types'
import { Button } from '@/components/ui/button'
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
</script>

<template>
  <div class="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 sm:px-6">
    <div class="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 class="flex items-center gap-2 text-xl font-semibold"><PlaylistIcon :size="20" class="text-primary" />{{ pt('title') }}</h1>
        <p class="mt-1 text-sm text-muted-foreground">{{ pt('subtitle') }}</p>
      </div>
      <div class="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" data-testid="playlists-import" @click="importOpen = true"><FileUp class="mr-1 size-4" />{{ pt('import.open') }}</Button>
        <Button variant="outline" size="sm" data-testid="playlists-new-smart" @click="createKind = 'smart'"><Sparkles class="mr-1 size-4" />{{ pt('newSmart') }}</Button>
        <Button size="sm" data-testid="playlists-new" @click="createKind = 'manual'"><Plus class="mr-1 size-4" />{{ pt('new') }}</Button>
      </div>
    </div>

    <UpNextStrip />

    <div v-if="!loaded" class="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5" aria-busy="true">
      <div v-for="n in 5" :key="n" class="aspect-square animate-pulse rounded-lg bg-muted" />
    </div>

    <div v-else-if="tiles.length === 0" class="flex flex-col items-center gap-2 rounded-lg border border-dashed p-10 text-center" data-testid="playlists-empty">
      <PlaylistIcon :size="24" class="text-muted-foreground" />
      <p class="text-sm font-medium">{{ pt('empty') }}</p>
      <p class="text-sm text-muted-foreground">{{ pt('emptyHint') }}</p>
    </div>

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
        <RouterLink :to="{ name: 'playlist', params: { id: playlist.id } }" class="group block rounded-lg p-1.5 transition-colors hover:bg-card/70" :data-testid="`playlist-tile-${playlist.id}`">
          <PlaylistCover :playlist="playlist" class="w-full shadow-sm transition-transform group-hover:-translate-y-0.5" />
          <p class="mt-2 flex items-center gap-1 truncate text-sm font-medium">
            <Sparkles v-if="playlist.kind === 'smart'" class="size-3.5 shrink-0 text-primary" />
            <span class="truncate">{{ playlist.name }}</span>
            <Pin v-if="playlist.pinnedHome || playlist.pinnedSidebar" class="size-3 shrink-0 text-muted-foreground" />
          </p>
          <p class="truncate text-xs text-muted-foreground">
            {{ pt('bookCount', { count: playlist.itemCount }) }}<template v-if="playlist.totalSeconds > 0"> · {{ pt('length', splitLength(playlist.totalSeconds)) }}</template>
          </p>
          <div v-if="playlist.itemCount > 0" class="mt-1.5 h-1 overflow-hidden rounded-full bg-muted">
            <div class="h-full rounded-full bg-primary" :style="{ width: `${Math.round((playlist.finishedCount / playlist.itemCount) * 100)}%` }" />
          </div>
        </RouterLink>
      </li>
    </ol>

    <PlaylistEditSheet :open="createKind !== null" :playlist="null" :create-kind="createKind ?? 'manual'" @update:open="(open) => !open && (createKind = null)" @saved="opened" />
    <PlaylistImportDialog v-model:open="importOpen" @imported="opened" />
  </div>
</template>
