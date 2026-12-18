<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import { ImageUp, LoaderCircle, Trash2 } from '@lucide/vue'
import { PLAYLIST_LIMIT_PICKS, type GroupRule, type PlaylistDetail, type PlaylistKind, type PlaylistLimitPick } from '@bookorbit/types'
import FormSheet from '@/components/FormSheet.vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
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
const sheetTitle = computed(() => (isNew.value ? (kind.value === 'smart' ? pt('newSmart') : pt('new')) : pt('edit.title')))
const sourceSnapshot = ref('')
const snapshot = computed(() =>
  JSON.stringify([
    name.value,
    description.value,
    color.value,
    targetDate.value,
    pinnedHome.value,
    pinnedSidebar.value,
    filter.value,
    limitCount.value,
    limitMinutes.value,
    limitPick.value,
  ]),
)
const dirty = computed(() => props.open && snapshot.value !== sourceSnapshot.value)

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
    sourceSnapshot.value = snapshot.value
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
      ? {
          kind: 'smart' as const,
          filter: filter.value ?? null,
          limitCount: positive(limitCount.value),
          limitMinutes: positive(limitMinutes.value),
          limitPick: limitPick.value,
        }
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

function setOpen(open: boolean) {
  emit('update:open', open)
}

function pickCover() {
  fileInput.value?.click()
}

function clearColor() {
  color.value = ''
}

function clearTargetDate() {
  targetDate.value = ''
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
  <FormSheet
    :open="open"
    :title="sheetTitle"
    content-class="overflow-y-auto sm:max-w-xl"
    :busy="saving"
    :dirty="dirty"
    :submit-label="isNew ? pt('edit.create') : pt('edit.save')"
    :cancel-label="pt('edit.cancel')"
    submit-test-id="playlist-save"
    :submit-disabled="!name.trim()"
    data-testid="playlist-edit"
    @update:open="setOpen"
    @submit="save"
  >
    <form class="flex-1 space-y-5 px-4 pb-6" @submit.prevent="save">
      <label class="block space-y-1.5">
        <span class="text-xs font-medium uppercase tracking-wider">{{ pt('edit.name') }}</span>
        <Input v-model="name" maxlength="120" :placeholder="pt('namePlaceholder')" data-testid="playlist-name" />
      </label>
      <label class="block space-y-1.5">
        <span class="text-xs font-medium uppercase tracking-wider">{{ pt('edit.description') }}</span>
        <Textarea v-model="description" rows="2" maxlength="4000" />
      </label>

      <div v-if="playlist" class="flex items-center gap-4">
        <PlaylistCover
          :playlist="{ ...playlist, coverMode: coverVersion > 0 ? 'custom' : 'mosaic', coverVersion, color: color || null }"
          class="w-20"
        />
        <div class="flex flex-wrap gap-2">
          <input ref="fileInput" type="file" accept="image/*" class="hidden" @change="upload" />
          <Button type="button" variant="outline" size="sm" :disabled="uploading" @click="pickCover">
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
          <Button v-if="color" type="button" variant="ghost" size="sm" @click="clearColor">{{ pt('edit.clear') }}</Button>
        </span>
      </label>

      <div class="space-y-3 rounded-lg border border-border p-3">
        <p class="text-xs font-medium uppercase tracking-wider">{{ pt('plan.title') }}</p>
        <label class="flex items-center justify-between gap-3 text-sm">
          {{ pt('plan.targetDate') }}
          <span class="flex items-center gap-2">
            <Input v-model="targetDate" type="date" class="h-8 w-auto" data-testid="playlist-target-date" />
            <Button v-if="targetDate" type="button" variant="ghost" size="sm" @click="clearTargetDate">{{ pt('edit.clear') }}</Button>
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
            <Select v-model="limitPick">
              <option v-for="pick in PLAYLIST_LIMIT_PICKS" :key="pick" :value="pick">{{ pt(`smart.pick.${pick}`) }}</option>
            </Select>
          </label>
        </div>
        <p class="text-xs text-muted-foreground">{{ pt('smart.hint') }}</p>
      </div>
    </form>
  </FormSheet>
</template>
