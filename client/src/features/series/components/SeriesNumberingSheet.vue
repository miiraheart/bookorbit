<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Info } from '@lucide/vue'
import { toast } from 'vue-sonner'
import { SERIES_INDEX_MAX_LENGTH, SERIES_UNNUMBERED_LIMIT, type SeriesIndexSuggestion } from '@bookorbit/types'
import EmptyState from '@/components/EmptyState.vue'
import FormSheet from '@/components/FormSheet.vue'
import LoadErrorPanel from '@/components/LoadErrorPanel.vue'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useSeriesUnnumbered } from '../composables/useSeriesNumbering'
import { suggestionSourcesLabel } from '../lib/series-index-suggestion-label'
import { initialNumberingRows, isRowValueValid, selectedNumberingItems, type SeriesNumberingRow } from '../lib/series-numbering-rows'

const props = defineProps<{
  open: boolean
  seriesId: number
  seriesName: string
}>()

const emit = defineEmits<{ 'update:open': [open: boolean]; saved: [] }>()

const { t } = useI18n()
const unnumbered = useSeriesUnnumbered()
const rows = ref<SeriesNumberingRow[]>([])
const error = ref<string | null>(null)

const offset = ref(0)
const initial = ref(new Map<number, { value: string; checked: boolean }>())

const selected = computed(() => selectedNumberingItems(rows.value))
const dirty = computed(() => rows.value.some((row) => row.checked))
const total = computed(() => unnumbered.result.value?.total ?? 0)
const paged = computed(() => total.value > SERIES_UNNUMBERED_LIMIT)
const hasPrevious = computed(() => offset.value > 0)
const hasNext = computed(() => offset.value + SERIES_UNNUMBERED_LIMIT < total.value)
/** A position typed or a tick changed by hand; the page's own suggestions are not lost by leaving it. */
const changedByHand = computed(() =>
  rows.value.some((row) => {
    const before = initial.value.get(row.bookId)
    return !before || before.value !== row.value || before.checked !== row.checked
  }),
)
const pageRange = computed(() =>
  t('series.numbering.pageRange', { from: offset.value + 1, to: offset.value + rows.value.length, total: total.value }),
)

async function loadPage() {
  error.value = null
  rows.value = []
  if (!(await unnumbered.load(props.seriesId, offset.value))) return
  rows.value = initialNumberingRows(unnumbered.result.value?.items ?? [])
  initial.value = new Map(rows.value.map((row) => [row.bookId, { value: row.value, checked: row.checked }]))
}

async function handleOpened() {
  offset.value = 0
  await loadPage()
}

function handleRetry() {
  void loadPage()
}

function handleNext() {
  offset.value += SERIES_UNNUMBERED_LIMIT
  void loadPage()
}

function handlePrevious() {
  offset.value = Math.max(0, offset.value - SERIES_UNNUMBERED_LIMIT)
  void loadPage()
}

function handleOpenChange(open: boolean) {
  emit('update:open', open)
}

function handleValueInput(row: SeriesNumberingRow, event: Event) {
  row.value = (event.target as HTMLInputElement).value
  row.checked = isRowValueValid(row)
}

function handlePick(row: SeriesNumberingRow, suggestion: SeriesIndexSuggestion) {
  row.value = suggestion.value
  row.checked = true
}

function isPicked(row: SeriesNumberingRow, suggestion: SeriesIndexSuggestion): boolean {
  return row.value.trim() === suggestion.value
}

async function handleSubmit() {
  error.value = null
  try {
    const result = await unnumbered.save(props.seriesId, selected.value)
    const skipped = result.conflicts.length + result.locked.length + result.failed.length
    if (result.updated.length > 0) toast.success(t('series.numbering.saved', { count: result.updated.length }))
    if (skipped > 0) toast.warning(t('series.numbering.skipped', { count: skipped }))
    emit('saved')
    emit('update:open', false)
  } catch {
    error.value = t('series.numbering.saveFailed')
  }
}
</script>

