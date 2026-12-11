<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { Loader2 } from '@lucide/vue'
import type { BookRequestMediaKind, ReleaseProfiles, SeriesFollowSummary, Watch, WatchScope } from '@bookorbit/types'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { usePermissions } from '@/features/auth/composables/usePermissions'
import { api } from '@/lib/api'
import { errorMessage } from '@/lib/api-json'
import { followAuthor, followSeries, monitorVolume, stopWatch, updateWatch } from '../api/watches.api'
import { SERIES_CATALOG_MESSAGE_ROOT } from '../i18n'

/**
 * Follow a series, or monitor one volume: which formats, whether a book found at the sources is
 * only announced or also downloaded with the release profile, and the tier that satisfies.
 */
const props = defineProps<{
  open: boolean
  seriesId: number | null
  seriesName: string
  /** Set to follow this author instead of a series. */
  author?: { slug: string; name: string } | null
  /** Set to monitor this one volume instead of following the series. */
  volume: { id: number; title: string } | null
  current: SeriesFollowSummary | null
}>()
const emit = defineEmits<{ close: []; changed: [watch: Watch | null] }>()

const { t } = useI18n()
function st(key: string, params: Record<string, unknown> = {}): string {
  return t(`${SERIES_CATALOG_MESSAGE_ROOT}.${key}`, params)
}
const { hasPermission } = usePermissions()

const formats = ref<BookRequestMediaKind[]>(['ebook', 'audiobook'])
const scope = ref<WatchScope>('alerts')
const includeMissing = ref(false)
const alertBelowWish = ref(false)
const PATIENCE = [7, 14, 30, 60, 90, 180]
const patienceDays = ref<number | null>(null)
const cutoff = ref<Record<BookRequestMediaKind, string>>({ ebook: '', audiobook: '' })
const profiles = ref<ReleaseProfiles | null>(null)
const busy = ref(false)

const title = computed(() => {
  if (props.author) return st('follow.authorTitle', { name: props.author.name })
  return props.volume ? st('follow.monitorTitle', { title: props.volume.title }) : st('follow.title', { series: props.seriesName })
})
const editing = computed(() => !props.volume && props.current !== null)

watch(
  () => props.open,
  async (open) => {
    if (!open) return
    formats.value = props.current?.formats ? [...props.current.formats] : ['ebook', 'audiobook']
    scope.value = props.current?.scope ?? 'alerts'
    includeMissing.value = props.current?.includeMissing ?? false
    alertBelowWish.value = props.current?.alertBelowWish ?? false
    patienceDays.value = props.current?.patienceDays ?? null
    const tiers = props.current?.cutoffTiers ?? {}
    cutoff.value = {
      ebook: tiers.ebook === null || tiers.ebook === undefined ? '' : String(tiers.ebook),
      audiobook: tiers.audiobook === null || tiers.audiobook === undefined ? '' : String(tiers.audiobook),
    }
    if (profiles.value === null && hasPermission('manage_app_settings')) {
      try {
        const response = await api('/api/v1/admin/book-request-automation')
        if (response.ok) profiles.value = ((await response.json()) as { profiles?: ReleaseProfiles }).profiles ?? null
      } catch {
        profiles.value = null
      }
    }
  },
  { immediate: true },
)

function toggleFormat(kind: BookRequestMediaKind) {
  formats.value = formats.value.includes(kind) ? formats.value.filter((entry) => entry !== kind) : [...formats.value, kind]
}

function cutoffTiers() {
  return Object.fromEntries((['ebook', 'audiobook'] as const).map((kind) => [kind, cutoff.value[kind] === '' ? null : Number(cutoff.value[kind])]))
}

async function handleSave() {
  if (formats.value.length === 0) return
  busy.value = true
  try {
    let result: Watch
    if (props.volume && props.seriesId !== null) {
      result = await monitorVolume(props.seriesId, props.volume.id, { formats: formats.value, scope: scope.value, cutoffTiers: cutoffTiers(), alertBelowWish: alertBelowWish.value, patienceDays: patienceDays.value })
    } else if (props.current) {
      result = await updateWatch(props.current.watchId, { formats: formats.value, scope: scope.value, includeMissing: includeMissing.value, alertBelowWish: alertBelowWish.value, cutoffTiers: cutoffTiers(), patienceDays: patienceDays.value })
    } else if (props.author) {
      result = await followAuthor({
        slug: props.author.slug,
        formats: formats.value,
        scope: scope.value,
        alertBelowWish: alertBelowWish.value,
        cutoffTiers: cutoffTiers(),
        patienceDays: patienceDays.value,
      })
      toast.success(st('follow.followed', { series: props.author.name }))
    } else if (props.seriesId !== null) {
      result = await followSeries(props.seriesId, {
        formats: formats.value,
        scope: scope.value,
        includeMissing: includeMissing.value,
        alertBelowWish: alertBelowWish.value,
        cutoffTiers: cutoffTiers(),
        patienceDays: patienceDays.value,
      })
      toast.success(st('follow.followed', { series: props.seriesName }))
    } else {
      return
    }
    emit('changed', result)
    emit('close')
  } catch (reason) {
    toast.error(errorMessage(reason, `${SERIES_CATALOG_MESSAGE_ROOT}.followFailed`))
  } finally {
    busy.value = false
  }
}

