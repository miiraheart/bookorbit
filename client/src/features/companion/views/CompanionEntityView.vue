<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { ArrowLeft, Sparkles } from '@lucide/vue'
import type { CompanionPositionRequest } from '@bookorbit/types'
import EmptyState from '@/components/EmptyState.vue'
import LoadErrorPanel from '@/components/LoadErrorPanel.vue'
import PageTitleRow from '@/components/page-header/PageTitleRow.vue'
import { Skeleton } from '@/components/ui/skeleton'
import { usePageTitle } from '@/composables/usePageTitle'
import CompanionPositionBar from '../components/CompanionPositionBar.vue'
import CompanionRelationList from '../components/CompanionRelationList.vue'
import { useCompanionBook } from '../composables/useCompanionBook'
import { useCompanionEntity } from '../composables/useCompanionEntity'
import { useCompanionText } from '../composables/useCompanionText'

/** One person, place or thing of a book, as far as she has read: who they are now, their ties, how they changed. */
const route = useRoute()
const { ct, sectionName } = useCompanionText()
const bookId = computed(() => Number(route.params.bookId))
const entityId = computed(() => String(route.params.entityId ?? ''))
const book = useCompanionBook(bookId)
const { overview, saving, revision } = book
const entity = useCompanionEntity(bookId, entityId, revision)
const { detail, missing, loading, failed } = entity

usePageTitle(() => detail.value?.name ?? ct('title'))

const sections = computed(() => overview.value?.sections ?? [])
const otherNames = computed(() => detail.value?.names.filter((name) => name !== detail.value?.name) ?? [])
const history = computed(() =>
  (detail.value?.history ?? []).map((said) => ({
    ...said,
    title: sectionName(sections.value, said.s),
  })),
)
const appearances = computed(() =>
  (detail.value?.appearances ?? []).map((s) => ({
    s,
    title: sectionName(sections.value, s),
  })),
)
const now = computed(() => detail.value?.profile ?? detail.value?.line ?? null)

function handleSet(request: CompanionPositionRequest) {
  void book.setPosition(request)
}

function handleRetry() {
  void entity.load()
}
</script>

<template>
  <div class="flex w-full flex-col gap-4 pt-2 pb-6" data-testid="companion-entity-view">
    <PageTitleRow class="shrink-0" :eyebrow="detail ? ct(`kind.${detail.kind}`) : ct('title')" :title="detail?.name ?? ''" :icon="Sparkles">
      <template #actions>
        <RouterLink
          :to="{ name: 'book-constellations', params: { bookId } }"
          class="inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          data-testid="companion-entity-back"
        >
          <ArrowLeft class="size-4" aria-hidden="true" /><span class="max-sm:sr-only">{{ ct('backToBook') }}</span>
        </RouterLink>
      </template>
    </PageTitleRow>

    <CompanionPositionBar
      v-if="overview?.state === 'ready'"
      :cut="overview.cut"
      :pending-jump="overview.pendingJump"
      :sections="overview.sections"
      :saving="saving"
      @set="handleSet"
    />

    <LoadErrorPanel v-if="failed && !detail" :message="ct('states.loadFailed')" @retry="handleRetry" />
    <div v-else-if="loading && !detail" class="flex flex-col gap-4">
      <Skeleton class="h-24 w-full rounded-xl" />
      <Skeleton class="h-48 w-full rounded-xl" />
    </div>
    <EmptyState
      v-else-if="missing"
      icon="EyeOff"
      :title="ct('entity.notFound')"
      :hint="ct('entity.notFoundHint')"
      data-testid="companion-entity-missing"
    />

    <div v-else-if="detail" class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div class="flex min-w-0 flex-col gap-6">
        <section class="rounded-xl border border-border bg-card px-3.5 py-3" data-testid="companion-entity-now">
          <p class="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{{ ct('entity.now') }}</p>
          <p class="mt-1 text-sm leading-relaxed text-foreground">{{ now ?? ct('entity.noProfile') }}</p>
          <p v-if="otherNames.length > 0" class="mt-2 text-[12px] text-muted-foreground">
            {{ ct('entity.alsoCalled') }}: {{ otherNames.join(', ') }}
          </p>
        </section>

        <section class="flex flex-col gap-3">
          <h2 class="text-base font-semibold tracking-tight">{{ ct('entity.relations') }}</h2>
          <CompanionRelationList :book-id="bookId" :ties="detail.ties" :sections="sections" />
        </section>

        <section v-if="history.length > 1" class="flex flex-col gap-3" data-testid="companion-entity-history">
          <h2 class="text-base font-semibold tracking-tight">{{ ct('entity.history') }}</h2>
          <ol class="flex flex-col gap-3 border-s border-border ps-4">
            <li v-for="(said, index) in history" :key="index">
              <p class="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{{ said.title }}</p>
              <p class="mt-0.5 text-sm leading-relaxed text-foreground">{{ said.text }}</p>
            </li>
          </ol>
        </section>
      </div>

      <aside class="flex min-w-0 flex-col gap-3">
        <h2 class="text-base font-semibold tracking-tight">{{ ct('entity.appearances') }}</h2>
        <ul class="flex flex-wrap gap-1.5" data-testid="companion-entity-appearances">
          <li
            v-for="appearance in appearances"
            :key="appearance.s"
            class="rounded-full border border-border bg-card px-2.5 py-1 text-[12px] text-muted-foreground"
          >
            {{ appearance.title }}
          </li>
        </ul>
      </aside>
    </div>
  </div>
</template>
