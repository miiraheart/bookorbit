<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { ChevronRight } from '@lucide/vue'
import { STORY_GUIDE_ENTITY_KINDS, type CompanionEntitySort, type StoryGuideEntityKind } from '@bookorbit/types'
import EmptyState from '@/components/EmptyState.vue'
import BrowseSortControl from '@/components/browse-header/BrowseSortControl.vue'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useCompanionEntities } from '../composables/useCompanionEntities'
import { useCompanionText } from '../composables/useCompanionText'

/** Everyone and everything met so far, by kind, most present first or by name, a page at a time. */
const props = defineProps<{ bookId: number; kinds: Partial<Record<StoryGuideEntityKind, number>>; revision: number }>()

const { t } = useI18n()
const { ct } = useCompanionText()
const sort = ref<CompanionEntitySort>('weight')
const kind = ref<StoryGuideEntityKind | null>(null)
const list = useCompanionEntities(
  () => props.bookId,
  sort,
  kind,
  () => props.revision,
)
const { items, nextCursor, loading, failed } = list

const kindChips = computed(() => STORY_GUIDE_ENTITY_KINDS.filter((value) => (props.kinds[value] ?? 0) > 0))
const SORTS: CompanionEntitySort[] = ['weight', 'name']

function chipClass(active: boolean): string {
  return active ? 'border-primary/40 bg-primary/12 font-medium text-foreground' : 'border-border text-muted-foreground hover:bg-muted'
}

function handleSort(value: CompanionEntitySort) {
  sort.value = value
}

function handleKind(value: StoryGuideEntityKind | null) {
  kind.value = value
}

function handleAllKinds() {
  kind.value = null
}

function handleMore() {
  list.loadMore()
}

function handleRetry() {
  list.reload()
}
</script>

<template>
  <section class="flex flex-col gap-3" data-testid="companion-entity-list">
    <div class="flex flex-wrap items-center gap-2">
      <button
        type="button"
        class="h-8 rounded-full border px-3 text-[13px] transition-colors"
        :class="chipClass(kind === null)"
        :aria-pressed="kind === null"
        @click="handleAllKinds"
      >
        {{ ct('list.allKinds') }}
      </button>
      <button
        v-for="value in kindChips"
        :key="value"
        type="button"
        class="h-8 rounded-full border px-3 text-[13px] transition-colors"
        :class="chipClass(kind === value)"
        :aria-pressed="kind === value"
        :data-testid="`companion-kind-${value}`"
        @click="handleKind(value)"
      >
        {{ ct(`kinds.${value}`) }} <span class="tabular-nums">{{ kinds[value] }}</span>
      </button>
      <span class="flex-1" />
      <BrowseSortControl :label="ct(`list.sorts.${sort}`)" direction="desc" hide-direction always-show-label popover-class="w-48 p-2">
        <div class="mb-2 px-1 text-xs font-medium text-muted-foreground">{{ ct('list.sort') }}</div>
        <div class="flex flex-col gap-0.5">
          <button
            v-for="value in SORTS"
            :key="value"
            type="button"
            class="rounded-md px-2 py-1.5 text-left text-sm transition-colors hover:bg-muted"
            :class="sort === value ? 'font-medium text-foreground' : 'text-muted-foreground'"
            @click="handleSort(value)"
          >
            {{ ct(`list.sorts.${value}`) }}
          </button>
        </div>
      </BrowseSortControl>
    </div>

    <p v-if="failed" class="flex flex-wrap items-center gap-2 text-sm text-destructive" role="alert">
      {{ ct('list.loadFailed') }}
      <Button variant="ghost" size="sm" @click="handleRetry">{{ t('common.retry') }}</Button>
    </p>

    <div v-if="loading && items.length === 0" class="flex flex-col gap-2">
      <Skeleton v-for="n in 6" :key="n" class="h-14 w-full rounded-lg" />
    </div>
    <EmptyState v-else-if="!failed && items.length === 0" :title="ct('list.empty')" />
    <ul v-else class="flex flex-col divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
      <li v-for="item in items" :key="item.id">
        <RouterLink
          :to="{ name: 'book-constellation-entity', params: { bookId, entityId: item.id } }"
          class="flex items-center gap-3 px-3.5 py-2.5 transition-colors hover:bg-muted"
          :data-testid="`companion-entity-${item.id}`"
        >
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm font-medium text-foreground">{{ item.name }}</span>
            <span v-if="item.line" class="block truncate text-[12px] text-muted-foreground">{{ item.line }}</span>
          </span>
          <span class="shrink-0 text-[11px] text-muted-foreground">{{ ct(`kind.${item.kind}`) }}</span>
          <ChevronRight class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </RouterLink>
      </li>
    </ul>
    <Button v-if="nextCursor" variant="outline" size="sm" class="self-center" :disabled="loading" @click="handleMore">{{ ct('list.more') }}</Button>
  </section>
</template>
