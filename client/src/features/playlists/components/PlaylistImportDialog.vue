<script setup lang="ts">
import { computed, ref } from 'vue'
import { toast } from 'vue-sonner'
import { CircleAlert, CircleCheck, History, LoaderCircle } from '@lucide/vue'
import { PLAYLIST_IMPORT_FORMATS, type PlaylistDetail, type PlaylistImportFormat, type PlaylistImportRow } from '@bookorbit/types'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { playlistsApi } from '../lib/playlists-api'
import { usePlaylists } from '../composables/usePlaylists'
import { usePlaylistText } from '../i18n'

/** Import a list (CSV, Goodreads export, Kavita CBL), check every match, then create the playlist. */
defineProps<{ open: boolean }>()
const emit = defineEmits<{ 'update:open': [value: boolean]; imported: [playlist: PlaylistDetail] }>()

const pt = usePlaylistText()
const { refresh } = usePlaylists()

type Choice = { bookId: number | null; remember: boolean }

const format = ref<PlaylistImportFormat>('goodreads')
const content = ref('')
const fileName = ref('')
const name = ref('')
const rows = ref<PlaylistImportRow[]>([])
const choices = ref<Record<number, Choice>>({})
const busy = ref(false)
const step = ref<'file' | 'match'>('file')

const matched = computed(() => rows.value.filter((row) => choices.value[row.index]?.bookId !== null).length)

function reset() {
  content.value = ''
  fileName.value = ''
  name.value = ''
  rows.value = []
  choices.value = {}
  step.value = 'file'
}

async function readFile(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (!file) return
  fileName.value = file.name
  content.value = await file.text()
  if (file.name.toLowerCase().endsWith('.cbl')) format.value = 'cbl'
  if (!name.value) name.value = file.name.replace(/\.[^.]+$/, '')
}

async function preview() {
  if (!content.value || busy.value) return
  busy.value = true
  try {
    const result = await playlistsApi.importPreview(format.value, content.value, name.value.trim() || undefined)
    rows.value = result.rows
    name.value = result.name
    choices.value = Object.fromEntries(result.rows.map((row) => [row.index, { bookId: row.bookId, remember: false }]))
    step.value = 'match'
  } catch (error) {
    toast.error(error instanceof Error ? error.message : pt('import.failed'))
  } finally {
    busy.value = false
  }
}

function choose(row: PlaylistImportRow, value: string | number) {
  const bookId = value === '' ? null : Number(value)
  choices.value = { ...choices.value, [row.index]: { bookId, remember: bookId !== null && bookId !== row.bookId } }
}

function setRemember(row: PlaylistImportRow, event: Event) {
  const remember = (event.target as HTMLInputElement).checked
  choices.value = { ...choices.value, [row.index]: { ...choices.value[row.index]!, remember } }
}

function pickFormat(option: PlaylistImportFormat) {
  format.value = option
}

function backToFile() {
  step.value = 'file'
}

function handleOpenChange(value: boolean) {
  setOpen(value)
  if (!value) reset()
}

async function confirm() {
  if (!name.value.trim() || busy.value) return
  busy.value = true
  try {
    const created = await playlistsApi.importConfirm({
      name: name.value.trim(),
      rows: rows.value.map((row) => ({
        title: row.title,
        author: row.author,
        isbn: row.isbn,
        label: row.label,
        sourceKey: row.sourceKey,
        bookId: choices.value[row.index]?.bookId ?? null,
        remember: choices.value[row.index]?.remember ?? false,
      })),
    })
    void refresh()
    toast.success(pt('import.done', { name: created.name, count: matched.value, wanted: rows.value.length - matched.value }))
    emit('imported', created)
    emit('update:open', false)
  } catch (error) {
    toast.error(error instanceof Error ? error.message : pt('import.failed'))
  } finally {
    busy.value = false
  }
}

function setOpen(value: boolean) {
  emit('update:open', value)
}
</script>

