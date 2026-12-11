<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import { ImageUp, LoaderCircle, Trash2 } from '@lucide/vue'
import { PLAYLIST_LIMIT_PICKS, type GroupRule, type PlaylistDetail, type PlaylistKind, type PlaylistLimitPick } from '@bookorbit/types'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import ToggleSwitch from '@/components/ui/ToggleSwitch.vue'
import BookFilterBuilder from '@/features/book/components/BookFilterBuilder.vue'
import PlaylistCover from './PlaylistCover.vue'
import { PlaylistRequestError, playlistsApi, type PlaylistFields } from '../lib/playlists-api'
import { usePlaylists } from '../composables/usePlaylists'
import { usePlaylistText } from '../i18n'

/** Creates or edits one playlist: details, the reading plan, pins, the cover, and a smart playlist's rules. */
const props = defineProps<{
  open: boolean
  /** Null creates a new playlist of `createKind`. */
  playlist: PlaylistDetail | null
  createKind?: PlaylistKind
}>()

const emit = defineEmits<{ 'update:open': [value: boolean]; saved: [playlist: PlaylistDetail] }>()

const pt = usePlaylistText()
const { refresh } = usePlaylists()

const name = ref('')
const description = ref('')
const color = ref('')
const targetDate = ref('')
const pinnedHome = ref(false)
const pinnedSidebar = ref(false)
const filter = ref<GroupRule | undefined>(undefined)
const limitCount = ref<number | undefined>(undefined)
const limitMinutes = ref<number | undefined>(undefined)
const limitPick = ref<PlaylistLimitPick>('order')
const saving = ref(false)
const uploading = ref(false)
const coverVersion = ref(0)
const fileInput = ref<HTMLInputElement | null>(null)

const kind = computed<PlaylistKind>(() => props.playlist?.kind ?? props.createKind ?? 'manual')
const isNew = computed(() => props.playlist === null)

watch(
  () => props.open,
  (open) => {
    if (!open) return
    const source = props.playlist
    name.value = source?.name ?? ''
    description.value = source?.description ?? ''
    color.value = source?.color ?? ''
    targetDate.value = source?.targetDate ?? ''
    pinnedHome.value = source?.pinnedHome ?? false
    pinnedSidebar.value = source?.pinnedSidebar ?? false
    filter.value = source?.filter ?? undefined
    limitCount.value = source?.limitCount ?? undefined
    limitMinutes.value = source?.limitMinutes ?? undefined
    limitPick.value = source?.limitPick ?? 'order'
    coverVersion.value = source?.coverVersion ?? 0
  },
  { immediate: true },
)

const positive = (value: number | undefined) => (value && value > 0 ? Math.floor(value) : null)

async function save() {
  if (!name.value.trim() || saving.value) return
  saving.value = true
  const fields: PlaylistFields = {
    name: name.value.trim(),
    description: description.value.trim() || null,
    color: color.value || null,
    targetDate: targetDate.value || null,
    pinnedHome: pinnedHome.value,
    pinnedSidebar: pinnedSidebar.value,
    ...(kind.value === 'smart'
      ? { kind: 'smart' as const, filter: filter.value ?? null, limitCount: positive(limitCount.value), limitMinutes: positive(limitMinutes.value), limitPick: limitPick.value }
      : {}),
  }
  try {
    const saved = props.playlist ? await playlistsApi.update(props.playlist.id, fields) : await playlistsApi.create({ ...fields, name: fields.name! })
    void refresh()
    emit('saved', saved)
    emit('update:open', false)
  } catch (error) {
    toast.error(error instanceof PlaylistRequestError && error.status === 409 ? pt('edit.nameTaken') : pt('edit.saveFailed'))
  } finally {
    saving.value = false
  }
}

async function upload(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (!file || !props.playlist) return
  uploading.value = true
  try {
    coverVersion.value = (await playlistsApi.uploadCover(props.playlist.id, file)).coverVersion
    void refresh()
    emit('saved', { ...props.playlist, coverMode: 'custom', coverVersion: coverVersion.value })
  } catch (error) {
    toast.error(error instanceof Error ? error.message : pt('edit.coverFailed'))
  } finally {
    uploading.value = false
    if (fileInput.value) fileInput.value.value = ''
  }
}

async function removeCover() {
  if (!props.playlist) return
  await playlistsApi.removeCover(props.playlist.id).catch(() => toast.error(pt('edit.coverFailed')))
  coverVersion.value = 0
  void refresh()
  emit('saved', { ...props.playlist, coverMode: 'mosaic', coverVersion: 0 })
}
</script>

