<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Star, Trophy } from '@lucide/vue'
import type { DiscoverItem, DiscoverShelfData } from '@bookorbit/types'
import BookCoverArtwork from '@/features/book/components/BookCoverArtwork.vue'
import { formatNumber } from '@/i18n/formatters'
import { DISCOVER_MESSAGE_ROOT } from '../i18n'
import { awardYearRole } from '../lib/discoverLabels'
import DiscoverScroller from './DiscoverScroller.vue'

/** Award winners as wide cards (cover, prize, blurb), with a chip per prize to narrow the shelf. */
const props = defineProps<{ shelf: DiscoverShelfData }>()
const emit = defineEmits<{ open: [item: DiscoverItem] }>()

const { t } = useI18n()
function dt(key: string, params: Record<string, unknown> = {}): string {
  return t(`${DISCOVER_MESSAGE_ROOT}.${key}`, params)
}

const prize = ref<string | null>(null)
const shown = computed(() => (prize.value ? props.shelf.items.filter((item) => item.award?.key === prize.value) : props.shelf.items))

function handlePrize(key: string | null) {
  prize.value = key
}

function handleOpen(item: DiscoverItem) {
  emit('open', item)
}
</script>

<template>
  <div class="flex flex-col gap-3">
    <div
      v-if="shelf.prizes.length > 1"
      class="flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none] max-sm:-me-(--shell-gap) sm:[mask-image:linear-gradient(to_right,#000_calc(100%_-_2rem),transparent)] sm:pe-8 [&::-webkit-scrollbar]:hidden"
      role="group"
      :aria-label="dt('prizesLabel')"
      data-testid="discover-prize-chips"
    >
      <button
        v-for="chip in [{ key: null, name: dt('prizesAll') }, ...shelf.prizes]"
        :key="chip.key ?? 'all'"
        type="button"
        class="h-7 shrink-0 rounded-full border px-2.5 text-xs whitespace-nowrap transition-colors"
        :class="prize === chip.key ? 'border-primary bg-primary text-primary-foreground' : 'border-border hover:bg-accent'"
        :aria-pressed="prize === chip.key"
        @click="handlePrize(chip.key)"
      >
        {{ chip.name }}
      </button>
    </div>
    <DiscoverScroller>
      <li v-for="item in shown" :key="item.key" class="w-[19rem] shrink-0 snap-start sm:w-[22rem]" data-testid="discover-spotlight">
        <button
          type="button"
          class="flex h-44 w-full gap-3 rounded-xl border border-border bg-card p-3 text-left transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          @click="handleOpen(item)"
        >
          <div class="relative aspect-[2/3] h-full shrink-0 overflow-hidden rounded-md shadow">
            <BookCoverArtwork :src="item.coverUrl" :has-cover="item.coverUrl !== null" :title="item.title" :authors="item.authors" :seed="item.key" frame-aspect-ratio="2/3" />
          </div>
          <div class="flex min-w-0 flex-col gap-1">
            <p v-if="item.award" class="flex items-center gap-1 text-[11px] font-semibold tracking-wide text-primary uppercase">
              <Trophy class="size-3.5 shrink-0" aria-hidden="true" />
              <span class="truncate">{{ item.award.name }} · {{ awardYearRole(dt, item.award) }}</span>
            </p>
            <p class="line-clamp-2 text-sm leading-snug font-semibold">{{ item.title }}</p>
            <p class="truncate text-xs text-muted-foreground">{{ item.authors.join(', ') }}</p>
            <p v-if="item.description" class="line-clamp-3 text-xs leading-relaxed text-muted-foreground">{{ item.description }}</p>
            <p v-if="item.avgRating !== null" class="mt-auto flex items-center gap-1 text-[11px] text-muted-foreground">
              <Star class="size-3 fill-current text-primary" aria-hidden="true" />
              {{ formatNumber(item.avgRating, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) }}
              <template v-if="item.ratingsCount">· {{ dt('ratings', { count: item.ratingsCount }) }}</template>
            </p>
          </div>
        </button>
      </li>
    </DiscoverScroller>
  </div>
</template>
