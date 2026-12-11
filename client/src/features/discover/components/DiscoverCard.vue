<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Award, EyeOff, Search, Star, Trophy } from '@lucide/vue'
import type { BookRequestMediaKind, DiscoverItem } from '@bookorbit/types'
import { DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import GoodreadsRemoteCard from '@/features/goodreads/components/GoodreadsRemoteCard.vue'
import NextUpMenuItems from '@/features/next-up/components/NextUpMenuItems.vue'
import PlaylistMenuItem from '@/features/playlists/components/PlaylistMenuItem.vue'
import { formatNumber } from '@/i18n/formatters'
import BulkSelectable from '@/features/bulk-request/components/BulkSelectable.vue'
import { useDiscoverBulk } from '../composables/useDiscoverBulk'
import { DISCOVER_MESSAGE_ROOT } from '../i18n'
import DiscoverHideMenuItems from './DiscoverHideMenuItems.vue'
import { searchFor } from '../composables/useDiscoverSheet'
import { heldBookId } from '../lib/discoverItem'
import { alsoNote, awardYearRole, itemBadge } from '../lib/discoverLabels'
import { useDiscoverHidden } from '../composables/useDiscoverHidden'
import DiscoverOwnershipBadge from './DiscoverOwnershipBadge.vue'

/**
 * One Discover book in a row: the Goodreads card with its requests in the kebab, what it is shown
 * for, what the library holds of it (formats, or which medium is missing), and Next Up for a copy on the shelf.
 */
const props = defineProps<{ item: DiscoverItem; canRequest: boolean; busy: boolean; hideRank?: boolean }>()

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
const badge = computed(() => (props.hideRank && !props.item.award ? null : itemBadge(dt, props.item)))
const also = computed(() => alsoNote(dt, props.item))
const nominee = computed(() => props.item.award?.role === 'nominee')
const badgeText = computed(() => (props.item.award ? awardYearRole(dt, props.item.award) : badge.value))
const hidden = useDiscoverHidden()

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
      <GoodreadsRemoteCard
        plain
        show-label
        :row="item"
        :can-request="canRequest && !owned && item.matched"
        :busy="busy"
        @open="handleOpen"
        @request="handleRequest"
      >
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
            <PlaylistMenuItem :book-id="nextUpBookId" />
          </template>
          <DiscoverHideMenuItems :item="item" />
        </template>
      </GoodreadsRemoteCard>
      <span
        v-if="badge"
        class="inline-flex w-fit max-w-full items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] leading-3 font-medium"
        :class="nominee ? 'border border-border text-muted-foreground' : 'bg-primary/15 text-primary'"
        :title="badge"
        data-testid="discover-badge"
      >
        <component :is="nominee ? Award : Trophy" v-if="item.award" class="size-3 shrink-0" aria-hidden="true" />
        <span class="truncate">{{ badgeText }}</span>
      </span>
      <p v-if="item.award" class="truncate text-[10px] leading-3 text-muted-foreground" :title="badge ?? undefined" data-testid="discover-award-name">
        {{ item.award.name }}
      </p>
      <p v-if="item.avgRating !== null" class="flex items-center gap-1 text-[11px] leading-4 text-muted-foreground" data-testid="discover-rating">
        <Star class="size-3 shrink-0 fill-current text-primary" aria-hidden="true" />
        <span :title="dt('rating', { rating: formatNumber(item.avgRating, { maximumFractionDigits: 2 }) })">{{
          formatNumber(item.avgRating, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
        }}</span>
        <template v-if="item.ratingsCount">
          <span aria-hidden="true">·</span>
          <span class="truncate">{{ dt('ratings', { count: item.ratingsCount }) }}</span>
        </template>
      </p>
      <p
        v-if="item.originalTitle"
        class="truncate text-[10px] leading-4 text-muted-foreground"
        :title="item.originalTitle"
        data-testid="discover-original-title"
      >
        {{ dt('originalTitle', { title: item.originalTitle }) }}
      </p>
      <p v-if="also" class="truncate text-[10px] leading-4 text-muted-foreground" :title="also" data-testid="discover-also">{{ also }}</p>
      <RouterLink
        v-if="!item.matched"
        :to="searchFor(item)"
        class="inline-flex w-fit max-w-full items-start gap-1 rounded-md border border-border bg-background px-2 py-0.5 text-[10px] leading-3 text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        data-testid="discover-search-in-app"
      >
        <Search :size="12" class="shrink-0" aria-hidden="true" />
        <span>{{ dt('searchInApp') }}</span>
      </RouterLink>
    </div>
  </BulkSelectable>
</template>
