<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check, CircleAlert, Clock, Loader2, Minus } from '@lucide/vue'
import type { BulkRequestBatch, BulkRequestHalfResult, BulkRequestItemState } from '@bookorbit/types'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { requestDetailRoute } from '@/features/goodreads/lib/requestToast'
import { BULK_REQUEST_MESSAGE_ROOT, installBulkRequestMessages } from '../i18n'
import { serverSentence } from '../lib/completion'
import RequestStatusBadge from '@/features/book-requests/components/RequestStatusBadge.vue'
import { batchDone, completionNoticeKey, doneCount, halfLabelKey, halfLink } from '../lib/result'

installBulkRequestMessages()

/**
 * What a bulk request did to each book, filled in as the server works through them: requested,
 * skipped with the reason (and a way to the request or the copy that made it a skip), or failed.
 */
const props = defineProps<{ batch: BulkRequestBatch | null; open: boolean }>()
const emit = defineEmits<{ close: [] }>()
const { t, locale } = useI18n()
function bt(key: string, params: Record<string, unknown> = {}): string {
  return t(`${BULK_REQUEST_MESSAGE_ROOT}.${key}`, params)
}

const finished = computed(() => batchDone(props.batch))
const done = computed(() => doneCount(props.batch))
const stoppedClass = computed(() =>
  props.batch?.stoppedReason === 'cancelled' ? 'border-border text-muted-foreground' : 'border-destructive/40 text-destructive',
)
const stoppedText = computed(() => (props.batch?.stoppedReason === 'cancelled' ? bt('sheet.cancelled') : bt('sheet.stopped')))

function icon(half: BulkRequestHalfResult) {
  if (half.outcome === 'requested') return Check
  if (half.outcome === 'failed') return CircleAlert
  return Minus
}

function link(half: BulkRequestHalfResult) {
  const target = halfLink(half)
  if (!target) return null
  return target.kind === 'request'
    ? { to: requestDetailRoute(target.id), label: bt('openRequest') }
    : { to: { name: 'book-detail', params: { bookId: target.id } }, label: bt('openBook') }
}

function failure(half: BulkRequestHalfResult): string | null {
  return half.outcome === 'failed' ? serverSentence(half.message, locale.value) : null
}

function notice(item: BulkRequestItemState): string | null {
  const key = props.batch ? completionNoticeKey(props.batch.action, item) : null
  return key ? bt(key) : null
}

function handleOpenChange(value: boolean) {
  if (!value) emit('close')
}
</script>

<template>
  <Sheet :open="open && batch !== null" @update:open="handleOpenChange">
    <SheetContent side="right" class="w-full gap-0 p-0 sm:max-w-lg" data-testid="bulk-result-sheet">
      <SheetHeader class="border-b border-border p-4">
        <SheetTitle>{{ batch ? bt(`sheet.title.${batch.action}`) : '' }}</SheetTitle>
        <SheetDescription>{{ bt('sheet.description') }}</SheetDescription>
        <p v-if="batch" class="flex items-center gap-2 text-sm font-medium" aria-live="polite" data-testid="bulk-result-progress">
          <Loader2 v-if="!finished" class="size-4 animate-spin" aria-hidden="true" />
          {{ finished ? bt('sheet.finished') : bt('sheet.progress', { done, total: batch.items.length }) }}
        </p>
        <p v-if="batch?.stoppedReason" class="rounded-md border p-2 text-sm" :class="stoppedClass" data-testid="bulk-result-stopped">
          {{ stoppedText }}
        </p>
        <RouterLink
          v-if="batch?.action === 'complete'"
          :to="{ name: 'book-requests' }"
          class="text-sm text-primary underline-offset-2 hover:underline"
        >
          {{ bt('sheet.seeProgress') }}
        </RouterLink>
      </SheetHeader>
      <ul v-if="batch" class="flex-1 divide-y divide-border overflow-y-auto">
        <li v-for="item in batch.items" :key="item.key" class="space-y-1 px-4 py-3 text-sm" data-testid="bulk-result-item">
          <p class="font-medium break-words text-foreground">{{ item.title }}</p>
          <p v-if="item.status !== 'done'" class="flex items-center gap-1.5 text-muted-foreground">
            <Loader2 v-if="item.status === 'running'" class="size-3.5 animate-spin" aria-hidden="true" />
            <Clock v-else class="size-3.5" aria-hidden="true" />
            {{ bt(`sheet.${item.status}`) }}
          </p>
          <ul v-else class="space-y-0.5">
            <li
              v-for="half in item.halves"
              :key="half.mediaKind"
              class="flex flex-wrap items-center gap-x-2 gap-y-0.5"
              data-testid="bulk-result-half"
            >
              <component
                :is="icon(half)"
                class="size-3.5 shrink-0"
                :class="half.outcome === 'requested' ? 'text-primary' : half.outcome === 'failed' ? 'text-destructive' : 'text-muted-foreground'"
                aria-hidden="true"
              />
              <span class="text-muted-foreground">{{ bt(`mediaKind.${half.mediaKind}`) }}:</span>
              <RequestStatusBadge v-if="half.requestStatus" :status="half.requestStatus" />
              <span v-else>{{ bt(halfLabelKey(half)) }}</span>
              <span v-if="failure(half)" class="w-full pl-5 text-xs text-muted-foreground">{{ failure(half) }}</span>
              <RouterLink
                v-if="link(half)"
                :to="link(half)!.to"
                class="font-medium text-foreground underline-offset-2 hover:underline"
                data-testid="bulk-result-link"
              >
                {{ link(half)!.label }}
              </RouterLink>
            </li>
          </ul>
          <p v-if="notice(item)" class="text-xs text-muted-foreground" data-testid="bulk-result-not-completed">{{ notice(item) }}</p>
        </li>
      </ul>
    </SheetContent>
  </Sheet>
</template>
