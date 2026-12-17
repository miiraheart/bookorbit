<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { ArrowLeft, Sparkles } from '@lucide/vue'
import type { CompanionPositionRequest, CompanionState } from '@bookorbit/types'
import EmptyState from '@/components/EmptyState.vue'
import LoadErrorPanel from '@/components/LoadErrorPanel.vue'
import PageTitleRow from '@/components/page-header/PageTitleRow.vue'
import { Skeleton } from '@/components/ui/skeleton'
import { usePageTitle } from '@/composables/usePageTitle'
import { formatLanguageName, formatPercent } from '@/i18n/formatters'
import CompanionEntityList from '../components/CompanionEntityList.vue'
import CompanionPositionBar from '../components/CompanionPositionBar.vue'
import CompanionStatePanel from '../components/CompanionStatePanel.vue'
import { useCompanionBook } from '../composables/useCompanionBook'
import { useCompanionText } from '../composables/useCompanionText'

/** A book's Constellations: where she is, what happened so far, who mattered, and everyone met. */
const route = useRoute()
const { locale } = useI18n()
const { ct, sectionName } = useCompanionText()
const bookId = computed(() => Number(route.params.bookId))
const book = useCompanionBook(bookId)
const { overview, loading, failed, saving, revision } = book

usePageTitle(() => (overview.value?.title ? `${ct('title')}: ${overview.value.title}` : ct('title')))

const waiting = computed<Exclude<CompanionState, 'ready'> | null>(() => {
  const state = overview.value?.state
  return state && state !== 'ready' ? state : null
})
const ready = computed(() => overview.value?.state === 'ready' && overview.value.cut.kind !== 'none')
const whole = computed(() => overview.value?.cut.kind === 'whole')
const summaries = computed(() =>
  (overview.value?.summaries ?? []).map((summary) => ({
    ...summary,
    title: sectionName(overview.value?.sections ?? [], summary.s),
  })),
)
const metCount = computed(() => Object.values(overview.value?.kinds ?? {}).reduce((sum, count) => sum + (count ?? 0), 0))
const notes = computed(() => {
  const current = overview.value
  if (!current) return []
  const lines = [languageNote.value]
  if (current.coverage !== null && current.coverage < 1) {
    lines.push(ct('states.partial', { percent: formatPercent(current.coverage) }))
  }
  if (current.fromCopy) lines.push(ct('states.fromCopy'))
  return lines.filter((line): line is string => line !== null)
})
const languageNote = computed(() => {
  const language = overview.value?.language
  if (!language || locale.value.toLowerCase().startsWith(language.toLowerCase())) return null
  return ct('states.language', { language: formatLanguageName(language) })
})

function handleSet(request: CompanionPositionRequest) {
  void book.setPosition(request)
}

function handleRetry() {
  void book.load()
}
</script>

<template>
  <div class="flex w-full flex-col gap-4 pt-2 pb-6" data-testid="companion-book-view">
    <PageTitleRow class="shrink-0" :eyebrow="overview?.title ?? ''" :title="ct('title')" :icon="Sparkles">
      <template #actions>
        <RouterLink
          :to="{ name: 'book-detail', params: { bookId }, query: { tab: 'details' } }"
          class="inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          data-testid="companion-back"
        >
          <ArrowLeft class="size-4" aria-hidden="true" /><span class="max-sm:sr-only">{{ ct('back') }}</span>
        </RouterLink>
      </template>
    </PageTitleRow>

    <LoadErrorPanel v-if="failed && !overview" :message="ct('states.loadFailed')" @retry="handleRetry" />

    <div v-else-if="loading && !overview" class="flex flex-col gap-4">
      <Skeleton class="h-20 w-full rounded-xl" />
      <Skeleton class="h-64 w-full rounded-xl" />
    </div>

    <template v-else-if="overview">
      <CompanionStatePanel v-if="waiting" :book-id="bookId" :state="waiting" :can-manage="overview.canManage" />

      <template v-else>
        <CompanionPositionBar
          :cut="overview.cut"
          :pending-jump="overview.pendingJump"
          :sections="overview.sections"
          :saving="saving"
          @set="handleSet"
        />
        <p v-for="note in notes" :key="note" class="text-[12px] text-muted-foreground" data-testid="companion-note">{{ note }}</p>

        <EmptyState
          v-if="!ready"
          icon="Bookmark"
          :title="ct('states.notSet')"
          :hint="ct('states.notSetHint')"
          data-testid="companion-state-not-set"
        />

        <div v-else class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <div class="flex min-w-0 flex-col gap-6">
            <section class="flex flex-col gap-3" data-testid="companion-summaries">
              <div>
                <h2 class="text-base font-semibold tracking-tight">{{ whole ? ct('overview.previously') : ct('overview.storySoFar') }}</h2>
                <p v-if="whole" class="text-[12px] text-muted-foreground">{{ ct('overview.previouslyHint') }}</p>
              </div>
              <p v-if="summaries.length === 0" class="text-sm text-muted-foreground">{{ ct('overview.noSummaries') }}</p>
              <ol v-else class="flex flex-col gap-3">
                <li v-for="(summary, index) in summaries" :key="index" class="rounded-xl border border-border bg-card px-3.5 py-3">
                  <p class="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{{ summary.title }}</p>
                  <p class="mt-1 text-sm leading-relaxed text-foreground">{{ summary.text }}</p>
                </li>
              </ol>
            </section>

            <section class="flex flex-col gap-3">
              <div class="flex items-baseline justify-between gap-3">
                <h2 class="text-base font-semibold tracking-tight">{{ ct('overview.everyone') }}</h2>
                <span class="text-[12px] text-muted-foreground">{{ ct('overview.met', { count: metCount }) }}</span>
              </div>
              <CompanionEntityList :book-id="bookId" :kinds="overview.kinds" :revision="revision" />
            </section>
          </div>

          <aside class="flex min-w-0 flex-col gap-3 lg:order-last" data-testid="companion-mattered">
            <h2 class="text-base font-semibold tracking-tight">{{ whole ? ct('overview.matteredWhole') : ct('overview.mattered') }}</h2>
            <RouterLink
              v-for="person in overview.mattered"
              :key="person.id"
              :to="{ name: 'book-constellation-entity', params: { bookId, entityId: person.id } }"
              class="rounded-xl border border-border bg-card px-3.5 py-3 transition-colors hover:bg-muted"
            >
              <p class="text-sm font-semibold text-foreground">{{ person.name }}</p>
              <p v-if="person.profile ?? person.line" class="mt-1 text-[13px] leading-relaxed text-muted-foreground">
                {{ person.profile ?? person.line }}
              </p>
            </RouterLink>
          </aside>
        </div>
      </template>
    </template>
  </div>
</template>
