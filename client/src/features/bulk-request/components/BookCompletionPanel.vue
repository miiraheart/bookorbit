<script setup lang="ts">
import { computed, onMounted, onUnmounted, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { Sparkles } from '@lucide/vue'
import type { BookCompletion, BookCompletionHalf } from '@bookorbit/types'
import { Badge } from '@/components/ui/badge'
import LoadErrorPanel from '@/components/LoadErrorPanel.vue'
import { requestDetailRoute } from '@/features/goodreads/lib/requestToast'
import { fetchBookCompletions } from '../api/bulkRequest.api'
import { BULK_REQUEST_MESSAGE_ROOT, installBulkRequestMessages } from '../i18n'
import { completionOpen, halfStatusKey, reasonCode, reasonDetail, serverSentence } from '../lib/completion'

installBulkRequestMessages()

/**
 * Every book asked for complete, newest first: where its ebook and audiobook stand, whether they are
 * paired, and the read-along. Read again every few seconds while one is still under way.
 */
const { t, te, locale } = useI18n()
function bt(key: string, params: Record<string, unknown> = {}): string {
  return t(`${BULK_REQUEST_MESSAGE_ROOT}.${key}`, params)
}

const POLL_MS = 15_000
const completions = shallowRef<BookCompletion[]>([])
let timer: ReturnType<typeof setTimeout> | null = null
let stopped = false

const anyOpen = computed(() => completions.value.some(completionOpen))

/** The first read failed and nothing is shown yet; a later failed read keeps what is shown, marked as not refreshed. */
const failed = shallowRef(false)
const stale = shallowRef(false)
const reading = shallowRef(false)

/** One read at a time, and one timer: a retry pressed while a read is on its way does nothing. */
async function load(): Promise<void> {
  if (reading.value) return
  reading.value = true
  if (timer !== null) clearTimeout(timer)
  timer = null
  try {
    completions.value = await fetchBookCompletions()
    failed.value = false
    stale.value = false
  } catch {
    // What is shown stays; with nothing shown yet, the person is told and may read again.
    failed.value = completions.value.length === 0
    stale.value = completions.value.length > 0
  } finally {
    reading.value = false
  }
  if (!stopped && anyOpen.value) timer = setTimeout(() => void load(), POLL_MS)
}

function handleRetry() {
  void load()
}

function halfText(half: BookCompletionHalf): string {
  const key = halfStatusKey(half)
  if (!key) return '-'
  return key === 'onShelf' ? bt('completions.onShelf') : t(key)
}

function reasonText(completion: BookCompletion): string | null {
  const code = reasonCode(completion.reason)
  if (!code) return null
  const key = `${BULK_REQUEST_MESSAGE_ROOT}.completions.reasons.${code}`
  const text = te(key) ? t(key) : code
  const detail = serverSentence(reasonDetail(completion.reason), locale.value)
  return detail ? `${text} ${detail}` : text
}

function stateClass(completion: BookCompletion): string {
  if (completion.state === 'ready') return 'border-success/40 bg-success/10 text-success'
  if (completion.state === 'attention' || completion.state === 'failed') return 'border-destructive/40 bg-destructive/10 text-destructive'
  return 'border-border text-muted-foreground'
}

onMounted(() => void load())
onUnmounted(() => {
  stopped = true
  if (timer !== null) clearTimeout(timer)
})
</script>

<template>
  <section v-if="failed" class="rounded-xl border border-border bg-card" data-testid="book-completions-error">
    <LoadErrorPanel :message="bt('completionsFailed')" :busy="reading" @retry="handleRetry" />
  </section>
  <section v-else-if="completions.length > 0" class="space-y-2 rounded-xl border border-border bg-card p-4" data-testid="book-completions">
    <div class="flex items-start gap-2">
      <Sparkles class="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
      <div class="min-w-0">
        <h2 class="text-sm font-semibold text-foreground">{{ bt('completions.title') }}</h2>
        <p class="text-xs text-muted-foreground">{{ bt('completions.description') }}</p>
        <p v-if="stale" class="text-xs text-muted-foreground" role="status" data-testid="book-completions-stale">{{ bt('completionsStale') }}</p>
      </div>
    </div>
    <ul class="divide-y divide-border">
      <li v-for="completion in completions" :key="completion.id" class="space-y-1.5 py-2.5 text-sm" data-testid="book-completion">
        <div class="flex flex-wrap items-center gap-2">
          <span class="min-w-0 flex-1 font-medium break-words text-foreground">{{ completion.title }}</span>
          <Badge variant="outline" :class="stateClass(completion)" data-testid="book-completion-state">
            {{ bt(`completions.state.${completion.state}`) }}
          </Badge>
        </div>
        <dl class="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4">
          <div v-for="kind in ['ebook', 'audiobook'] as const" :key="kind" class="min-w-0">
            <dt class="text-muted-foreground">{{ bt(`completions.${kind}`) }}</dt>
            <dd class="truncate">
              <RouterLink
                v-if="completion[kind].bookId !== null"
                :to="{ name: 'book-detail', params: { bookId: completion[kind].bookId } }"
                class="text-primary hover:underline"
              >
                {{ halfText(completion[kind]) }}
              </RouterLink>
              <RouterLink
                v-else-if="completion[kind].requestId !== null"
                :to="requestDetailRoute(completion[kind].requestId!)"
                class="hover:underline"
              >
                {{ halfText(completion[kind]) }}
              </RouterLink>
              <span v-else>{{ halfText(completion[kind]) }}</span>
            </dd>
          </div>
          <div>
            <dt class="text-muted-foreground">{{ bt('completions.paired') }}</dt>
            <dd>{{ completion.paired ? bt('completions.yes') : bt('completions.no') }}</dd>
          </div>
          <div>
            <dt class="text-muted-foreground">{{ bt('completions.readAlong') }}</dt>
            <dd data-testid="book-completion-read-along">{{ bt(`completions.progress.${completion.readAlong}`) }}</dd>
          </div>
        </dl>
        <p v-if="reasonText(completion)" class="text-xs text-muted-foreground" data-testid="book-completion-reason">{{ reasonText(completion) }}</p>
      </li>
    </ul>
  </section>
</template>
