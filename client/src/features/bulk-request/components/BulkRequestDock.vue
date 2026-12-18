<script setup lang="ts">
import { BULK_REQUEST_ACTIONS, MAX_BULK_REQUEST_ITEMS, type BulkRequestAction, type BulkRequestItemPayload } from '@bookorbit/types'
import type { BulkSelection } from '../composables/useBulkSelection'
import { useBulkRequestRun } from '../composables/useBulkRequestRun'
import BulkRequestBar from './BulkRequestBar.vue'
import BulkResultSheet from './BulkResultSheet.vue'
import BulkRequestConfirm from './BulkRequestConfirm.vue'

/**
 * Select mode's bar and the result sheet for one page. `pageItems` are the payloads of every book
 * the page shows that could be asked for, for "select all on this page".
 */
const props = withDefaults(defineProps<{ selection: BulkSelection; pageItems: BulkRequestItemPayload[]; actions?: readonly BulkRequestAction[] }>(), {
  actions: () => BULK_REQUEST_ACTIONS,
})
const emit = defineEmits<{ sent: [] }>()
const run = useBulkRequestRun()

async function handleRun(action: BulkRequestAction) {
  if (await run.send(action, props.selection.items.value)) {
    props.selection.stop()
    emit('sent')
  }
}

function handleSelectPage() {
  props.selection.selectAll(props.pageItems.slice(0, MAX_BULK_REQUEST_ITEMS))
}

function handleClear() {
  props.selection.clear()
}

function handleClose() {
  run.close()
}
function handleConfirmSend() {
  run.confirm()
}

function handleCancelSend() {
  run.cancel()
}
</script>

<template>
  <BulkRequestBar
    v-if="selection.selecting.value"
    :count="selection.count.value"
    :busy="run.sending.value"
    :can-select-page="pageItems.length > 0"
    :actions="actions"
    @select-page="handleSelectPage"
    @clear="handleClear"
    @run="handleRun"
  />
  <BulkResultSheet :batch="run.batch.value" :open="run.open.value" @close="handleClose" />
  <BulkRequestConfirm :confirmation="run.confirming.value" @confirm="handleConfirmSend" @cancel="handleCancelSend" />
</template>
