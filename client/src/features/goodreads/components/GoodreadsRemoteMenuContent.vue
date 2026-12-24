<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { BookPlus, Download, ExternalLink, Eye, Headphones, Info, ListChecks, Sparkles } from '@lucide/vue'
import { BOOK_REQUEST_MEDIA_KINDS, type BookRequestMediaKind, type GoodreadsShelfRow } from '@bookorbit/types'
import { DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { useGetCompleteAccess } from '@/features/bulk-request/composables/useGetCompleteAccess'
import { BULK_REQUEST_MESSAGE_ROOT } from '@/features/bulk-request/i18n'
import { GOODREADS_MESSAGE_ROOT, goodreadsRequestKeys } from '../i18n'
import { isLiveRequest } from '../lib/bulk'
import { readAlongPlan } from '../lib/readAlongPlan'
import type { ReadAlongAccess } from '../composables/useReadAlongAccess'

/**
 * The items of a Goodreads book's menu, for whichever trigger opens it: the card's own kebab, or the "..." of the
 * cover's action dock, as library cards have. Get complete is run by the host, so its result sheet outlives the menu.
 */
const props = defineProps<{
  row: GoodreadsShelfRow
  canRequest: boolean
  busy?: boolean
  selected?: boolean
  readAlongAccess?: ReadAlongAccess | null
  /** A row outside a shelf: nothing to select. */
  plain?: boolean
  completing?: boolean
}>()

const emit = defineEmits<{ request: [kind: BookRequestMediaKind]; readAlong: []; info: []; toggle: []; complete: [] }>()

const { t } = useI18n()
function gt(key: string, params: Record<string, unknown> = {}): string {
  return t(`${GOODREADS_MESSAGE_ROOT}.${key}`, params)
}
const router = useRouter()
const canGetComplete = useGetCompleteAccess()

const requestKinds = computed(() => (props.canRequest ? BOOK_REQUEST_MEDIA_KINDS.filter((kind) => !isLiveRequest(props.row.requests[kind])) : []))
const readAlong = computed(() => (props.readAlongAccess?.allowed ? readAlongPlan(props.row, [], props.readAlongAccess.canManage).kind : 'none'))
const viewKinds = computed(() => BOOK_REQUEST_MEDIA_KINDS.filter((kind) => props.row.requests[kind]))
const goodreadsUrl = computed(() => (props.row.goodreadsId ? `https://www.goodreads.com/book/show/${props.row.goodreadsId}` : null))

function handleView(kind: BookRequestMediaKind) {
  const state = props.row.requests[kind]
  if (state) void router.push({ name: 'book-request-detail', params: { id: state.id } })
}

function handleRequest(kind: BookRequestMediaKind) {
  emit('request', kind)
}

function handleComplete() {
  emit('complete')
}

function handleReadAlong() {
  emit('readAlong')
}

function handleInfo() {
  emit('info')
}

function handleToggle() {
  emit('toggle')
}
</script>

<template>
  <DropdownMenuContent align="end" :collision-padding="8">
    <DropdownMenuItem
      v-for="kind in requestKinds"
      :key="`request-${kind}`"
      :disabled="busy"
      :data-testid="`goodreads-menu-request-${kind}`"
      @click="handleRequest(kind)"
    >
      <component :is="kind === 'ebook' ? BookPlus : Headphones" class="size-4 mr-2" aria-hidden="true" />
      {{ gt(goodreadsRequestKeys(kind).request) }}
    </DropdownMenuItem>
    <DropdownMenuItem
      v-if="canRequest && canGetComplete"
      :disabled="busy || completing"
      :title="t(`${BULK_REQUEST_MESSAGE_ROOT}.completeHint`)"
      data-testid="goodreads-menu-get-complete"
      @click="handleComplete"
    >
      <Sparkles class="size-4 mr-2" aria-hidden="true" />
      {{ t(`${BULK_REQUEST_MESSAGE_ROOT}.getComplete.action`) }}
    </DropdownMenuItem>
    <DropdownMenuItem v-if="readAlong !== 'none'" :disabled="busy" data-testid="goodreads-menu-read-along" @click="handleReadAlong">
      <Download class="size-4 mr-2" aria-hidden="true" />
      {{ gt(readAlong === 'resume' ? 'readAlongResume' : 'readAlongStart') }}
    </DropdownMenuItem>
    <DropdownMenuItem v-for="kind in viewKinds" :key="`view-${kind}`" :data-testid="`goodreads-menu-view-${kind}`" @click="handleView(kind)">
      <Eye class="size-4 mr-2" aria-hidden="true" />
      {{ gt(goodreadsRequestKeys(kind).view) }}
    </DropdownMenuItem>
    <DropdownMenuSeparator v-if="canRequest || viewKinds.length > 0 || readAlong !== 'none'" />
    <DropdownMenuItem v-if="goodreadsUrl" as-child>
      <a :href="goodreadsUrl" target="_blank" rel="noopener noreferrer" data-testid="goodreads-menu-goodreads">
        <ExternalLink class="size-4 mr-2" aria-hidden="true" />
        {{ gt('detail.openGoodreads') }}
      </a>
    </DropdownMenuItem>
    <DropdownMenuItem data-testid="goodreads-menu-info" @click="handleInfo">
      <Info class="size-4 mr-2" aria-hidden="true" />
      {{ gt('bookInfo') }}
    </DropdownMenuItem>
    <DropdownMenuItem v-if="!plain" data-testid="goodreads-menu-select" @click="handleToggle">
      <ListChecks class="size-4 mr-2" aria-hidden="true" />
      {{ gt(selected ? 'deselect' : 'select') }}
    </DropdownMenuItem>
    <slot />
  </DropdownMenuContent>
</template>