<template>
  <Sheet :open="open" @update:open="handleOpenChange">
    <SheetContent side="right" class="w-full overflow-y-auto sm:max-w-2xl" data-testid="playlist-import">
      <SheetHeader>
        <SheetTitle>{{ pt('import.title') }}</SheetTitle>
      </SheetHeader>

      <div v-if="step === 'file'" class="space-y-4 px-4 pb-6">
        <div class="flex flex-wrap gap-2">
          <button
            v-for="option in PLAYLIST_IMPORT_FORMATS"
            :key="option"
            type="button"
            class="rounded-md border px-3 py-1.5 text-sm"
            :class="format === option ? 'border-primary bg-primary/10 text-primary' : 'border-border'"
            @click="pickFormat(option)"
          >
            {{ pt(`import.format.${option}`) }}
          </button>
        </div>
        <p class="text-xs text-muted-foreground">{{ pt(`import.formatHint.${format}`) }}</p>
        <input
          type="file"
          accept=".csv,.cbl,.xml,text/csv,text/xml"
          class="block w-full text-sm"
          data-testid="playlist-import-file"
          @change="readFile"
        />
        <label class="block space-y-1.5">
          <span class="text-xs font-medium uppercase tracking-wider">{{ pt('edit.name') }}</span>
          <Input v-model="name" maxlength="120" :placeholder="pt('namePlaceholder')" />
        </label>
        <div class="flex justify-end">
          <Button :disabled="!content || busy" data-testid="playlist-import-preview" @click="preview">
            <LoaderCircle v-if="busy" class="mr-1 size-4 animate-spin motion-reduce:animate-none" />{{ pt('import.check') }}
          </Button>
        </div>
      </div>

      <div v-else class="space-y-4 px-4 pb-6">
        <p class="text-sm">{{ pt('import.summary', { matched, total: rows.length }) }}</p>
        <p class="text-xs text-muted-foreground">{{ pt('import.wantedHint') }}</p>
        <ol class="divide-y divide-border rounded-lg border border-border">
          <li v-for="row in rows" :key="row.index" class="flex flex-col gap-2 p-2.5 sm:flex-row sm:items-center">
            <span class="flex min-w-0 flex-1 items-start gap-2">
              <CircleCheck v-if="choices[row.index]?.bookId !== null && row.status === 'matched'" class="mt-0.5 size-4 shrink-0 text-primary" />
              <History v-else-if="row.status === 'remembered'" class="mt-0.5 size-4 shrink-0 text-primary" />
              <CircleAlert v-else class="mt-0.5 size-4 shrink-0 text-warning" />
              <span class="min-w-0">
                <span class="block truncate text-sm">{{ row.title }}</span>
                <span v-if="row.author" class="block truncate text-xs text-muted-foreground">{{ row.author }}</span>
              </span>
            </span>
            <span class="flex items-center gap-2">
              <Select
                class="h-8 max-w-[16rem] text-xs"
                :model-value="choices[row.index]?.bookId ?? ''"
                :aria-label="pt('import.matchFor', { title: row.title })"
                @update:model-value="choose(row, $event)"
              >
                <option value="">{{ pt('import.keepWanted') }}</option>
                <option v-for="candidate in row.candidates" :key="candidate.bookId" :value="candidate.bookId">
                  {{ candidate.title }}{{ candidate.authors.length ? ` · ${candidate.authors[0]}` : '' }}
                </option>
              </Select>
              <label v-if="choices[row.index]?.bookId !== null" class="flex items-center gap-1 text-xs text-muted-foreground">
                <input type="checkbox" class="size-4 accent-primary" :checked="choices[row.index]?.remember" @change="setRemember(row, $event)" />
                {{ pt('import.remember') }}
              </label>
            </span>
          </li>
        </ol>
        <label class="block space-y-1.5">
          <span class="text-xs font-medium uppercase tracking-wider">{{ pt('edit.name') }}</span>
          <Input v-model="name" maxlength="120" />
        </label>
        <div class="flex justify-between gap-2">
          <Button variant="outline" @click="backToFile">{{ pt('import.back') }}</Button>
          <Button :disabled="!name.trim() || busy" data-testid="playlist-import-confirm" @click="confirm">
            <LoaderCircle v-if="busy" class="mr-1 size-4 animate-spin motion-reduce:animate-none" />{{ pt('import.create') }}
          </Button>
        </div>
      </div>
    </SheetContent>
  </Sheet>
</template>
