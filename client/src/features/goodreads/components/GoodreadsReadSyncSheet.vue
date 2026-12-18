<script setup lang="ts">
import { computed, ref } from 'vue'
import { toast } from 'vue-sonner'
import type { GoodreadsReadSyncState } from '@bookorbit/types'
import FormSheet from '@/components/FormSheet.vue'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { formatDate, formatDateTime } from '@/i18n/formatters'
import { errorMessage } from '@/lib/api-json'
import { confirmGoodreadsReadSync, fetchGoodreadsReadSync, turnOffGoodreadsReadSync } from '../api/goodreads.api'

/**
 * Her Goodreads read shelf against her copies: what a Confirm marks read, the copies whose "unread" she set by hand
 * (marked only when ticked), the switch, and every change it made. Nothing is written before her Confirm.
 */
const props = defineProps<{ open: boolean; gt: (key: string, params?: Record<string, unknown>) => string }>()
const emit = defineEmits<{ 'update:open': [open: boolean]; changed: [] }>()

const state = ref<GoodreadsReadSyncState | null>(null)
const loading = ref(false)
const busy = ref(false)
const ticked = ref<Set<number>>(new Set())

const marking = computed(() => (state.value?.toMark.length ?? 0) + ticked.value.size)
const allTicked = computed(() => !!state.value && state.value.setByHand.length > 0 && ticked.value.size === state.value.setByHand.length)
const stateLabel = computed(() => {
  const current = state.value
  if (!current) return ''
  if (current.state === 'on') return props.gt('readSync.stateOn', { date: formatDate(new Date(current.confirmedAt!)) })
  return props.gt(current.state === 'off' ? 'readSync.stateOff' : 'readSync.statePending')
})

async function load(): Promise<void> {
  loading.value = true
  try {
    state.value = await fetchGoodreadsReadSync()
    ticked.value = new Set()
  } catch (reason) {
    toast.error(errorMessage(reason, 'goodreads.readSync.loadFailed'))
  } finally {
    loading.value = false
  }
}

function toggle(bookId: number): void {
  const next = new Set(ticked.value)
  if (next.has(bookId)) next.delete(bookId)
  else next.add(bookId)
  ticked.value = next
}

function handleToggleAll(): void {
  ticked.value = allTicked.value ? new Set() : new Set(state.value?.setByHand.map((entry) => entry.bookId) ?? [])
}

async function handleConfirm(): Promise<void> {
  busy.value = true
  try {
    const result = await confirmGoodreadsReadSync([...ticked.value])
    state.value = result.state
    ticked.value = new Set()
    toast.success(props.gt('readSync.confirmed', { count: result.marked }))
    emit('changed')
  } catch (reason) {
    toast.error(errorMessage(reason, 'goodreads.readSync.confirmFailed'))
  } finally {
    busy.value = false
  }
}

async function handleTurnOff(): Promise<void> {
  busy.value = true
  try {
    state.value = await turnOffGoodreadsReadSync()
    toast.success(props.gt('readSync.turnedOff'))
  } catch (reason) {
    toast.error(errorMessage(reason, 'goodreads.readSync.offFailed'))
  } finally {
    busy.value = false
  }
}

function handleOpen(open: boolean): void {
  emit('update:open', open)
}

function handleOpened(): void {
  void load()
}
</script>

