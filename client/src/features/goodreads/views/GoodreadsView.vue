<script setup lang="ts">
import { computed, provide, ref, toRef } from 'vue'
import { BookMarked, RefreshCw } from '@lucide/vue'
import EmptyState from '@/components/EmptyState.vue'
import LoadErrorPanel from '@/components/LoadErrorPanel.vue'
import PageTitleRow from '@/components/page-header/PageTitleRow.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { COVER_ASPECT_RATIO_KEY } from '@/features/book/lib/cover-aspect-ratio'
import type { CoverAspectRatio } from '@bookorbit/types'
import GoodreadsBookDialogs from '../components/GoodreadsBookDialogs.vue'
import GoodreadsGrid from '../components/GoodreadsGrid.vue'
import GoodreadsHeldRequests from '../components/GoodreadsHeldRequests.vue'
import GoodreadsList from '../components/GoodreadsList.vue'
import GoodreadsToolbar from '../components/GoodreadsToolbar.vue'
import ReadAlongPairPanel from '../components/readalong/ReadAlongPairPanel.vue'
import { useGoodreadsLibrary } from '../composables/useGoodreadsLibrary'
import { useGoodreadsPage } from '../composables/useGoodreadsPage'
import { installGoodreadsMessages } from '../i18n'

installGoodreadsMessages()

const page = useGoodreadsPage()
const gt = page.gt
const library = useGoodreadsLibrary({
  books: toRef(page, 'books'),
  rows: toRef(page, 'rows'),
  cardsById: toRef(page, 'cardsById'),
  selectedKeys: toRef(page, 'selectedKeys'),
  reload: () => void page.loadRows(false),
})
provide(COVER_ASPECT_RATIO_KEY, ref<CoverAspectRatio>('2/3'))

const PLACEHOLDER_COUNT = 12
const shelfLoading = computed(() => page.loading && page.rows.length === 0)
const pageLoading = computed(() => !page.overview && !page.overviewError)
const loadingStatus = computed(() => (pageLoading.value || shelfLoading.value ? gt('shelfLoading') : ''))

function handleReadAlongOpen(open: boolean) {
  if (!open) page.openReadAlong(null)
}

function handleReadAlongChanged() {
  void page.loadRows(false)
}

function handleCancelConfirmClose() {
  page.setCancelConfirmOpen(false)
}
</script>

<template>
  <div class="flex w-full flex-col gap-4 pt-2 pb-4">
    <PageTitleRow class="shrink-0" :eyebrow="gt('eyebrow')" :title="gt('title')" :icon="BookMarked">
      <template #actions>
        <div class="flex shrink-0 items-center gap-3">
          <span class="text-xs text-muted-foreground" :class="{ 'max-sm:hidden': !page.syncPending }" data-testid="goodreads-sync-label">{{
            page.syncPending ?? page.syncLabel
          }}</span>
          <Button variant="outline" size="sm" :disabled="page.syncing || !!page.syncPending" data-testid="goodreads-sync" @click="page.handleSync">
            <RefreshCw class="size-3.5" :class="{ 'animate-spin': page.syncing || page.syncPending }" aria-hidden="true" />
            <span class="max-sm:hidden">{{ gt('syncNow') }}</span>
          </Button>
        </div>
      </template>
    </PageTitleRow>

    <GoodreadsHeldRequests
      :held="page.heldRequests"
      :busy="page.requestingKey !== null"
      @request-anyway="page.handleHeldAnyway"
      @dismiss="page.dismissHeld"
    />

    <LoadErrorPanel
      v-if="page.overviewError && !page.overview"
      class="rounded-xl border border-border bg-card"
      :message="gt('loadFailed')"
      :busy="page.retrying"
      data-testid="goodreads-page-failed"
      @retry="page.handleRetry"
    />

    <GoodreadsToolbar v-else-if="page.overview" :page="page">
      <LoadErrorPanel
        v-if="page.rowsError"
        :message="gt('shelfLoadFailed')"
        :busy="page.retrying"
        data-testid="goodreads-shelf-failed"
        @retry="page.handleRetry"
      />
      <GoodreadsGrid v-else-if="shelfLoading && page.viewMode === 'grid'" :page="page" :library="library" :placeholders="PLACEHOLDER_COUNT" />
      <GoodreadsList v-else-if="shelfLoading" :page="page" :library="library" :placeholders="PLACEHOLDER_COUNT" />
      <EmptyState v-else-if="page.rows.length === 0" :title="page.emptyText" :hint="page.emptyHint" data-testid="goodreads-empty" />
      <GoodreadsGrid v-else-if="page.viewMode === 'grid'" :page="page" :library="library" />
      <GoodreadsList v-else :page="page" :library="library" />

      <div v-if="page.rows.length < page.total" class="border-t border-border p-3 text-center">
        <Button variant="ghost" size="sm" :disabled="page.loading" @click="page.handleMore">{{ gt('more') }}</Button>
      </div>
    </GoodreadsToolbar>

    <section v-else class="flex flex-col gap-3 rounded-xl border border-border bg-card p-3" aria-hidden="true" data-testid="goodreads-page-loading">
      <div class="flex flex-wrap items-center gap-2">
        <Skeleton v-for="n in 3" :key="n" class="h-8 w-28 rounded-full" />
      </div>
      <Skeleton class="h-9 w-full max-w-xl" />
      <GoodreadsGrid v-if="page.viewMode === 'grid'" :page="page" :library="library" :placeholders="PLACEHOLDER_COUNT" />
      <GoodreadsList v-else :page="page" :library="library" :placeholders="PLACEHOLDER_COUNT" />
    </section>

    <p class="sr-only" role="status" data-testid="goodreads-loading-status">{{ loadingStatus }}</p>

    <ConfirmDialog
      :open="page.cancelConfirmOpen"
      :title="gt('cancelTitle', { count: page.bulkCancelIds.length })"
      :description="gt('cancelDescription')"
      :confirm-label="gt('bulkCancel')"
      :busy="page.bulkBusy"
      @confirm="page.handleBulkCancel"
      @cancel="handleCancelConfirmClose"
    />
    <GoodreadsBookDialogs :library="library" />
    <ReadAlongPairPanel
      :open="page.readAlongRow !== null"
      :row="page.readAlongRow"
      :cards="page.readAlongRow ? library.cardsOf(page.readAlongRow) : []"
      @update:open="handleReadAlongOpen"
      @changed="handleReadAlongChanged"
    />
  </div>
</template>
