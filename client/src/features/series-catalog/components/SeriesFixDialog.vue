<script setup lang="ts">
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { SERIES_VOLUME_KINDS, type SeriesTimeline, type SeriesVolumeKind, type SeriesVolumeRow } from '@bookorbit/types'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { errorMessage } from '@/lib/api-json'
import { addSeriesVolume, linkVolumeBook, unlinkVolumeBook, updateSeriesCatalog, updateSeriesVolume } from '../api/seriesCatalog.api'
import { SERIES_CATALOG_MESSAGE_ROOT } from '../i18n'
import SeriesMergeSiblings from './SeriesMergeSiblings.vue'

/**
 * Fixes to a series, each kept through every refresh: the series itself (its Hardcover id, ended,
 * how many books), one volume (place, kind, title, date, hidden, its library books), or a volume
 * the catalogue is missing.
 */
const props = defineProps<{ open: boolean; timeline: SeriesTimeline; volume: SeriesVolumeRow | null; mode: 'series' | 'volume' | 'add' }>()
const emit = defineEmits<{ close: []; saved: [] }>()

const { t } = useI18n()
function st(key: string, params: Record<string, unknown> = {}): string {
  return t(`${SERIES_CATALOG_MESSAGE_ROOT}.${key}`, params)
}

const hardcoverId = ref('')
const ended = ref<'unknown' | 'yes' | 'no'>('unknown')
const total = ref('')
const position = ref('')
const label = ref('')
const kind = ref<SeriesVolumeKind>('main')
const coversFrom = ref('')
const coversTo = ref('')
const name = ref('')
const releaseDate = ref('')
const hidden = ref(false)
const linkBookId = ref('')
const busy = ref(false)

function text(value: number | string | null | undefined): string {
  return value === null || value === undefined ? '' : String(value)
}

function numberOrNull(value: string): number | null {
  return value.trim() === '' ? null : Number(value)
}

watch(
  () => props.open,
  (open) => {
    if (!open) return
    hardcoverId.value = text(props.timeline.hardcoverSeriesId)
    ended.value = props.timeline.isCompleted === null ? 'unknown' : props.timeline.isCompleted ? 'yes' : 'no'
    total.value = text(props.timeline.totalOverride)
    const row = props.mode === 'volume' ? props.volume : null
    position.value = text(row?.position)
    label.value = row?.label ?? ''
    kind.value = row?.kind ?? 'main'
    coversFrom.value = text(row?.coversFrom)
    coversTo.value = text(row?.coversTo)
    name.value = row?.title ?? ''
    releaseDate.value = row?.releaseDate ?? ''
    hidden.value = row?.hidden ?? false
    linkBookId.value = ''
  },
  { immediate: true },
)

async function run(action: () => Promise<unknown>) {
  busy.value = true
  try {
    await action()
    emit('saved')
  } catch (reason) {
    toast.error(errorMessage(reason, `${SERIES_CATALOG_MESSAGE_ROOT}.saveFailed`))
  } finally {
    busy.value = false
  }
}

async function handleSave() {
  await run(async () => {
    if (props.mode === 'series') {
      const nextHardcover = numberOrNull(hardcoverId.value)
      const nextEnded = ended.value === 'unknown' ? null : ended.value === 'yes'
      const nextTotal = numberOrNull(total.value)
      await updateSeriesCatalog(props.timeline.seriesId, {
        ...(nextHardcover !== props.timeline.hardcoverSeriesId ? { hardcoverSeriesId: nextHardcover } : {}),
        ...(nextEnded !== props.timeline.isCompleted ? { isCompleted: nextEnded } : {}),
        ...(nextTotal !== props.timeline.totalOverride ? { totalOverride: nextTotal } : {}),
      })
    } else if (props.mode === 'add') {
      await addSeriesVolume(props.timeline.seriesId, {
        title: name.value.trim(),
        position: numberOrNull(position.value),
        label: label.value.trim() || null,
        kind: kind.value,
        releaseDate: releaseDate.value || null,
      })
    } else if (props.volume) {
      await updateSeriesVolume(props.volume.id, {
        position: numberOrNull(position.value),
        label: label.value.trim() || null,
        kind: kind.value,
        coversFrom: kind.value === 'omnibus' ? numberOrNull(coversFrom.value) : null,
        coversTo: kind.value === 'omnibus' ? numberOrNull(coversTo.value) : null,
        title: name.value.trim() || props.volume.title,
        releaseDate: releaseDate.value || null,
        hidden: hidden.value,
      })
    }
    emit('close')
  })
}

async function handleUnlink(bookId: number) {
  if (props.volume) await run(() => unlinkVolumeBook(props.volume!.id, bookId))
}

async function handleLink() {
  const bookId = Number(linkBookId.value)
  if (!props.volume || !Number.isInteger(bookId) || bookId <= 0) return
  await run(() => linkVolumeBook(props.volume!.id, bookId))
  linkBookId.value = ''
}

function handleOpenChange(open: boolean) {
  if (!open) emit('close')
}

const FIELD = 'h-8 w-full rounded-md border border-input bg-background px-2 text-sm'

function handleMerged() {
  emit('saved')
  emit('close')
}
</script>

