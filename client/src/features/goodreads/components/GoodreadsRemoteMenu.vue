<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { MoreHorizontal, MoreVertical } from '@lucide/vue'
import type { BookRequestMediaKind, GoodreadsShelfRow } from '@bookorbit/types'
import { DropdownMenu, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import BulkResultSheet from '@/features/bulk-request/components/BulkResultSheet.vue'
import { useBulkRequestRun } from '@/features/bulk-request/composables/useBulkRequestRun'
import { useGoodreadsBulkPayloads } from '@/features/bulk-request/composables/useGoodreadsBulkPayloads'
import { GOODREADS_MESSAGE_ROOT } from '../i18n'
import GoodreadsRemoteMenuContent from './GoodreadsRemoteMenuContent.vue'
import type { ReadAlongAccess } from '../composables/useReadAlongAccess'

type MenuVariant = 'overlay' | 'label' | 'row'

/** The kebab of a Goodreads book that is not in the library, shared by its card and its list row. */
const props = defineProps<{
  row: GoodreadsShelfRow
  canRequest: boolean
  busy?: boolean
  selected?: boolean
  readAlongAccess?: ReadAlongAccess | null
  variant: MenuVariant
  /** A row outside a shelf: nothing to select. */
  plain?: boolean
}>()

const emit = defineEmits<{ request: [kind: BookRequestMediaKind]; readAlong: []; info: []; toggle: [] }>()

const { t } = useI18n()
function gt(key: string, params: Record<string, unknown> = {}): string {
  return t(`${GOODREADS_MESSAGE_ROOT}.${key}`, params)
}
const completeRun = useBulkRequestRun()
const { payloadFor } = useGoodreadsBulkPayloads()

const TRIGGER_CLASS: Record<MenuVariant, string> = {
  overlay: 'px-0.75 py-1.5 rounded-md bg-black/40 hover:bg-white/30 transition-colors text-white shrink-0',
  label: 'shrink-0 p-0.5 rounded-xs text-muted-foreground hover:text-foreground transition-colors',
  row: 'p-1 rounded-xs hover:bg-muted transition-colors text-muted-foreground hover:text-foreground',
}

function handleComplete() {
  void completeRun.send('complete', [payloadFor(props.row)])
}

function handleRequest(kind: BookRequestMediaKind) {
  emit('request', kind)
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
  <DropdownMenu>
    <DropdownMenuTrigger as-child>
      <button
        type="button"
        :class="TRIGGER_CLASS[variant]"
        :aria-label="gt('moreActions', { title: row.title })"
        data-testid="goodreads-remote-kebab"
        @click.stop
      >
        <MoreHorizontal v-if="variant === 'row'" class="size-4" aria-hidden="true" />
        <MoreVertical v-else class="size-3.5" aria-hidden="true" />
      </button>
    </DropdownMenuTrigger>
    <GoodreadsRemoteMenuContent
      :row="row"
      :can-request="canRequest"
      :busy="busy"
      :selected="selected"
      :read-along-access="readAlongAccess"
      :plain="plain"
      :completing="completeRun.sending.value"
      @request="handleRequest"
      @read-along="handleReadAlong"
      @info="handleInfo"
      @toggle="handleToggle"
      @complete="handleComplete"
    >
      <slot />
    </GoodreadsRemoteMenuContent>
  </DropdownMenu>
  <BulkResultSheet v-if="completeRun.batch.value" :batch="completeRun.batch.value" :open="completeRun.open.value" @close="completeRun.close" />
</template>
