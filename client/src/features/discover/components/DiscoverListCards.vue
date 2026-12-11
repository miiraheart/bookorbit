<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { ListOrdered } from '@lucide/vue'
import type { DiscoverLanguageFilter, DiscoverListCard } from '@bookorbit/types'
import { DISCOVER_MESSAGE_ROOT } from '../i18n'
import DiscoverScroller from './DiscoverScroller.vue'

/** Public lists as cards: a four-cover collage, the list's name, its size and its voters. Each opens inside the app. */
defineProps<{ lists: DiscoverListCard[]; grid?: boolean; lang?: DiscoverLanguageFilter }>()

const { t } = useI18n()
function dt(key: string, params: Record<string, unknown> = {}): string {
  return t(`${DISCOVER_MESSAGE_ROOT}.${key}`, params)
}
</script>

<template>
  <component :is="grid ? 'ul' : DiscoverScroller" :class="grid ? 'grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4' : undefined">
    <li v-for="list in lists" :key="list.id" :class="grid ? '' : 'w-44 shrink-0 snap-start sm:w-52'" data-testid="discover-list-card">
      <RouterLink
        :to="{ name: 'discover-list', params: { id: list.id }, query: lang && lang !== 'all' ? { lang } : {} }"
        class="group flex flex-col gap-2 rounded-xl border border-border bg-card p-2 transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <div class="grid aspect-square grid-cols-2 gap-0.5 overflow-hidden rounded-lg bg-muted">
          <img
            v-for="(cover, index) in list.covers.slice(0, 4)"
            :key="index"
            :src="cover"
            alt=""
            loading="lazy"
            class="size-full object-cover transition-transform group-hover:scale-[1.02]"
          />
          <div v-if="list.covers.length === 0" class="col-span-2 row-span-2 flex items-center justify-center text-muted-foreground">
            <ListOrdered class="size-8" aria-hidden="true" />
          </div>
        </div>
        <div class="flex min-w-0 flex-col gap-0.5 px-0.5 pb-0.5">
          <p class="line-clamp-2 text-sm leading-snug font-semibold">{{ list.title }}</p>
          <p class="truncate text-[11px] text-muted-foreground">
            <template v-if="list.bookCount !== null">{{ dt('list.books', { count: list.bookCount }) }}</template>
            <template v-if="list.bookCount !== null && list.voters !== null"> · </template>
            <template v-if="list.voters !== null">{{ dt('list.voters', { count: list.voters }) }}</template>
          </p>
        </div>
      </RouterLink>
    </li>
  </component>
</template>
