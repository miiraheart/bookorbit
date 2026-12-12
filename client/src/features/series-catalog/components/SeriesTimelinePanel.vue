<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { toast } from 'vue-sonner'
import { Bell, BellRing, ExternalLink, ListMusic, Loader2, RefreshCw, Wrench } from '@lucide/vue'
import type { BulkRequestAction, SeriesTimeline, SeriesVolumeRow } from '@bookorbit/types'
import { Button } from '@/components/ui/button'
import { usePermissions } from '@/features/auth/composables/usePermissions'
import { useRequestLanguageDefault } from '@/features/book-requests/composables/useRequestDestinationDefault'
import BulkRequestDock from '@/features/bulk-request/components/BulkRequestDock.vue'
import BulkResultSheet from '@/features/bulk-request/components/BulkResultSheet.vue'
import BulkSelectToggle from '@/features/bulk-request/components/BulkSelectToggle.vue'
import { useBulkRequestRun } from '@/features/bulk-request/composables/useBulkRequestRun'
import { useBulkSelection } from '@/features/bulk-request/composables/useBulkSelection'
import { formatRelativeTimeFromNow } from '@/i18n/formatters'
import { errorMessage } from '@/lib/api-json'
import { fetchSeriesTimeline, markVolumesRead, refreshSeries } from '../api/seriesCatalog.api'
import { useSeriesPlaylist } from '../composables/useSeriesPlaylist'
import { SERIES_CATALOG_MESSAGE_ROOT, installSeriesCatalogMessages } from '../i18n'
import { filterVolumes, playlistBooks, volumePayload, type FormatFilter, type VolumeScope } from '../lib/timeline'
import SeriesFixDialog from './SeriesFixDialog.vue'
import SeriesFollowDialog from './SeriesFollowDialog.vue'
import SeriesMatchesDialog from './SeriesMatchesDialog.vue'
import SeriesOrderDialog from './SeriesOrderDialog.vue'
import SeriesPlaylistDialog from './SeriesPlaylistDialog.vue'
import SeriesVolumeRowItem from './SeriesVolumeRow.vue'

installSeriesCatalogMessages()

/**
 * The series as a timeline: every volume, owned or not, with what was read and what is owned in each
 * format; following, fixes, reading orders, and requests for one volume or many.
 */
const props = defineProps<{ seriesId: number }>()

const { t } = useI18n()
function st(key: string, params: Record<string, unknown> = {}): string {
  return t(`${SERIES_CATALOG_MESSAGE_ROOT}.${key}`, params)
}
const route = useRoute()
const router = useRouter()
const { hasPermission } = usePermissions()
const language = useRequestLanguageDefault()
const playlist = useSeriesPlaylist()

const timeline = shallowRef<SeriesTimeline | null>(null)
const loading = ref(true)
const refreshing = ref(false)
const scope = ref<VolumeScope>('main')
const missingOnly = ref(false)
const unreadOnly = ref(false)
const format = ref<FormatFilter>('any')
const order = ref(typeof route.query.order === 'string' ? route.query.order : 'series')
const followOpen = ref(false)
const monitorVolume = ref<{ id: number; title: string } | null>(null)
const fixMode = ref<'series' | 'volume' | 'add' | null>(null)
const fixVolume = ref<SeriesVolumeRow | null>(null)
const matchesOpen = ref(false)
const orderOpen = ref(false)
const selection = useBulkSelection()
const single = useBulkRequestRun()
const playlistItems = ref<ReturnType<typeof playlistBooks> | null>(null)

const canRequest = computed(() => hasPermission('book_request_access'))
const canFix = computed(() => hasPermission('manage_metadata_config'))
const rows = computed(() => (timeline.value ? filterVolumes(timeline.value.volumes, { scope: scope.value, missingOnly: missingOnly.value, unreadOnly: unreadOnly.value, format: format.value }) : []))
const payloadOf = (row: SeriesVolumeRow) => volumePayload(row, timeline.value!, language.resolveLanguage(null))
const pageItems = computed(() => rows.value.filter((row) => row.id > 0).map(payloadOf))
const customOrder = computed(() => timeline.value?.orders.find((entry) => entry.key === order.value && entry.custom) ?? null)

async function load(quiet = false) {
  if (!quiet) loading.value = true
  try {
    timeline.value = await fetchSeriesTimeline(props.seriesId, order.value)
  } catch (reason) {
    if (!quiet) toast.error(errorMessage(reason, `${SERIES_CATALOG_MESSAGE_ROOT}.loadFailed`))
  } finally {
    loading.value = false
  }
}

async function handleRefresh() {
  refreshing.value = true
  try {
    const result = await refreshSeries(props.seriesId)
    toast.message(result.linked ? st('timeline.refreshed', { ...result }) : st('timeline.notLinked'))
    await load(true)
  } catch (reason) {
    toast.error(errorMessage(reason, `${SERIES_CATALOG_MESSAGE_ROOT}.refreshFailed`))
  } finally {
    refreshing.value = false
  }
}

