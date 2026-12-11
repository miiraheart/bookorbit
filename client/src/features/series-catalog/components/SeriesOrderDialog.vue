<script setup lang="ts">
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { ArrowDown, ArrowUp, GripVertical } from '@lucide/vue'
import type { SeriesVolumeRow } from '@bookorbit/types'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { errorMessage } from '@/lib/api-json'
import { createReadingOrder, deleteReadingOrder, updateReadingOrder } from '../api/seriesCatalog.api'
import { SERIES_CATALOG_MESSAGE_ROOT } from '../i18n'

/** A reading order of her own, by dragging volumes (or with the arrow buttons, for keyboards and phones). */
const props = defineProps<{ open: boolean; seriesId: number; volumes: SeriesVolumeRow[]; orderId: number | null; orderName: string | null }>()
const emit = defineEmits<{ close: []; saved: [key: string] }>()

const { t } = useI18n()
function st(key: string, params: Record<string, unknown> = {}): string {
  return t(`${SERIES_CATALOG_MESSAGE_ROOT}.${key}`, params)
}
const rows = ref<SeriesVolumeRow[]>([])
const name = ref('')
const dragging = ref<number | null>(null)
const busy = ref(false)

watch(
  () => props.open,
  (open) => {
    if (!open) return
    rows.value = props.volumes.filter((row) => row.id > 0)
    name.value = props.orderName ?? st('orderDialog.defaultName')
  },
  { immediate: true },
)

function move(from: number, to: number) {
  if (to < 0 || to >= rows.value.length || from === to) return
  const next = [...rows.value]
  const [item] = next.splice(from, 1)
  next.splice(to, 0, item!)
  rows.value = next
}

function handleDrop(index: number) {
  if (dragging.value !== null) move(dragging.value, index)
  dragging.value = null
}

async function handleSave() {
  busy.value = true
  try {
    const volumeIds = rows.value.map((row) => row.id)
    let id = props.orderId
    if (id === null) id = (await createReadingOrder(props.seriesId, name.value.trim() || st('orderDialog.defaultName'), volumeIds)).id
    else await updateReadingOrder(props.seriesId, id, { name: name.value.trim() || undefined, volumeIds })
    emit('saved', `custom:${id}`)
    emit('close')
  } catch (reason) {
    toast.error(errorMessage(reason, `${SERIES_CATALOG_MESSAGE_ROOT}.saveFailed`))
  } finally {
    busy.value = false
  }
}

async function handleDelete() {
  if (props.orderId === null) return
  busy.value = true
  try {
    await deleteReadingOrder(props.seriesId, props.orderId)
    emit('saved', 'series')
    emit('close')
  } catch (reason) {
    toast.error(errorMessage(reason, `${SERIES_CATALOG_MESSAGE_ROOT}.saveFailed`))
  } finally {
    busy.value = false
  }
}

function handleOpenChange(open: boolean) {
  if (!open) emit('close')
}
</script>

<template>
  <Sheet :open="open" @update:open="handleOpenChange">
    <SheetContent side="right" class="w-full gap-0 overflow-y-auto p-0 sm:max-w-md" data-testid="series-order-dialog">
      <SheetHeader class="border-b border-border p-4">
        <SheetTitle>{{ st('orderDialog.title') }}</SheetTitle>
        <SheetDescription>{{ st('orderDialog.hint') }}</SheetDescription>
      </SheetHeader>
      <div class="space-y-3 p-4 text-sm">
        <label class="block space-y-1">
          <span class="font-medium">{{ st('orderDialog.name') }}</span>
          <input v-model="name" maxlength="80" class="h-8 w-full rounded-md border border-input bg-background px-2" />
        </label>
        <ol class="space-y-1">
          <li
            v-for="(row, index) in rows"
            :key="row.id"
            draggable="true"
            class="flex items-center gap-2 rounded-md border border-border bg-card px-2 py-1.5"
            :class="dragging === index ? 'opacity-50' : ''"
            data-testid="series-order-item"
            @dragstart="dragging = index"
            @dragover.prevent
            @drop="handleDrop(index)"
          >
            <GripVertical class="size-4 shrink-0 cursor-grab text-muted-foreground" aria-hidden="true" />
            <span class="min-w-0 flex-1 truncate">{{ row.label ? `#${row.label} ` : '' }}{{ row.title }}</span>
            <button type="button" class="rounded p-1 hover:bg-muted" :aria-label="st('orderDialog.up', { title: row.title })" @click="move(index, index - 1)">
              <ArrowUp class="size-3.5" aria-hidden="true" />
            </button>
            <button type="button" class="rounded p-1 hover:bg-muted" :aria-label="st('orderDialog.down', { title: row.title })" @click="move(index, index + 1)">
              <ArrowDown class="size-3.5" aria-hidden="true" />
            </button>
          </li>
        </ol>
        <div class="flex gap-2">
          <Button :disabled="busy" data-testid="series-order-save" @click="handleSave">{{ st('orderDialog.save') }}</Button>
          <Button v-if="orderId !== null" variant="outline" :disabled="busy" @click="handleDelete">{{ st('orderDialog.delete') }}</Button>
        </div>
      </div>
    </SheetContent>
  </Sheet>
</template>
