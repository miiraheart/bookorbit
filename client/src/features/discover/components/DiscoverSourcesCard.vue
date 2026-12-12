<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { ArrowDown, ArrowUp, GripVertical, Loader2, RefreshCw } from '@lucide/vue'
import type { DiscoverSourceKey, DiscoverSourceStatus } from '@bookorbit/types'
import ToggleSwitch from '@/components/ui/ToggleSwitch.vue'
import { errorMessage } from '@/lib/api-json'
import { SECRET_INPUT_ATTRS } from '@/lib/secret-input'
import { formatDate, formatDateTime, formatNumber } from '@/i18n/formatters'
import { fetchDiscoverSources, saveDiscoverSources } from '../api/discover.api'
import { useDiscoverRefresh } from '../composables/useDiscoverRefresh'
import { DISCOVER_MESSAGE_ROOT } from '../i18n'
import DiscoverRefreshProgress from './DiscoverRefreshProgress.vue'
import DiscoverSourceTools from './DiscoverSourceTools.vue'

/**
 * Settings > Discover, for an admin: the sources Discover reads, each on or off, in priority order, with how it
 * fared lately, a "Refresh this source" button, and where the last or current refresh stands.
 */
const { t } = useI18n()
const dt = (key: string, params: Record<string, unknown> = {}) => t(`${DISCOVER_MESSAGE_ROOT}.${key}`, params)

const sources = ref<DiscoverSourceStatus[]>([])
const saving = ref(false)

async function load(): Promise<void> {
  sources.value = await fetchDiscoverSources()
}

onMounted(() => void load().catch((reason: unknown) => toast.error(errorMessage(reason, `${DISCOVER_MESSAGE_ROOT}.sources.failed`))))

const refresh = useDiscoverRefresh(() => null, load)

function refreshable(source: DiscoverSourceStatus): boolean {
  return source.enabled && source.available && !source.needsKey
}

function handleRefresh(source: DiscoverSourceStatus): void {
  void refresh.start(source.key)
}

const googleKey = ref('')

async function save(next: DiscoverSourceStatus[], key?: string, proxies?: Partial<Record<DiscoverSourceKey, string>>): Promise<void> {
  saving.value = true
  try {
    sources.value = await saveDiscoverSources({
      order: next.map((source) => source.key),
      disabled: next.filter((source) => !source.enabled).map((source) => source.key),
      ...(key === undefined ? {} : { googleBooksKey: key }),
      ...(proxies ? { proxies } : {}),
    })
    if (key !== undefined) googleKey.value = ''
  } catch (reason) {
    toast.error(errorMessage(reason, `${DISCOVER_MESSAGE_ROOT}.sources.failed`))
  } finally {
    saving.value = false
  }
}

function toggle(index: number, enabled: boolean): void {
  void save(sources.value.map((source, at) => (at === index ? { ...source, enabled } : source)))
}

function moveTo(from: number, to: number): void {
  if (from === to || to < 0 || to >= sources.value.length) return
  const next = sources.value.filter((_, at) => at !== from)
  next.splice(to, 0, sources.value[from] as DiscoverSourceStatus)
  void save(next)
}

function move(index: number, by: -1 | 1): void {
  moveTo(index, index + by)
}

/** Drag a source onto another's place; the arrows do the same from the keyboard. */
const dragging = ref<number | null>(null)

function startDrag(index: number): void {
  dragging.value = index
}

function endDrag(): void {
  dragging.value = null
}

function handleDrop(index: number): void {
  if (dragging.value !== null && !saving.value) moveTo(dragging.value, index)
  dragging.value = null
}

function stats(source: DiscoverSourceStatus): string {
  if (!source.available) return dt('sources.notConnected')
  if (source.needsKey) return dt('sources.needsKey')
  const read = source.lastSuccessAt ? dt('sources.lastRead', { date: formatDate(new Date(source.lastSuccessAt)) }) : dt('sources.neverRead')
  return [
    read,
    dt('sources.items', { items: formatNumber(source.items), feeds: source.feeds }),
    dt('sources.requests', { count: source.requestsPerNight }),
  ].join(' · ')
}

function handleSaveGoogleKey() {
  void save(sources.value, googleKey.value)
}

function handleRemoveGoogleKey() {
  void save(sources.value, '')
}

function handleProxy(source: DiscoverSourceStatus, url: string) {
  void save(sources.value, undefined, { [source.key]: url })
}
</script>

