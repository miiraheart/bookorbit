<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { ArrowDown, ArrowUp, Loader2 } from '@lucide/vue'
import { Permission, type DiscoverHiddenEntry, type DiscoverHiddenKind, type DiscoverSourceStatus } from '@bookorbit/types'
import ToggleSwitch from '@/components/ui/ToggleSwitch.vue'
import { usePermissions } from '@/features/auth/composables/usePermissions'
import { errorMessage } from '@/lib/api-json'
import { SECRET_INPUT_ATTRS } from '@/lib/secret-input'
import { formatDate, formatDateTime, formatNumber } from '@/i18n/formatters'
import { fetchDiscoverPreferences, fetchDiscoverSources, saveDiscoverSources } from '../api/discover.api'
import DiscoverSourceFillState from '../components/DiscoverSourceFillState.vue'
import { useDiscoverHidden } from '../composables/useDiscoverHidden'
import { DISCOVER_MESSAGE_ROOT, installDiscoverMessages } from '../i18n'

/**
 * Settings > Discover: the books and authors she hid, to bring back; and, for an admin, the sources
 * Discover reads, each on or off, in priority order, with how it fared lately.
 */
installDiscoverMessages()

const { t } = useI18n()
const dt = (key: string, params: Record<string, unknown> = {}) => t(`${DISCOVER_MESSAGE_ROOT}.${key}`, params)
const { hasPermission } = usePermissions()
const admin = computed(() => hasPermission(Permission.ManageMetadataConfig))
const hidden = useDiscoverHidden()

const sources = ref<DiscoverSourceStatus[]>([])
const hiddenBooks = ref<DiscoverHiddenEntry[]>([])
const hiddenAuthors = ref<DiscoverHiddenEntry[]>([])
const hiddenLists = ref<DiscoverHiddenEntry[]>([])
const loading = ref(true)
const saving = ref(false)

async function loadHidden(): Promise<void> {
  const preferences = await fetchDiscoverPreferences()
  hiddenBooks.value = [...preferences.hiddenBooks].reverse()
  hiddenAuthors.value = [...preferences.hiddenAuthors].reverse()
  hiddenLists.value = [...preferences.hiddenLists].reverse()
}

onMounted(async () => {
  try {
    await Promise.all([loadHidden(), admin.value ? fetchDiscoverSources().then((list) => (sources.value = list)) : null])
  } catch (reason) {
    toast.error(errorMessage(reason, `${DISCOVER_MESSAGE_ROOT}.sources.failed`))
  } finally {
    loading.value = false
  }
})

watch(hidden.version, () => void loadHidden())

/** While a Discover pass reads or waits on a source, the rows look again every 10 s so their state moves on. */
const FILL_POLL_MS = 10_000
const filling = computed(() => sources.value.some((source) => source.fill?.state === 'reading' || source.fill?.state === 'waiting'))
let fillTimer: ReturnType<typeof setTimeout> | null = null
let unmounted = false
function followFill(): void {
  if (unmounted || fillTimer !== null || !filling.value) return
  fillTimer = setTimeout(() => {
    fillTimer = null
    void fetchDiscoverSources()
      .then((list) => (sources.value = list))
      .catch(() => undefined)
      .finally(followFill)
  }, FILL_POLL_MS)
}
watch(filling, followFill)
onUnmounted(() => {
  unmounted = true
  if (fillTimer !== null) clearTimeout(fillTimer)
  fillTimer = null
})

const googleKey = ref('')

async function save(next: DiscoverSourceStatus[], key?: string): Promise<void> {
  saving.value = true
  try {
    sources.value = await saveDiscoverSources({
      order: next.map((source) => source.key),
      disabled: next.filter((source) => !source.enabled).map((source) => source.key),
      ...(key === undefined ? {} : { googleBooksKey: key }),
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

function move(index: number, by: -1 | 1): void {
  const next = sources.value.filter((_, at) => at !== index)
  next.splice(index + by, 0, sources.value[index] as DiscoverSourceStatus)
  void save(next)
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

function entriesOf(kind: DiscoverHiddenKind): DiscoverHiddenEntry[] {
  return { authors: hiddenAuthors, books: hiddenBooks, lists: hiddenLists }[kind].value
}

function unhide(kind: DiscoverHiddenKind, key: string): void {
  void hidden.unhide(kind, key).catch((reason: unknown) => toast.error(errorMessage(reason, `${DISCOVER_MESSAGE_ROOT}.hidden.failed`)))
}

function handleSaveGoogleKey() {
  void save(sources.value, googleKey.value)
}

function handleRemoveGoogleKey() {
  void save(sources.value, '')
}
</script>

<template>
  <div v-if="loading" class="settings-loading-state" data-testid="discover-settings-loading">{{ t('common.loading') }}</div>
  <div v-else class="space-y-5">
    <section v-if="admin" class="settings-card" data-testid="discover-sources">
      <div class="px-4 py-3.5 md:px-5 md:py-4">
        <p class="settings-label">{{ dt('sources.title') }}</p>
        <p class="settings-hint">{{ dt('sources.hint') }}</p>
      </div>
      <ol class="divide-y divide-border">
        <li
          v-for="(source, index) in sources"
          :key="source.key"
          class="flex items-start gap-3 px-4 py-3 md:px-5"
          :data-testid="`discover-source-${source.key}`"
        >
          <span class="w-5 shrink-0 pt-0.5 text-xs text-muted-foreground tabular-nums">{{ source.priority }}</span>
          <div class="min-w-0 flex-1">
            <p class="text-sm font-medium">{{ dt(`sources.names.${source.key}`) }}</p>
            <p class="text-xs text-muted-foreground">{{ stats(source) }}</p>
            <DiscoverSourceFillState :fill="source.fill" />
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
          </div>
          <div class="flex shrink-0 items-center gap-1">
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

    <section v-for="kind in ['authors', 'books', 'lists'] as const" :key="kind" class="settings-card" :data-testid="`discover-hidden-${kind}`">
      <div class="px-4 py-3.5 md:px-5 md:py-4">
        <p class="settings-label">{{ dt(`hidden.${kind}Title`) }}</p>
        <p class="settings-hint">{{ dt(`hidden.${kind}Hint`) }}</p>
      </div>
      <p v-if="entriesOf(kind).length === 0" class="px-4 pb-4 text-sm text-muted-foreground md:px-5">{{ dt('hidden.none') }}</p>
      <ul v-else class="divide-y divide-border">
        <li v-for="entry in entriesOf(kind)" :key="entry.key" class="flex items-center gap-3 px-4 py-2.5 md:px-5" data-testid="discover-hidden-entry">
          <div class="min-w-0 flex-1">
            <p class="truncate text-sm">{{ entry.label }}</p>
            <p class="text-xs text-muted-foreground">{{ dt('hidden.since', { date: formatDate(new Date(entry.hiddenAt)) }) }}</p>
          </div>
          <button
            type="button"
            class="h-8 shrink-0 rounded-md border border-input px-3 text-sm hover:bg-muted"
            data-testid="discover-unhide"
            @click="unhide(kind, entry.key)"
          >
            {{ dt('hidden.unhide') }}
          </button>
        </li>
      </ul>
    </section>
  </div>
</template>