<template>
  <FormSheet
    :open="open"
    :title="gt('readSync.title')"
    :description="gt('readSync.description')"
    :busy="busy"
    :submit-label="gt('readSync.confirm', { count: marking })"
    :submit-disabled="loading || !state || marking === 0"
    submit-test-id="goodreads-read-sync-confirm"
    data-testid="goodreads-read-sync"
    @update:open="handleOpen"
    @opened="handleOpened"
    @submit="handleConfirm"
  >
    <div v-if="loading || !state" class="flex flex-col gap-2" aria-busy="true">
      <Skeleton v-for="n in 4" :key="n" class="h-8 w-full" />
    </div>
    <div v-else class="flex flex-col gap-5">
      <p class="text-sm text-muted-foreground" data-testid="goodreads-read-sync-state">{{ stateLabel }}</p>

      <section class="flex flex-col gap-2">
        <h3 class="text-sm font-semibold">{{ gt('readSync.toMark', { count: state.toMark.length }) }}</h3>
        <p v-if="state.toMark.length === 0" class="text-sm text-muted-foreground">{{ gt('readSync.nothingToMark') }}</p>
        <ul v-else class="flex flex-col divide-y divide-border rounded-md border" data-testid="goodreads-read-sync-to-mark">
          <li v-for="entry in state.toMark" :key="entry.bookId" class="px-3 py-2 text-sm">
            <p class="font-medium">{{ entry.title }}</p>
            <p v-if="entry.goodreadsTitle !== entry.title" class="text-xs text-muted-foreground">{{ entry.goodreadsTitle }}</p>
          </li>
        </ul>
      </section>

      <section v-if="state.setByHand.length > 0" class="flex flex-col gap-2" data-testid="goodreads-read-sync-by-hand">
        <div class="flex items-center justify-between gap-2">
          <h3 class="text-sm font-semibold">{{ gt('readSync.setByHand', { count: state.setByHand.length }) }}</h3>
          <Button size="sm" variant="ghost" data-testid="goodreads-read-sync-tick-all" @click="handleToggleAll">
            {{ allTicked ? gt('readSync.untickAll') : gt('readSync.tickAll') }}
          </Button>
        </div>
        <p class="text-xs text-muted-foreground">{{ gt('readSync.setByHandHint') }}</p>
        <ul class="flex flex-col divide-y divide-border rounded-md border">
          <li v-for="entry in state.setByHand" :key="entry.bookId">
            <label class="flex cursor-pointer items-start gap-3 px-3 py-2 text-sm">
              <input
                type="checkbox"
                class="mt-0.5 size-4 accent-primary"
                :checked="ticked.has(entry.bookId)"
                :data-testid="`goodreads-read-sync-tick-${entry.bookId}`"
                @change="toggle(entry.bookId)"
              />
              <span class="min-w-0">
                <span class="block font-medium">{{ entry.title }}</span>
                <span v-if="entry.setOn" class="block text-xs text-muted-foreground">{{
                  gt('readSync.setOn', { date: formatDate(new Date(entry.setOn)) })
                }}</span>
              </span>
            </label>
          </li>
        </ul>
      </section>

      <section class="flex flex-col gap-2">
        <h3 class="text-sm font-semibold">{{ gt('readSync.log') }}</h3>
        <p v-if="state.log.length === 0" class="text-sm text-muted-foreground">{{ gt('readSync.logEmpty') }}</p>
        <ul v-else class="flex flex-col divide-y divide-border rounded-md border" data-testid="goodreads-read-sync-log">
          <li v-for="change in state.log" :key="`${change.at}-${change.bookId}-${change.title}`" class="flex items-start justify-between gap-3 px-3 py-2 text-sm">
            <span class="min-w-0">
              <span class="block font-medium">{{ change.title }}</span>
              <span class="block text-xs text-muted-foreground">{{
                gt('readSync.logLine', { from: change.from ?? gt('readSync.noStatus'), date: formatDateTime(new Date(change.at)) })
              }}</span>
            </span>
            <Badge variant="outline" class="shrink-0">{{ gt(`readSync.triggers.${change.trigger}`) }}</Badge>
          </li>
        </ul>
      </section>
    </div>

    <template #footer-start>
      <Button v-if="state?.state === 'on'" variant="outline" :disabled="busy" data-testid="goodreads-read-sync-off" @click="handleTurnOff">
        {{ gt('readSync.turnOff') }}
      </Button>
    </template>
  </FormSheet>
</template>