async function handleStop() {
  if (!props.current) return
  busy.value = true
  try {
    await stopWatch(props.current.watchId)
    emit('changed', null)
    emit('close')
  } catch (reason) {
    toast.error(errorMessage(reason, `${SERIES_CATALOG_MESSAGE_ROOT}.followFailed`))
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
    <SheetContent side="right" class="w-full gap-0 overflow-y-auto p-0 sm:max-w-md" data-testid="series-follow-dialog">
      <SheetHeader class="border-b border-border p-4">
        <SheetTitle>{{ title }}</SheetTitle>
        <SheetDescription>{{ st('follow.description') }}</SheetDescription>
      </SheetHeader>
      <div class="space-y-5 p-4 text-sm">
        <fieldset class="space-y-2">
          <legend class="font-medium">{{ st('follow.formats') }}</legend>
          <label v-for="kind in ['ebook', 'audiobook'] as const" :key="kind" class="flex items-center gap-2">
            <input type="checkbox" class="size-4 accent-primary" :checked="formats.includes(kind)" :data-testid="`follow-format-${kind}`" @change="toggleFormat(kind)" />
            {{ st(`formats.${kind}`) }}
          </label>
        </fieldset>
        <fieldset class="space-y-2">
          <legend class="font-medium">{{ st('follow.scope') }}</legend>
          <label class="flex items-center gap-2"><input v-model="scope" type="radio" value="alerts" class="accent-primary" />{{ st('follow.scopeAlerts') }}</label>
          <label class="flex items-center gap-2"><input v-model="scope" type="radio" value="download" class="accent-primary" data-testid="follow-scope-download" />{{ st('follow.scopeDownload') }}</label>
        </fieldset>
        <label v-if="!volume && !author" class="flex items-start gap-2">
          <input v-model="includeMissing" type="checkbox" class="mt-0.5 size-4 accent-primary" data-testid="follow-include-missing" />
          {{ st('follow.includeMissing') }}
        </label>
        <div v-if="profiles" class="space-y-2">
          <p class="font-medium">{{ st('follow.cutoff') }}</p>
          <label v-for="kind in formats" :key="kind" class="flex flex-col gap-1">
            <span class="text-xs text-muted-foreground">{{ st(`formats.${kind}`) }}</span>
            <select v-model="cutoff[kind]" class="h-8 rounded-md border border-input bg-background px-2">
              <option value="">{{ st('follow.anyTier') }}</option>
              <option v-for="(tier, index) in profiles[kind]" :key="tier.id" :value="String(index)">{{ st('follow.tier', { n: index + 1, name: tier.name }) }}</option>
            </select>
          </label>
        </div>
        <label v-if="profiles" class="flex flex-col gap-1">
          <span class="font-medium">{{ st('follow.patience') }}</span>
          <select v-model="patienceDays" class="h-8 rounded-md border border-input bg-background px-2" data-testid="follow-patience">
            <option :value="null">{{ st('follow.patienceNever') }}</option>
            <option v-for="days in PATIENCE" :key="days" :value="days">{{ st('follow.patienceDays', { count: days }) }}</option>
          </select>
          <span class="text-xs text-muted-foreground">{{ st('follow.patienceHint') }}</span>
        </label>
        <label class="flex items-start gap-2">
          <input v-model="alertBelowWish" type="checkbox" class="mt-0.5 size-4 accent-primary" />
          {{ st('follow.alertBelowWish') }}
        </label>
        <div class="flex flex-wrap gap-2 pt-2">
          <Button :disabled="busy || formats.length === 0" data-testid="follow-save" @click="handleSave">
            <Loader2 v-if="busy" class="size-4 animate-spin" aria-hidden="true" />
            {{ volume ? st('follow.monitorSave') : editing ? st('follow.update') : st('follow.save') }}
          </Button>
          <Button v-if="editing" variant="outline" :disabled="busy" data-testid="follow-stop" @click="handleStop">{{ st('follow.stop') }}</Button>
        </div>
      </div>
    </SheetContent>
  </Sheet>
</template>
