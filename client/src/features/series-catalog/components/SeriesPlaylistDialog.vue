<script setup lang="ts">
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { errorMessage } from '@/lib/api-json'
import type { PlaylistChoice, WantedPlaylistBook } from '../composables/useSeriesPlaylist'
import { SERIES_CATALOG_MESSAGE_ROOT } from '../i18n'

/** Which playlist a series (or one volume) goes into: one she has, or a new one named after the series. */
const props = defineProps<{
  open: boolean
  seriesName: string
  playlists: PlaylistChoice[]
  bookIds: number[]
  wanted: WantedPlaylistBook[]
  add: (target: { id: number } | { name: string }, bookIds: number[], wanted: WantedPlaylistBook[]) => Promise<PlaylistChoice>
}>()
const emit = defineEmits<{ close: [] }>()

const { t } = useI18n()
function st(key: string, params: Record<string, unknown> = {}): string {
  return t(`${SERIES_CATALOG_MESSAGE_ROOT}.${key}`, params)
}
const target = ref<string>('new')
const name = ref('')
const busy = ref(false)

watch(
  () => props.open,
  (open) => {
    if (!open) return
    target.value = 'new'
    name.value = props.seriesName
  },
  { immediate: true },
)

async function handleAdd() {
  busy.value = true
  try {
    const playlist = await props.add(target.value === 'new' ? { name: name.value.trim() || props.seriesName } : { id: Number(target.value) }, props.bookIds, props.wanted)
    toast.success(st('timeline.bulk.addedToPlaylist', { count: props.bookIds.length + props.wanted.length, name: playlist.name }))
    emit('close')
  } catch (reason) {
    toast.error(errorMessage(reason, `${SERIES_CATALOG_MESSAGE_ROOT}.playlistFailed`))
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Sheet :open="open" @update:open="!$event && emit('close')">
    <SheetContent side="right" class="w-full gap-0 p-0 sm:max-w-sm" data-testid="series-playlist-dialog">
      <SheetHeader class="border-b border-border p-4">
        <SheetTitle>{{ st('timeline.bulk.addToPlaylist') }}</SheetTitle>
        <SheetDescription>{{ st('playlist.summary', { owned: bookIds.length, wanted: wanted.length }) }}</SheetDescription>
      </SheetHeader>
      <form class="space-y-3 p-4 text-sm" @submit.prevent="handleAdd">
        <label class="block space-y-1">
          <span class="font-medium">{{ st('playlist.target') }}</span>
          <select v-model="target" class="h-8 w-full rounded-md border border-input bg-background px-2">
            <option value="new">{{ st('playlist.new') }}</option>
            <option v-for="playlist in playlists" :key="playlist.id" :value="String(playlist.id)">{{ playlist.name }}</option>
          </select>
        </label>
        <label v-if="target === 'new'" class="block space-y-1">
          <span class="font-medium">{{ st('playlist.name') }}</span>
          <input v-model="name" maxlength="120" class="h-8 w-full rounded-md border border-input bg-background px-2" />
        </label>
        <Button type="submit" :disabled="busy || (bookIds.length === 0 && wanted.length === 0)" data-testid="series-playlist-add">{{ st('playlist.add') }}</Button>
      </form>
    </SheetContent>
  </Sheet>
</template>
