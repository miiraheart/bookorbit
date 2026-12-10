<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { BookPlus, ChevronDown, ExternalLink, Headphones, Sparkles, Star } from '@lucide/vue'
import { BOOK_REQUEST_MEDIA_KINDS, type BookRequestMediaKind, type DiscoverItem } from '@bookorbit/types'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import GoodreadsRemoteCard from '@/features/goodreads/components/GoodreadsRemoteCard.vue'
import { GOODREADS_MESSAGE_ROOT, goodreadsRequestKeys } from '@/features/goodreads/i18n'
import { isLiveRequest } from '@/features/goodreads/lib/bulk'
import { formatNumber } from '@/i18n/formatters'
import { DISCOVER_MESSAGE_ROOT } from '../i18n'
import { alsoNote, itemBadge } from '../lib/discoverLabels'

/** The day's pick for the tab, as the server chose it: a wide band on a desktop, stacked on a phone, smaller when it has no blurb. */
const props = defineProps<{ item: DiscoverItem; canRequest: boolean; busy: boolean }>()

const emit = defineEmits<{ open: []; request: [kind: BookRequestMediaKind] }>()

const { t } = useI18n()
function dt(key: string, params: Record<string, unknown> = {}): string {
  return t(`${DISCOVER_MESSAGE_ROOT}.${key}`, params)
}

const owned = computed(() => props.item.bookIds.length > 0)
const badge = computed(() => itemBadge(dt, props.item))
const authorLine = computed(() => props.item.authors.join(', '))
const also = computed(() => alsoNote(dt, props.item))
const genres = computed(() => [...new Set(props.item.appearances.map((appearance) => appearance.tab))])
const compact = computed(() => !props.item.description)
const requestKinds = computed(() =>
  props.canRequest && !owned.value ? BOOK_REQUEST_MEDIA_KINDS.filter((kind) => !isLiveRequest(props.item.requests[kind])) : [],
)

function handleOpen() {
  emit('open')
}

function handleRequest(kind: BookRequestMediaKind) {
  emit('request', kind)
}
</script>

<template>
  <section class="flex flex-col gap-4 rounded-xl border bg-card p-4 sm:flex-row sm:gap-6 sm:p-5" data-testid="discover-featured">
    <div class="mx-auto shrink-0 sm:mx-0" :class="compact ? 'w-24 sm:w-28' : 'w-32 sm:w-40'">
      <GoodreadsRemoteCard plain :row="item" :can-request="canRequest && !owned" :busy="busy" @open="handleOpen" @request="handleRequest" />
    </div>
    <div class="flex min-w-0 flex-1 flex-col gap-2">
      <p class="flex items-center gap-1.5 text-xs font-medium tracking-wide text-primary uppercase">
        <Sparkles class="size-3.5" aria-hidden="true" />{{ dt('featured') }}
      </p>
      <h2 class="text-lg leading-tight font-semibold text-foreground sm:text-xl" data-testid="discover-featured-title">{{ item.title }}</h2>
      <p v-if="authorLine" class="text-sm text-muted-foreground">{{ authorLine }}</p>
      <span v-if="badge" class="w-fit rounded-full bg-primary/15 px-2 py-0.5 text-xs font-medium text-primary" data-testid="discover-featured-badge">{{
        badge
      }}</span>
      <template v-if="compact">
        <p v-if="item.avgRating !== null" class="flex items-center gap-1 text-xs text-muted-foreground" data-testid="discover-featured-rating">
          <Star class="size-3.5 shrink-0 fill-current text-primary" aria-hidden="true" />
          {{ formatNumber(item.avgRating, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) }}
          <template v-if="item.ratingsCount">
            <span aria-hidden="true">·</span>
            {{ dt('ratings', { count: item.ratingsCount }) }}
          </template>
        </p>
        <p v-if="also" class="text-xs text-muted-foreground" data-testid="discover-featured-also">{{ also }}</p>
        <ul v-if="genres.length > 0" class="flex flex-wrap gap-1.5" data-testid="discover-featured-genres">
          <li v-for="genre in genres" :key="genre" class="rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground">
            {{ dt(`tabs.${genre}`) }}
          </li>
        </ul>
      </template>
      <p v-if="item.description" class="line-clamp-4 text-sm text-foreground/90 sm:line-clamp-3" data-testid="discover-featured-blurb">
        {{ item.description }}
      </p>
      <div class="flex flex-wrap items-center gap-2 pt-1" :class="{ 'mt-auto': !compact }" data-testid="discover-featured-actions">
        <DropdownMenu v-if="requestKinds.length > 0">
          <DropdownMenuTrigger as-child>
            <Button size="sm" :disabled="busy" data-testid="discover-featured-request">
              {{ dt('request') }}
              <ChevronDown class="size-4" aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuItem
              v-for="kind in requestKinds"
              :key="kind"
              :disabled="busy"
              :data-testid="`discover-featured-request-${kind}`"
              @click="handleRequest(kind)"
            >
              <component :is="kind === 'ebook' ? BookPlus : Headphones" class="mr-2 size-4" aria-hidden="true" />
              {{ t(`${GOODREADS_MESSAGE_ROOT}.${goodreadsRequestKeys(kind).request}`) }}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button size="sm" variant="outline" data-testid="discover-featured-open" @click="handleOpen">
          <ExternalLink v-if="!owned" class="size-4" aria-hidden="true" />
          {{ owned ? dt('openInLibrary') : dt('open') }}
        </Button>
      </div>
    </div>
  </section>
</template>
