<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Award, EyeOff, Search, Star, Trophy } from '@lucide/vue'
import type { BookRequestMediaKind, DiscoverItem } from '@bookorbit/types'
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import GoodreadsRemoteCard from '@/features/goodreads/components/GoodreadsRemoteCard.vue'
import NextUpMenuItems from '@/features/next-up/components/NextUpMenuItems.vue'
import { formatNumber } from '@/i18n/formatters'
import BulkSelectable from '@/features/bulk-request/components/BulkSelectable.vue'
import { useDiscoverBulk } from '../composables/useDiscoverBulk'
import { DISCOVER_MESSAGE_ROOT } from '../i18n'
import DiscoverHideMenuItems from './DiscoverHideMenuItems.vue'
import { searchFor } from '../composables/useDiscoverSheet'
import { formatRelease, heldBookId, isUpcoming } from '../lib/discoverItem'
import { itemBadge } from '../lib/discoverLabels'
import { useDiscoverHidden } from '../composables/useDiscoverHidden'
import DiscoverOwnershipBadge from './DiscoverOwnershipBadge.vue'

/**
 * One Discover book in a row: the Goodreads card with its requests in the kebab, what it is shown
 * for, what the library holds of it (formats, or which medium is missing), and Next Up for a copy on the shelf.
 */
const props = defineProps<{ item: DiscoverItem; canRequest: boolean; busy: boolean }>()

const emit = defineEmits<{ open: []; request: [kind: BookRequestMediaKind] }>()

const { t } = useI18n()
function dt(key: string, params: Record<string, unknown> = {}): string {
  return t(`${DISCOVER_MESSAGE_ROOT}.${key}`, params)
}

const bulk = useDiscoverBulk()
const selecting = computed(() => bulk?.selection.selecting.value ?? false)
const selected = computed(() => bulk?.selection.isSelected(props.item.key) ?? false)
const owned = computed(() => props.item.bookIds.length > 0)
const nextUpBookId = computed(() => heldBookId(props.item))
const nominee = computed(() => props.item.award?.role === 'nominee')
const hidden = useDiscoverHidden()
/**
 * Under the title and author, one line like the library card's: the release date of a book still to come, else
 * its prize, else its rating. The prize name, other prizes, the listed title and the ranks are in the sheet.
 */
const meta = computed<{ kind: 'release' | 'award' | 'rating'; text: string } | null>(() => {
  const { item } = props
  if (isUpcoming(item.releaseDate)) return { kind: 'release', text: dt('releaseDate', { date: formatRelease(item.releaseDate) }) }
  if (item.award) return { kind: 'award', text: itemBadge(dt, item) ?? '' }
  if (item.avgRating === null) return null
  const rating = formatNumber(item.avgRating, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return { kind: 'rating', text: item.ratingsCount ? `${rating} · ${dt('ratings', { count: item.ratingsCount })}` : rating }
})

function handleOpen() {
  emit('open')
}

function handleRequest(kind: BookRequestMediaKind) {
  emit('request', kind)
}

function handleToggle() {
  if (bulk) bulk.selection.toggle(bulk.payloadFor(props.item))
}

function handleQuickHide() {
  hidden.hideBook(props.item)
}
</script>

<template>
  <BulkSelectable :selecting="selecting" :selected="selected" :title="item.title" @toggle="handleToggle">
    <div class="flex min-w-0 flex-col gap-1" data-testid="discover-card">
      <GoodreadsRemoteCard plain show-label :row="item" :can-request="canRequest && !owned" :busy="busy" @open="handleOpen" @request="handleRequest">
        <template #badges>
          <DiscoverOwnershipBadge :item="item" />
        </template>
        <template #actions>
          <button
            type="button"
            class="rounded-[2.5cqi] bg-black/50 p-[3cqi] text-white transition-colors hover:bg-black/30"
            :aria-label="dt('hidden.notInterested')"
            :title="dt('hidden.notInterested')"
            data-testid="discover-quick-hide"
            @click.stop="handleQuickHide"
          >
            <EyeOff class="size-[12cqi]" aria-hidden="true" />
          </button>
        </template>
        <template #menu>
          <template v-if="nextUpBookId !== null">
            <DropdownMenuSeparator />
            <NextUpMenuItems :book-id="nextUpBookId" />
          </template>
          <DropdownMenuItem v-if="!item.matched" as-child data-testid="discover-search-in-app">
            <RouterLink :to="searchFor(item)"><Search class="mr-2 size-4" aria-hidden="true" />{{ dt('searchInApp') }}</RouterLink>
          </DropdownMenuItem>
          <DiscoverHideMenuItems :item="item" />
        </template>
      </GoodreadsRemoteCard>
      <p
        v-if="meta?.kind === 'release'"
        class="truncate text-[11px] leading-4 font-medium text-primary"
        :title="meta.text"
        data-testid="discover-release-date"
      >
        {{ meta.text }}
      </p>
      <p
        v-else-if="meta?.kind === 'award'"
        class="flex min-w-0 items-center gap-1 text-[11px] leading-4 font-medium"
        :class="nominee ? 'text-muted-foreground' : 'text-primary'"
        :title="meta.text"
        data-testid="discover-badge"
      >
        <component :is="nominee ? Award : Trophy" class="size-3 shrink-0" aria-hidden="true" />
        <span class="truncate">{{ meta.text }}</span>
      </p>
      <p
        v-else-if="meta?.kind === 'rating'"
        class="flex items-center gap-1 text-[11px] leading-4 text-muted-foreground"
        :title="meta.text"
        data-testid="discover-rating"
      >
        <Star class="size-3 shrink-0 fill-current text-primary" aria-hidden="true" />
        <span class="truncate">{{ meta.text }}</span>
      </p>
    </div>
  </BulkSelectable>
</template>
