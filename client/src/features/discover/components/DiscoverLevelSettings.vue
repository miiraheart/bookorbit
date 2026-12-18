<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { Loader2, Upload } from '@lucide/vue'
import { CEFR_LEVELS, CEFR_OFFERED_LEVELS, type CefrLevel, type DiscoverLevelImportResult, type DiscoverLevelSettings } from '@bookorbit/types'
import { errorMessage } from '@/lib/api-json'
import { importDiscoverLevels, saveDiscoverLevels } from '../api/discover.api'
import { DISCOVER_MESSAGE_ROOT } from '../i18n'
import DiscoverWordList from './DiscoverWordList.vue'

/**
 * Settings > Discover, "French at my level": the CEFR range and unknown words a page her French tabs offer,
 * and, for an admin, the import of the measuring script's levels file.
 */
const props = defineProps<{ levels: DiscoverLevelSettings; admin: boolean }>()

const { t } = useI18n()
const dt = (key: string, params: Record<string, unknown> = {}) => t(`${DISCOVER_MESSAGE_ROOT}.${key}`, params)

const min = ref<CefrLevel>(props.levels.min)
const max = ref<CefrLevel>(props.levels.max)
const maxUnknown = ref<string | number>(props.levels.maxUnknownPerPage ?? '')
const saving = ref(false)
const importing = ref(false)
const lastImport = ref<DiscoverLevelImportResult | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)

const maxChoices = () => CEFR_OFFERED_LEVELS.filter((level) => CEFR_LEVELS.indexOf(level) >= CEFR_LEVELS.indexOf(min.value))

function handleMin(): void {
  if (CEFR_LEVELS.indexOf(max.value) < CEFR_LEVELS.indexOf(min.value)) max.value = min.value
}

async function save(): Promise<void> {
  const unknown = String(maxUnknown.value).trim() === '' ? null : Number(maxUnknown.value)
  saving.value = true
  try {
    await saveDiscoverLevels({ min: min.value, max: max.value, maxUnknownPerPage: unknown !== null && Number.isFinite(unknown) ? unknown : null })
    toast.success(dt('levels.saved'))
  } catch (reason) {
    toast.error(errorMessage(reason, `${DISCOVER_MESSAGE_ROOT}.levels.failed`))
  } finally {
    saving.value = false
  }
}

async function handleFile(event: Event): Promise<void> {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (!file) return
  importing.value = true
  try {
    lastImport.value = await importDiscoverLevels(JSON.parse(await file.text()))
  } catch (reason) {
    toast.error(errorMessage(reason, `${DISCOVER_MESSAGE_ROOT}.levels.importFailed`))
  } finally {
    importing.value = false
    if (fileInput.value) fileInput.value.value = ''
  }
}

function importSummary(result: DiscoverLevelImportResult): string {
  const summary = dt('levels.imported', {
    matched: result.matchedByPath + result.matchedByTitle,
    received: result.received,
    byPath: result.matchedByPath,
    byTitle: result.matchedByTitle,
    unmatched: result.unmatched,
    skipped: result.skipped,
  })
  return result.unmatchedTitles.length ? `${summary}: ${result.unmatchedTitles.join(', ')}` : summary
}
</script>

<template>
  <section class="settings-card" data-testid="discover-levels-settings">
    <div class="px-4 py-3.5 md:px-5 md:py-4">
      <p class="settings-label">{{ dt('levels.title') }}</p>
      <p class="settings-hint">{{ dt('levels.hint') }}</p>
    </div>
    <div class="flex flex-wrap items-end gap-3 border-t border-border px-4 py-3 md:px-5">
      <label class="flex flex-col gap-1 text-xs text-muted-foreground">
        {{ dt('levels.min') }}
        <select
          v-model="min"
          class="rounded-md border border-border bg-background px-2 py-1 text-sm text-foreground"
          data-testid="discover-levels-min"
          @change="handleMin"
        >
          <option v-for="level in CEFR_OFFERED_LEVELS" :key="level" :value="level">{{ level }}</option>
        </select>
      </label>
      <label class="flex flex-col gap-1 text-xs text-muted-foreground">
        {{ dt('levels.max') }}
        <select
          v-model="max"
          class="rounded-md border border-border bg-background px-2 py-1 text-sm text-foreground"
          data-testid="discover-levels-max"
        >
          <option v-for="level in maxChoices()" :key="level" :value="level">{{ level }}</option>
        </select>
      </label>
      <label class="flex min-w-48 flex-1 flex-col gap-1 text-xs text-muted-foreground">
        {{ dt('levels.maxUnknown') }}
        <input
          v-model="maxUnknown"
          type="number"
          min="0"
          max="500"
          step="0.5"
          class="w-28 rounded-md border border-border bg-background px-2 py-1 text-sm text-foreground"
          data-testid="discover-levels-unknown"
        />
      </label>
      <button
        type="button"
        class="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground disabled:opacity-50"
        :disabled="saving"
        data-testid="discover-levels-save"
        @click="save"
      >
        <Loader2 v-if="saving" class="inline size-3.5 animate-spin" aria-hidden="true" />
        {{ dt('levels.save') }}
      </button>
    </div>
    <div v-if="admin" class="flex flex-col gap-2 border-t border-border px-4 py-3 md:px-5" data-testid="discover-levels-import">
      <p class="text-sm font-medium">{{ dt('levels.importTitle') }}</p>
      <p class="text-xs text-muted-foreground">{{ dt('levels.importHint') }}</p>
      <label class="inline-flex w-fit cursor-pointer items-center gap-2 rounded-md border border-border px-3 py-1.5 text-sm hover:bg-muted">
        <Loader2 v-if="importing" class="size-3.5 animate-spin" aria-hidden="true" />
        <Upload v-else class="size-3.5" aria-hidden="true" />
        {{ dt('levels.importButton') }}
        <input
          ref="fileInput"
          type="file"
          accept="application/json,.json"
          class="sr-only"
          :disabled="importing"
          data-testid="discover-levels-file"
          @change="handleFile"
        />
      </label>
      <p v-if="lastImport" class="text-xs text-muted-foreground" data-testid="discover-levels-result">
        {{ importSummary(lastImport) }}
      </p>
    </div>
    <DiscoverWordList v-if="admin" />
  </section>
</template>
