<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { ExternalLink, EyeOff, ListOrdered, MoreVertical } from '@lucide/vue'
import type { DiscoverLanguageFilter, DiscoverListCard } from '@bookorbit/types'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useDiscoverHidden } from '../composables/useDiscoverHidden'
import { DISCOVER_MESSAGE_ROOT } from '../i18n'
import DiscoverScroller from './DiscoverScroller.vue'
import BookCoverArtwork from '@/features/book/components/BookCoverArtwork.vue'

/**
 * Public lists as cards: a four-cover collage, the list's name, its size and its voters. Each opens inside the
 * app; its menu opens it, hides it from Discover, or opens it on Goodreads.
 */
const props = defineProps<{ lists: DiscoverListCard[]; grid?: boolean; lang?: DiscoverLanguageFilter }>()

const hidden = useDiscoverHidden()
const listTo = (list: DiscoverListCard) => ({
  name: 'discover-list',
  params: { id: list.id },
  query: props.lang && props.lang !== 'all' ? { lang: props.lang } : {},
})

const { t } = useI18n()
function dt(key: string, params: Record<string, unknown> = {}): string {
  return t(`${DISCOVER_MESSAGE_ROOT}.${key}`, params)
}
</script>

<template>
  <component :is="grid ? 'ul' : DiscoverScroller" :class="grid ? 'grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4' : undefined">
    <li
      v-for="list in lists"
      :key="list.id"
      class="relative"
      :class="grid ? '' : 'w-44 shrink-0 snap-start sm:w-52'"
      data-testid="discover-list-card"
    >
      <DropdownMenu>
        <DropdownMenuTrigger as-child>
          <button
            type="button"
            class="absolute top-3 right-3 z-10 rounded-md bg-black/50 p-1 text-white transition-colors hover:bg-black/30"
            :aria-label="dt('list.menu', { title: list.title })"
            data-testid="discover-list-kebab"
          >
            <MoreVertical class="size-4" aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" :collision-padding="8">
          <DropdownMenuItem as-child>
            <RouterLink :to="listTo(list)" data-testid="discover-list-open"
              ><ListOrdered class="mr-2 size-4" aria-hidden="true" />{{ dt('list.open') }}</RouterLink
            >
          </DropdownMenuItem>
          <DropdownMenuItem data-testid="discover-list-hide" @click="hidden.hideList(list.id, list.title)">
            <EyeOff class="mr-2 size-4" aria-hidden="true" />{{ dt('list.hide') }}
          </DropdownMenuItem>
          <DropdownMenuItem as-child>
            <a
              :href="`https://www.goodreads.com/list/show/${list.id}`"
              target="_blank"
              rel="noopener noreferrer"
              data-testid="discover-list-goodreads"
            >
              <ExternalLink class="mr-2 size-4" aria-hidden="true" />{{ dt('list.openGoodreads') }}
            </a>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <RouterLink
        :to="listTo(list)"
        class="group flex flex-col gap-2 rounded-xl border border-border bg-card p-2 transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <div class="grid aspect-square grid-cols-2 gap-0.5 overflow-hidden rounded-lg bg-muted">
          <span
            v-for="(cover, index) in list.covers.slice(0, 4)"
            :key="index"
            class="relative block size-full overflow-hidden transition-transform group-hover:scale-[1.02]"
            aria-hidden="true"
          >
            <BookCoverArtwork :src="cover" :has-cover="true" title="" :seed="`${list.id}-${index}`" mode="fill-crop" :spine="false" />
          </span>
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