<template>
  <section class="settings-card" data-testid="discover-sources">
    <div class="px-4 py-3.5 md:px-5 md:py-4">
      <p class="settings-label">{{ dt('sources.title') }}</p>
      <p class="settings-hint">{{ dt('sources.hint') }}</p>
      <DiscoverRefreshProgress class="mt-1.5" :status="refresh.status" />
    </div>
    <ol class="divide-y divide-border">
      <li
        v-for="(source, index) in sources"
        :key="source.key"
        class="flex items-start gap-3 px-4 py-3 md:px-5"
        :class="dragging === index ? 'opacity-50' : ''"
        draggable="true"
        :data-testid="`discover-source-${source.key}`"
        @dragstart="startDrag(index)"
        @dragend="endDrag"
        @dragover.prevent
        @drop.prevent="handleDrop(index)"
      >
        <GripVertical class="mt-0.5 size-4 shrink-0 cursor-grab text-muted-foreground" :aria-label="dt('sources.drag')" />
        <span class="w-5 shrink-0 pt-0.5 text-xs text-muted-foreground tabular-nums">{{ source.priority }}</span>
        <div class="min-w-0 flex-1">
          <p class="text-sm font-medium">{{ dt(`sources.names.${source.key}`) }}</p>
          <p class="text-xs text-muted-foreground">{{ stats(source) }}</p>
          <p v-if="source.key === 'apple-fr'" class="text-xs text-muted-foreground" data-testid="discover-source-private">
            {{ dt('sources.privateUse') }}
          </p>
          <p v-if="source.slow" class="text-xs text-muted-foreground" data-testid="discover-source-slow">{{ dt('sources.slow') }}</p>
          <p v-if="source.stoppedUntil" class="text-xs text-warning" data-testid="discover-source-stopped">
            {{ dt('sources.stopped', { date: formatDateTime(new Date(source.stoppedUntil)), reason: source.stopReason ?? '' }) }}
          </p>
          <form
            v-if="source.key === 'google-books' && source.needsKey"
            class="mt-1.5 flex gap-2"
            data-testid="discover-google-key"
            @submit.prevent="handleSaveGoogleKey"
          >
            <input
              v-model="googleKey"
              type="text"
              v-bind="SECRET_INPUT_ATTRS"
              class="input-secret h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm"
              :placeholder="dt('sources.keyPlaceholder')"
              :aria-label="dt('sources.keyLabel')"
            />
            <button
              type="submit"
              class="h-8 rounded-md border border-input px-3 text-sm hover:bg-muted disabled:opacity-50"
              :disabled="saving || !googleKey.trim()"
            >
              {{ dt('sources.keySave') }}
            </button>
          </form>
          <p v-else-if="source.key === 'google-books'" class="text-xs text-muted-foreground" data-testid="discover-google-key-set">
            {{ dt('sources.keySet') }}
            <button type="button" class="ml-1 underline hover:text-foreground" :disabled="saving" @click="handleRemoveGoogleKey">
              {{ dt('sources.keyRemove') }}
            </button>
          </p>
          <p v-if="source.lastError" class="text-xs text-destructive" data-testid="discover-source-error">
            {{ dt('sources.lastError', { error: source.lastError }) }}
          </p>
          <DiscoverSourceTools v-if="source.available" :source="source" :saving="saving" @proxy="handleProxy(source, $event)" />
        </div>
        <div class="flex shrink-0 items-center gap-1">
          <button
            v-if="refreshable(source)"
            type="button"
            class="rounded p-1 hover:bg-muted disabled:opacity-40"
            :disabled="refresh.running"
            :title="dt('sources.refreshOne')"
            :aria-label="dt('sources.refreshOne')"
            :data-testid="`discover-source-refresh-${source.key}`"
            @click="handleRefresh(source)"
          >
            <RefreshCw
              class="size-4"
              :class="refresh.status?.running && refresh.status.source === source.key ? 'animate-spin' : ''"
              aria-hidden="true"
            />
          </button>
          <button
            type="button"
            class="rounded p-1 hover:bg-muted disabled:opacity-40"
            :disabled="saving || index === 0"
            :aria-label="dt('sources.up')"
            @click="move(index, -1)"
          >
            <ArrowUp class="size-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            class="rounded p-1 hover:bg-muted disabled:opacity-40"
            :disabled="saving || index === sources.length - 1"
            :aria-label="dt('sources.down')"
            @click="move(index, 1)"
          >
            <ArrowDown class="size-4" aria-hidden="true" />
          </button>
          <ToggleSwitch
            :model-value="source.enabled"
            :disabled="saving || !source.available"
            :aria-label="dt(`sources.names.${source.key}`)"
            @update:model-value="toggle(index, $event)"
          />
        </div>
      </li>
    </ol>
    <p v-if="saving" class="flex items-center gap-1.5 px-4 pb-3 text-xs text-muted-foreground md:px-5">
      <Loader2 class="size-3 animate-spin" aria-hidden="true" />{{ dt('sources.saving') }}
    </p>
  </section>
</template>