<template>
  <Sheet :open="open" @update:open="handleOpenChange">
    <SheetContent side="right" class="w-full gap-0 overflow-y-auto p-0 sm:max-w-md" data-testid="series-fix-dialog">
      <SheetHeader class="border-b border-border p-4">
        <SheetTitle>
          {{
            mode === 'series'
              ? st('fix.seriesTitle', { series: timeline.name })
              : mode === 'add'
                ? st('fix.addVolume')
                : st('fix.volumeTitle', { label: volume?.label ?? '', title: volume?.title ?? '' })
          }}
        </SheetTitle>
        <SheetDescription>{{ st('fix.pinnedNote') }}</SheetDescription>
      </SheetHeader>
      <form class="space-y-4 p-4 text-sm" @submit.prevent="handleSave">
        <template v-if="mode === 'series'">
          <label class="block space-y-1">
            <span class="font-medium">{{ st('fix.hardcoverId') }}</span>
            <input v-model="hardcoverId" inputmode="numeric" :class="FIELD" data-testid="fix-hardcover-id" />
            <span class="block text-xs text-muted-foreground">{{ st('fix.hardcoverHint') }}</span>
          </label>
          <label class="block space-y-1">
            <span class="font-medium">{{ st('fix.ended') }}</span>
            <select v-model="ended" :class="FIELD">
              <option value="unknown">{{ st('fix.endedUnknown') }}</option>
              <option value="yes">{{ st('fix.endedYes') }}</option>
              <option value="no">{{ st('fix.endedNo') }}</option>
            </select>
          </label>
          <label class="block space-y-1">
            <span class="font-medium">{{ st('fix.total') }}</span>
            <input v-model="total" inputmode="numeric" :class="FIELD" />
            <span class="block text-xs text-muted-foreground">{{ st('fix.totalHint') }}</span>
          </label>
        </template>
        <template v-else>
          <label class="block space-y-1">
            <span class="font-medium">{{ st('fix.name') }}</span>
            <input v-model="name" :class="FIELD" required maxlength="500" data-testid="fix-volume-title" />
          </label>
          <div class="grid grid-cols-2 gap-3">
            <label class="block space-y-1">
              <span class="font-medium">{{ st('fix.position') }}</span>
              <input v-model="position" inputmode="decimal" :class="FIELD" data-testid="fix-volume-position" />
            </label>
            <label class="block space-y-1">
              <span class="font-medium">{{ st('fix.label') }}</span>
              <input v-model="label" maxlength="20" :class="FIELD" />
            </label>
          </div>
          <label class="block space-y-1">
            <span class="font-medium">{{ st('fix.kind') }}</span>
            <select v-model="kind" :class="FIELD">
              <option v-for="entry in SERIES_VOLUME_KINDS" :key="entry" :value="entry">{{ st(`fix.kinds.${entry}`) }}</option>
            </select>
          </label>
          <div v-if="kind === 'omnibus' && mode === 'volume'" class="grid grid-cols-2 gap-3">
            <label class="block space-y-1">
              <span class="font-medium">{{ st('fix.coversFrom') }}</span>
              <input v-model="coversFrom" inputmode="decimal" :class="FIELD" />
            </label>
            <label class="block space-y-1">
              <span class="font-medium">{{ st('fix.coversTo') }}</span>
              <input v-model="coversTo" inputmode="decimal" :class="FIELD" />
            </label>
          </div>
          <label class="block space-y-1">
            <span class="font-medium">{{ st('fix.releaseDate') }}</span>
            <input v-model="releaseDate" type="date" :class="FIELD" />
          </label>
          <label v-if="mode === 'volume'" class="flex items-center gap-2">
            <input v-model="hidden" type="checkbox" class="size-4 accent-primary" />{{ st('fix.hide') }}
          </label>
        </template>
        <Button type="submit" :disabled="busy" data-testid="fix-save">{{ st('fix.save') }}</Button>
      </form>
      <SeriesMergeSiblings v-if="mode === 'series' && timeline.siblings.length" :timeline="timeline" @merged="handleMerged" />
      <section v-if="mode === 'volume' && volume" class="space-y-2 border-t border-border p-4 text-sm">
        <p class="font-medium">{{ st('fix.links') }}</p>
        <ul class="space-y-1">
          <li v-for="bookId in volume.bookIds" :key="bookId" class="flex items-center justify-between gap-2">
            <RouterLink :to="{ name: 'book-detail', params: { bookId } }" class="text-primary hover:underline">#{{ bookId }}</RouterLink>
            <Button variant="ghost" size="sm" :disabled="busy" @click="handleUnlink(bookId)">{{ st('fix.unlink') }}</Button>
          </li>
        </ul>
        <form class="flex items-end gap-2" @submit.prevent="handleLink">
          <label class="block flex-1 space-y-1">
            <span class="text-xs text-muted-foreground">{{ st('fix.linkBook') }}</span>
            <input v-model="linkBookId" inputmode="numeric" :class="FIELD" />
          </label>
          <Button type="submit" variant="outline" size="sm" :disabled="busy || !linkBookId">{{ st('fix.link') }}</Button>
        </form>
      </section>
    </SheetContent>
  </Sheet>
</template>
