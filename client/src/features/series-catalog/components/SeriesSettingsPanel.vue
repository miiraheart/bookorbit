<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { DEFAULT_SERIES_SETTINGS, type SeriesSettings } from '@bookorbit/types'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { errorMessage } from '@/lib/api-json'
import { fetchSeriesSettings, saveSeriesSettings } from '../api/seriesCatalog.api'
import { SERIES_CATALOG_MESSAGE_ROOT } from '../i18n'

/** When a series counts as stalled, and the day and hour of the weekly digest. */
const emit = defineEmits<{ saved: [] }>()
const { t } = useI18n()
function st(key: string, params: Record<string, unknown> = {}): string {
  return t(`${SERIES_CATALOG_MESSAGE_ROOT}.${key}`, params)
}
const MONTHS = [1, 2, 3, 6, 9, 12, 18, 24]
const DAYS_PER_MONTH = 30.5
const open = ref(false)
const busy = ref(false)
const form = ref<SeriesSettings>({ ...DEFAULT_SERIES_SETTINGS })
const months = ref(6)

async function handleOpen() {
  open.value = true
  try {
    form.value = await fetchSeriesSettings()
    months.value = MONTHS.reduce((best, entry) => (Math.abs(entry * DAYS_PER_MONTH - form.value.stalledDays) < Math.abs(best * DAYS_PER_MONTH - form.value.stalledDays) ? entry : best), 6)
  } catch (reason) {
    toast.error(errorMessage(reason, `${SERIES_CATALOG_MESSAGE_ROOT}.loadFailed`))
  }
}

async function handleSave() {
  busy.value = true
  try {
    form.value = await saveSeriesSettings({ ...form.value, stalledDays: Math.round(months.value * DAYS_PER_MONTH) })
    toast.success(st('settings.saved'))
    open.value = false
    emit('saved')
  } catch (reason) {
    toast.error(errorMessage(reason, `${SERIES_CATALOG_MESSAGE_ROOT}.saveFailed`))
  } finally {
    busy.value = false
  }
}

const FIELD = 'h-8 w-full rounded-md border border-input bg-background px-2 text-sm'
</script>

<template>
  <Button variant="ghost" size="sm" data-testid="series-settings-open" @click="handleOpen">{{ st('settings.action') }}</Button>
  <Sheet :open="open" @update:open="open = $event">
    <SheetContent side="right" class="w-full gap-0 p-0 sm:max-w-sm" data-testid="series-settings-sheet">
      <SheetHeader class="border-b border-border p-4">
        <SheetTitle>{{ st('settings.title') }}</SheetTitle>
        <SheetDescription>{{ st('settings.description') }}</SheetDescription>
      </SheetHeader>
      <form class="space-y-4 p-4 text-sm" @submit.prevent="handleSave">
        <label class="block space-y-1">
          <span class="font-medium">{{ st('settings.stalled') }}</span>
          <select v-model.number="months" :class="FIELD" data-testid="series-settings-stalled">
            <option v-for="entry in MONTHS" :key="entry" :value="entry">{{ st('settings.months', { count: entry }) }}</option>
          </select>
        </label>
        <fieldset class="space-y-2">
          <legend class="font-medium">{{ st('settings.digest') }}</legend>
          <label class="flex items-center gap-2"><input v-model="form.digestEnabled" type="checkbox" class="size-4 accent-primary" />{{ st('settings.digestOn') }}</label>
          <div class="grid grid-cols-2 gap-3">
            <label class="block space-y-1">
              <span class="text-xs text-muted-foreground">{{ st('settings.day') }}</span>
              <select v-model.number="form.digestDay" :class="FIELD" :disabled="!form.digestEnabled">
                <option v-for="day in [1, 2, 3, 4, 5, 6, 0]" :key="day" :value="day">{{ st(`settings.days.${day}`) }}</option>
              </select>
            </label>
            <label class="block space-y-1">
              <span class="text-xs text-muted-foreground">{{ st('settings.hour') }}</span>
              <select v-model.number="form.digestHour" :class="FIELD" :disabled="!form.digestEnabled">
                <option v-for="hour in 24" :key="hour" :value="hour - 1">{{ String(hour - 1).padStart(2, '0') }}:00</option>
              </select>
            </label>
          </div>
        </fieldset>
        <label v-if="form.readSync !== null" class="flex items-start gap-2" data-testid="series-settings-read-sync">
          <input v-model="form.readSync" type="checkbox" class="mt-0.5 size-4 accent-primary" />
          <span>
            {{ st('settings.readSync') }}
            <span class="block text-xs text-muted-foreground">{{ st('settings.readSyncHint') }}</span>
          </span>
        </label>
        <Button type="submit" :disabled="busy" data-testid="series-settings-save">{{ st('settings.save') }}</Button>
      </form>
    </SheetContent>
  </Sheet>
</template>
