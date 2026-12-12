<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { Permission, type DiscoverHiddenEntry, type DiscoverLevelSettings as LevelSettings } from '@bookorbit/types'
import { usePermissions } from '@/features/auth/composables/usePermissions'
import { errorMessage } from '@/lib/api-json'
import { formatDate } from '@/i18n/formatters'
import { fetchDiscoverPreferences } from '../api/discover.api'
import { useDiscoverHidden, type HiddenKind } from '../composables/useDiscoverHidden'
import { DISCOVER_MESSAGE_ROOT, installDiscoverMessages } from '../i18n'
import DiscoverLevelSettings from '../components/DiscoverLevelSettings.vue'
import DiscoverSourcesCard from '../components/DiscoverSourcesCard.vue'

/**
 * Settings > Discover: her level settings, the books, authors and lists she hid, to bring back; and, for an
 * admin, the sources Discover reads.
 */
installDiscoverMessages()

const { t } = useI18n()
const dt = (key: string, params: Record<string, unknown> = {}) => t(`${DISCOVER_MESSAGE_ROOT}.${key}`, params)
const { hasPermission } = usePermissions()
const admin = computed(() => hasPermission(Permission.ManageMetadataConfig))
const hidden = useDiscoverHidden()

const hiddenBooks = ref<DiscoverHiddenEntry[]>([])
const hiddenAuthors = ref<DiscoverHiddenEntry[]>([])
const hiddenLists = ref<DiscoverHiddenEntry[]>([])
const levels = ref<LevelSettings | null>(null)
const loading = ref(true)

async function loadHidden(): Promise<void> {
  const preferences = await fetchDiscoverPreferences()
  hiddenBooks.value = [...preferences.hiddenBooks].reverse()
  hiddenAuthors.value = [...preferences.hiddenAuthors].reverse()
  hiddenLists.value = [...preferences.hiddenLists].reverse()
  levels.value ??= preferences.levels
}

onMounted(async () => {
  try {
    await loadHidden()
  } catch (reason) {
    toast.error(errorMessage(reason, `${DISCOVER_MESSAGE_ROOT}.hidden.failed`))
  } finally {
    loading.value = false
  }
})

watch(hidden.version, () => void loadHidden())

function entriesOf(kind: HiddenKind): DiscoverHiddenEntry[] {
  return { authors: hiddenAuthors, books: hiddenBooks, lists: hiddenLists }[kind].value
}

function unhide(kind: HiddenKind, key: string): void {
  void hidden.unhide(kind, key).catch((reason: unknown) => toast.error(errorMessage(reason, `${DISCOVER_MESSAGE_ROOT}.hidden.failed`)))
}
</script>

<template>
  <div v-if="loading" class="settings-loading-state" data-testid="discover-settings-loading">{{ t('common.loading') }}</div>
  <div v-else class="space-y-5">
    <DiscoverLevelSettings v-if="levels" :levels="levels" :admin="admin" />
    <DiscoverSourcesCard v-if="admin" />

    <section v-for="kind in (['authors', 'books', 'lists'] as const)" :key="kind" class="settings-card" :data-testid="`discover-hidden-${kind}`">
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
          <button type="button" class="h-8 shrink-0 rounded-md border border-input px-3 text-sm hover:bg-muted" data-testid="discover-unhide" @click="unhide(kind, entry.key)">
            {{ dt('hidden.unhide') }}
          </button>
        </li>
      </ul>
    </section>
  </div>
</template>