<template>
  <FormSheet
    :open="open"
    :title="t('series.numbering.title')"
    :description="t('series.numbering.description', { series: seriesName })"
    :busy="unnumbered.saving.value"
    :dirty="dirty"
    :error="error"
    :submit-label="t('series.numbering.save', { count: selected.length })"
    :submit-disabled="selected.length === 0 || unnumbered.loading.value"
    submit-test-id="series-numbering-save"
    content-class="sm:max-w-lg"
    data-testid="series-numbering-sheet"
    @update:open="handleOpenChange"
    @opened="handleOpened"
    @submit="handleSubmit"
  >
    <div class="min-h-0 flex-1 overflow-y-auto px-4 py-3">
      <div v-if="unnumbered.loading.value" class="flex flex-col gap-3">
        <Skeleton v-for="n in 4" :key="n" class="h-14 w-full" />
      </div>
      <LoadErrorPanel v-else-if="unnumbered.failed.value" :message="t('series.numbering.loadFailed')" @retry="handleRetry" />
      <EmptyState v-else-if="rows.length === 0" :title="t('series.numbering.empty')" :hint="t('series.numbering.emptyHint')" />
      <ul v-else class="flex flex-col divide-y divide-border">
        <li v-for="row in rows" :key="row.bookId" class="flex items-start gap-3 py-3" data-testid="series-numbering-row">
          <input
            v-model="row.checked"
            type="checkbox"
            class="mt-1 size-4 shrink-0 rounded-xs border-input accent-primary"
            :disabled="!isRowValueValid(row)"
            :aria-label="t('series.numbering.include', { title: row.title ?? t('series.detail.untitled') })"
          />
          <div class="min-w-0 flex-1">
            <p class="truncate text-sm font-medium text-foreground">{{ row.title ?? t('series.detail.untitled') }}</p>
            <p v-if="row.book.singleVolumeName" class="mt-1 flex items-start gap-1.5 text-xs text-muted-foreground">
              <Info class="mt-px size-3.5 shrink-0" aria-hidden="true" />
              {{ t('series.numbering.singleVolumeName') }}
            </p>
            <div class="mt-1.5 flex flex-wrap items-center gap-1.5">
              <input
                :value="row.value"
                type="text"
                inputmode="decimal"
                :maxlength="SERIES_INDEX_MAX_LENGTH"
                placeholder="#"
                class="h-8 w-16 rounded-lg border border-input bg-background px-2 text-sm outline-none transition-shadow focus:ring-1 focus:ring-ring"
                :aria-label="t('series.numbering.positionLabel', { title: row.title ?? t('series.detail.untitled') })"
                @input="handleValueInput(row, $event)"
              />
              <button
                v-for="suggestion in row.book.suggestions"
                :key="suggestion.value"
                type="button"
                class="rounded-full border px-2 py-0.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                :class="
                  isPicked(row, suggestion) ? 'border-primary bg-primary/15 text-primary' : 'border-border text-muted-foreground hover:bg-muted'
                "
                :title="suggestionSourcesLabel(t, suggestion.sources)"
                @click="handlePick(row, suggestion)"
              >
                {{ t('series.numbering.suggestion', { value: suggestion.value, text: suggestion.evidence }) }}
              </button>
              <span v-if="row.book.suggestions.length === 0 && !row.book.singleVolumeName" class="text-xs text-muted-foreground">{{
                t('series.numbering.noSuggestion')
              }}</span>
            </div>
          </div>
        </li>
      </ul>
      <div v-if="paged && !unnumbered.loading.value && !unnumbered.failed.value" class="flex flex-wrap items-center justify-between gap-2 pt-3">
        <span class="text-xs text-muted-foreground">{{ changedByHand ? t('series.numbering.saveBeforePaging') : pageRange }}</span>
        <div class="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            :disabled="!hasPrevious || changedByHand"
            data-testid="series-numbering-previous"
            @click="handlePrevious"
          >
            {{ t('series.numbering.previous') }}
          </Button>
          <Button variant="outline" size="sm" :disabled="!hasNext || changedByHand" data-testid="series-numbering-next" @click="handleNext">
            {{ t('series.numbering.next') }}
          </Button>
        </div>
      </div>
    </div>
  </FormSheet>
</template>
