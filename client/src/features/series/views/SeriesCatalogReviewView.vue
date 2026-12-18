<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import type { SeriesCatalogReviewItem } from '@bookorbit/types'

import EmptyState from '@/components/EmptyState.vue'
import LoadErrorPanel from '@/components/LoadErrorPanel.vue'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import SeriesCatalogLinkSheet from '../components/SeriesCatalogLinkSheet.vue'
import { useSeriesCatalogReview } from '../composables/useSeriesCatalogReview'

const { t } = useI18n()
const review = useSeriesCatalogReview()

const picking = ref<SeriesCatalogReviewItem | null>(null)
const sheetOpen = ref(false)
const saving = ref(false)
const saveError = ref<string | null>(null)

onMounted(() => {
  void review.load()
})

function handleRetry() {
  void review.load()
}

function handleMore() {
  void review.load(true)
}

function handlePick(item: SeriesCatalogReviewItem) {
  picking.value = item
  saveError.value = null
  sheetOpen.value = true
}

function handleSheetOpen(open: boolean) {
  sheetOpen.value = open
}

async function handleSave(providerSeriesId: string | null) {
  if (!picking.value) return
  saving.value = true
  saveError.value = null
  try {
    await review.pick(picking.value.seriesId, providerSeriesId)
    sheetOpen.value = false
    toast.success(t(providerSeriesId === null ? 'seriesCatalog.savedNotOn' : 'seriesCatalog.saved'))
  } catch {
    saveError.value = t('seriesCatalog.saveFailed')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <section class="flex max-w-3xl flex-col gap-4" aria-labelledby="series-catalog-review-title">
    <h2 id="series-catalog-review-title" class="sr-only">{{ t('seriesCatalog.title') }}</h2>
    <p class="text-sm text-muted-foreground">{{ t('seriesCatalog.intro') }}</p>

    <LoadErrorPanel v-if="review.failed.value && review.items.value.length === 0" :message="t('seriesCatalog.loadFailed')" @retry="handleRetry" />

    <div v-else-if="review.loading.value && review.items.value.length === 0" class="flex flex-col gap-2" data-testid="series-catalog-review-loading">
      <Skeleton v-for="n in 4" :key="n" class="h-14 w-full rounded-xl" />
    </div>

    <EmptyState
      v-else-if="review.items.value.length === 0"
      icon="LibraryBig"
      :title="t('seriesCatalog.emptyTitle')"
      :hint="t('seriesCatalog.emptyBody')"
      data-testid="series-catalog-review-empty"
    />

    <template v-else>
      <ul class="flex flex-col divide-y divide-border rounded-xl border border-border" data-testid="series-catalog-review-list">
        <li v-for="item in review.items.value" :key="item.seriesId" class="flex items-center gap-3 px-4 py-3" data-testid="series-catalog-review-row">
          <div class="min-w-0 flex-1">
            <RouterLink
              :to="{ name: 'series-detail', params: { seriesId: item.seriesId } }"
              class="block truncate text-sm font-medium text-foreground hover:underline"
            >
              {{ item.seriesName }}
            </RouterLink>
            <p class="text-xs text-muted-foreground">{{ t('seriesCatalog.candidates', { count: item.candidates.length }) }}</p>
          </div>
          <Button size="sm" variant="outline" :data-testid="`series-catalog-pick-${item.seriesId}`" @click="handlePick(item)">
            {{ t('seriesCatalog.pick') }}
          </Button>
        </li>
      </ul>
      <Button
        v-if="review.nextAfter.value !== null"
        variant="outline"
        size="sm"
        class="self-start"
        :disabled="review.loading.value"
        @click="handleMore"
      >
        {{ t('seriesCatalog.more') }}
      </Button>
    </template>

    <SeriesCatalogLinkSheet :open="sheetOpen" :item="picking" :busy="saving" :error="saveError" @update:open="handleSheetOpen" @save="handleSave" />
  </section>
</template>
