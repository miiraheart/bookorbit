<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { BookPlus, ChevronDown, ExternalLink, Headphones, Sparkles } from '@lucide/vue'
import { BOOK_REQUEST_MEDIA_KINDS, type BookRequestMediaKind, type DiscoverItem } from '@bookorbit/types'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import GoodreadsRemoteCard from '@/features/goodreads/components/GoodreadsRemoteCard.vue'
import { GOODREADS_MESSAGE_ROOT, goodreadsRequestKeys } from '@/features/goodreads/i18n'
import { isLiveRequest } from '@/features/goodreads/lib/bulk'
import { DISCOVER_MESSAGE_ROOT } from '../i18n'
import { itemBadge } from '../lib/discoverLabels'

/** The day's pick for the tab, as the server chose it: a wide band on a desktop, stacked on a phone. */
const props = defineProps<{ item: DiscoverItem; canRequest: boolean; busy: boolean }>()

const emit = defineEmits<{ open: []; request: [kind: BookRequestMediaKind] }>()

const { t } = useI18n()
function dt(key: string, params: Record<string, unknown> = {}): string {
  return t(`${DISCOVER_MESSAGE_ROOT}.${key}`, params)
}

const owned = computed(() => props.item.bookIds.length > 0)
const badge = computed(() => itemBadge(dt, props.item))
const authorLine = computed(() => props.item.authors.join(', '))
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
    <div class="mx-auto w-32 shrink-0 sm:mx-0 sm:w-40">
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
      <p v-if="item.description" class="line-clamp-4 text-sm text-foreground/90 sm:line-clamp-3" data-testid="discover-featured-blurb">
        {{ item.description }}
      </p>
      <div class="mt-auto flex flex-wrap items-center gap-2 pt-1">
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