function handleOrder(event: Event) {
  order.value = (event.target as HTMLSelectElement).value
  void router.replace({ query: { ...route.query, order: order.value === 'series' ? undefined : order.value } })
}

function handleRequest(row: SeriesVolumeRow, action: BulkRequestAction) {
  void single.send(action, [payloadOf(row)])
}

async function handleRead(volumeIds: number[], read: boolean) {
  try {
    await markVolumesRead(props.seriesId, volumeIds, read)
    await load(true)
  } catch (reason) {
    toast.error(errorMessage(reason, `${SERIES_CATALOG_MESSAGE_ROOT}.saveFailed`))
  }
}

function handleReadUpTo(row: SeriesVolumeRow) {
  const list = timeline.value?.volumes ?? []
  const upTo = list.slice(0, list.indexOf(row) + 1).filter((entry) => entry.id > 0 && entry.read !== 'read' && !entry.hidden)
  void handleRead(
    upTo.map((entry) => entry.id),
    true,
  )
}

function handleMonitor(row: SeriesVolumeRow) {
  monitorVolume.value = { id: row.id, title: row.title }
  followOpen.value = true
}

function handleMonitorUpcoming() {
  monitorVolume.value = null
  followOpen.value = true
}

function handleFix(row: SeriesVolumeRow | null, mode: 'series' | 'volume' | 'add') {
  fixVolume.value = row
  fixMode.value = mode
}

function handleAddToPlaylist(row?: SeriesVolumeRow) {
  if (!timeline.value) return
  const bookId = row ? (row.ebook.bookId ?? row.audiobook.bookId ?? row.bookIds[0] ?? null) : null
  playlistItems.value = row
    ? { bookIds: bookId !== null ? [bookId] : [], wanted: [] }
    : playlistBooks(timeline.value.volumes, timeline.value.nextVolumeId, timeline.value.authors[0] ?? null)
}

function handleFollowChanged() {
  void load(true)
}

function handleClose() {
  followOpen.value = false
  monitorVolume.value = null
}

watch(
  () => props.seriesId,
  () => void load(),
)
watch(order, () => void load(true))
onMounted(() => {
  void language.load()
  void playlist.load()
  void load()
  if (route.query.follow === '1') followOpen.value = true
})
</script>