<template>
  <Sheet :open="open" @update:open="emit('update:open', $event)">
    <SheetContent side="right" class="w-full overflow-y-auto sm:max-w-xl" data-testid="playlist-edit">
      <SheetHeader>
        <SheetTitle>{{ isNew ? (kind === 'smart' ? pt('newSmart') : pt('new')) : pt('edit.title') }}</SheetTitle>
      </SheetHeader>

      <form class="space-y-5 px-4 pb-6" @submit.prevent="save">
        <label class="block space-y-1.5">
          <span class="text-xs font-medium uppercase tracking-wider">{{ pt('edit.name') }}</span>
          <Input v-model="name" maxlength="120" :placeholder="pt('namePlaceholder')" data-testid="playlist-name" />
        </label>
        <label class="block space-y-1.5">
          <span class="text-xs font-medium uppercase tracking-wider">{{ pt('edit.description') }}</span>
          <textarea v-model="description" rows="2" maxlength="4000" class="w-full rounded-md border border-border bg-background px-3 py-2 text-sm" />
        </label>

        <div v-if="playlist" class="flex items-center gap-4">
          <PlaylistCover :playlist="{ ...playlist, coverMode: coverVersion > 0 ? 'custom' : 'mosaic', coverVersion, color: color || null }" class="w-20" />
          <div class="flex flex-wrap gap-2">
            <input ref="fileInput" type="file" accept="image/*" class="hidden" @change="upload" />
            <Button type="button" variant="outline" size="sm" :disabled="uploading" @click="fileInput?.click()">
              <LoaderCircle v-if="uploading" class="mr-1 size-4 animate-spin motion-reduce:animate-none" />
              <ImageUp v-else class="mr-1 size-4" />
              {{ pt('edit.uploadCover') }}
            </Button>
            <Button v-if="coverVersion > 0" type="button" variant="ghost" size="sm" @click="removeCover">
              <Trash2 class="mr-1 size-4" />
              {{ pt('edit.removeCover') }}
            </Button>
          </div>
        </div>

        <label class="flex items-center justify-between gap-3">
          <span class="text-sm">{{ pt('edit.color') }}</span>
          <span class="flex items-center gap-2">
            <input v-model="color" type="color" class="h-8 w-10 rounded border border-border bg-transparent" />
            <Button v-if="color" type="button" variant="ghost" size="sm" @click="color = ''">{{ pt('edit.clear') }}</Button>
          </span>
        </label>

        <div class="space-y-3 rounded-lg border border-border p-3">
          <p class="text-xs font-medium uppercase tracking-wider">{{ pt('plan.title') }}</p>
          <label class="flex items-center justify-between gap-3 text-sm">
            {{ pt('plan.targetDate') }}
            <span class="flex items-center gap-2">
              <input v-model="targetDate" type="date" class="h-8 rounded-md border border-border bg-background px-2 text-sm" data-testid="playlist-target-date" />
              <Button v-if="targetDate" type="button" variant="ghost" size="sm" @click="targetDate = ''">{{ pt('edit.clear') }}</Button>
            </span>
          </label>
          <p class="text-xs text-muted-foreground">{{ pt('plan.hint') }}</p>
        </div>

        <div class="space-y-3 rounded-lg border border-border p-3">
          <p class="text-xs font-medium uppercase tracking-wider">{{ pt('edit.pins') }}</p>
          <label class="flex items-center justify-between gap-3 text-sm">{{ pt('edit.pinHome') }}<ToggleSwitch v-model="pinnedHome" /></label>
          <label class="flex items-center justify-between gap-3 text-sm">{{ pt('edit.pinSidebar') }}<ToggleSwitch v-model="pinnedSidebar" /></label>
        </div>

        <div v-if="kind === 'smart'" class="space-y-4 rounded-lg border border-border p-3">
          <p class="text-xs font-medium uppercase tracking-wider">{{ pt('smart.rules') }}</p>
          <BookFilterBuilder v-model="filter" />
          <div class="grid gap-3 sm:grid-cols-3">
            <label class="space-y-1 text-xs">
              {{ pt('smart.limitCount') }}
              <Input v-model.number="limitCount" type="number" min="1" :placeholder="pt('smart.noLimit')" />
            </label>
            <label class="space-y-1 text-xs">
              {{ pt('smart.limitMinutes') }}
              <Input v-model.number="limitMinutes" type="number" min="1" :placeholder="pt('smart.noLimit')" />
            </label>
            <label class="space-y-1 text-xs">
              {{ pt('smart.limitPick') }}
              <select v-model="limitPick" class="h-9 w-full rounded-md border border-border bg-background px-2 text-sm">
                <option v-for="pick in PLAYLIST_LIMIT_PICKS" :key="pick" :value="pick">{{ pt(`smart.pick.${pick}`) }}</option>
              </select>
            </label>
          </div>
          <p class="text-xs text-muted-foreground">{{ pt('smart.hint') }}</p>
        </div>

        <div class="flex justify-end gap-2 border-t border-border pt-4">
          <Button type="button" variant="outline" @click="emit('update:open', false)">{{ pt('edit.cancel') }}</Button>
          <Button type="submit" :disabled="!name.trim() || saving" data-testid="playlist-save">
            <LoaderCircle v-if="saving" class="mr-1 size-4 animate-spin motion-reduce:animate-none" />
            {{ isNew ? pt('edit.create') : pt('edit.save') }}
          </Button>
        </div>
      </form>
    </SheetContent>
  </Sheet>
</template>