<template>
  <section class="space-y-3" data-testid="series-timeline">
    <p v-if="loading" class="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 class="size-4 animate-spin" aria-hidden="true" /></p>
    <template v-else-if="timeline">
      <header class="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 class="text-base font-semibold">{{ st('timeline.title') }}</h2>
        <span class="text-sm text-muted-foreground" data-testid="series-timeline-counts">{{ st('timeline.counts', { ...timeline.progress }) }}</span>
        <span v-if="timeline.isCompleted !== null" class="rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground">
          {{ timeline.isCompleted ? st('timeline.ended') : st('timeline.ongoing') }}
        </span>
        <span class="text-xs text-muted-foreground">
          {{ timeline.lastCheckedAt ? st('timeline.lastChecked', { time: formatRelativeTimeFromNow(timeline.lastCheckedAt) }) : st('timeline.neverChecked') }}
        </span>
        <span class="flex-1" />
        <a v-if="timeline.hardcoverUrl" :href="timeline.hardcoverUrl" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
          <ExternalLink class="size-3.5" aria-hidden="true" />{{ st('timeline.hardcover') }}
        </a>
        <Button v-if="canFix" variant="ghost" size="sm" :disabled="refreshing" data-testid="series-refresh" @click="handleRefresh">
          <RefreshCw class="size-4" :class="refreshing ? 'animate-spin' : ''" aria-hidden="true" />{{ st('timeline.refresh') }}
        </Button>
        <Button v-if="canFix" variant="ghost" size="sm" data-testid="series-fix" @click="handleFix(null, 'series')">
          <Wrench class="size-4" aria-hidden="true" />{{ st('timeline.fix') }}
        </Button>
        <Button :variant="timeline.follow ? 'outline' : 'default'" size="sm" data-testid="series-follow" @click="followOpen = true">
          <component :is="timeline.follow ? BellRing : Bell" class="size-4" aria-hidden="true" />
          {{ timeline.follow ? st('timeline.following') : st('timeline.follow') }}
        </Button>
      </header>

      <div class="flex flex-wrap items-center gap-2 text-sm">
        <div class="flex gap-1 rounded-full border p-0.5" role="group">
          <button
            v-for="entry in ['main', 'all'] as const"
            :key="entry"
            type="button"
            class="h-7 rounded-full px-3 text-xs font-medium"
            :class="scope === entry ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'"
            :aria-pressed="scope === entry"
            @click="scope = entry"
          >
            {{ st(`timeline.filters.${entry}`) }}
          </button>
        </div>
        <label class="flex items-center gap-1.5 text-xs"><input v-model="missingOnly" type="checkbox" class="accent-primary" data-testid="series-filter-missing" />{{ st('timeline.filters.missing') }}</label>
        <label class="flex items-center gap-1.5 text-xs"><input v-model="unreadOnly" type="checkbox" class="accent-primary" />{{ st('timeline.filters.unread') }}</label>
        <select v-model="format" class="h-7 rounded-md border border-input bg-background px-2 text-xs" :aria-label="st('timeline.filters.format')">
          <option value="any">{{ st('timeline.filters.any') }}</option>
          <option value="ebook">{{ st('formats.ebook') }}</option>
          <option value="audiobook">{{ st('formats.audiobook') }}</option>
        </select>
        <select :value="order" class="h-7 rounded-md border border-input bg-background px-2 text-xs" :aria-label="st('timeline.order')" @change="handleOrder">
          <option v-for="entry in timeline.orders" :key="entry.key" :value="entry.key">{{ entry.custom ? entry.name : st(`timeline.orders.${entry.name}`) }}</option>
        </select>
        <Button variant="ghost" size="sm" class="h-7 text-xs" @click="orderOpen = true">{{ st('timeline.editOrder') }}</Button>
        <button v-if="canFix && timeline.pendingMatches > 0" type="button" class="text-xs font-medium text-warning hover:underline" @click="matchesOpen = true">
          {{ st('timeline.pending', { count: timeline.pendingMatches }) }}
        </button>
        <span class="flex-1" />
        <Button v-if="playlist.available.value && canRequest" variant="ghost" size="sm" class="h-7 text-xs" data-testid="series-playlist" @click="handleAddToPlaylist()">
          <ListMusic class="size-4" aria-hidden="true" />{{ st('timeline.bulk.addToPlaylist') }}
        </Button>
        <Button v-if="canRequest" variant="ghost" size="sm" class="h-7 text-xs" @click="handleMonitorUpcoming">{{ st('timeline.bulk.monitorUpcoming') }}</Button>
        <Button v-if="canFix" variant="ghost" size="sm" class="h-7 text-xs" @click="handleFix(null, 'add')">{{ st('fix.addVolume') }}</Button>
        <BulkSelectToggle v-if="canRequest" :selecting="selection.selecting.value" @start="selection.start" @stop="selection.stop" />
      </div>

      <p v-if="rows.length === 0" class="text-sm text-muted-foreground">{{ st('timeline.empty') }}</p>
      <ol v-else class="space-y-2">
        <SeriesVolumeRowItem
          v-for="row in rows"
          :key="row.id"
          :row="row"
          :is-next="row.id === timeline.nextVolumeId"
          :skipped="timeline.skippedVolumeIds.includes(row.id)"
          :selecting="selection.selecting.value"
          :selected="selection.isSelected(`vol-${row.id}`)"
          :can-request="canRequest"
          :can-fix="canFix"
          :can-playlist="playlist.available.value"
          @toggle="selection.toggle(payloadOf(row))"
          @request="handleRequest(row, $event)"
          @monitor="handleMonitor(row)"
          @read="handleRead([row.id], $event)"
          @read-up-to="handleReadUpTo(row)"
          @playlist="handleAddToPlaylist(row)"
          @fix="handleFix(row, 'volume')"
        />
      </ol>

      <BulkRequestDock v-if="canRequest" :selection="selection" :page-items="pageItems" @sent="load(true)" />
      <BulkResultSheet :batch="single.batch.value" :open="single.open.value" @close="single.close" />
      <SeriesFollowDialog
        :open="followOpen"
        :series-id="seriesId"
        :series-name="timeline.name"
        :volume="monitorVolume"
        :current="monitorVolume ? null : timeline.follow"
        @close="handleClose"
        @changed="handleFollowChanged"
      />
      <SeriesFixDialog v-if="fixMode" :open="fixMode !== null" :timeline="timeline" :volume="fixVolume" :mode="fixMode" @close="fixMode = null" @saved="load(true)" />
      <SeriesPlaylistDialog
        v-if="playlistItems"
        :open="playlistItems !== null"
        :series-name="timeline.name"
        :playlists="playlist.playlists.value"
        :book-ids="playlistItems.bookIds"
        :wanted="playlistItems.wanted"
        :add="playlist.add"
        @close="playlistItems = null"
      />
      <SeriesMatchesDialog :open="matchesOpen" :series-id="seriesId" @close="matchesOpen = false" @changed="load(true)" />
      <SeriesOrderDialog
        :open="orderOpen"
        :series-id="seriesId"
        :volumes="timeline.volumes"
        :order-id="customOrder ? Number(customOrder.key.slice('custom:'.length)) : null"
        :order-name="customOrder?.name ?? null"
        @close="orderOpen = false"
        @saved="order = $event"
      />
    </template>
  </section>
</template>
