<script setup lang="ts">
import { watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { BULK_REQUEST_ACTIONS, MAX_BULK_REQUEST_ITEMS, type BulkRequestAction, type BulkRequestItemPayload } from '@bookorbit/types'
import type { BulkSelection } from '../composables/useBulkSelection'
import { useBulkRequestRun } from '../composables/useBulkRequestRun'
import { BULK_REQUEST_MESSAGE_ROOT, installBulkRequestMessages } from '../i18n'
import { batchDone } from '../lib/result'
import BulkRequestBar from './BulkRequestBar.vue'
import BulkResultSheet from './BulkResultSheet.vue'

/**
 * Select mode's bar and the result sheet for one page. `pageItems` are the payloads of every book
 * the page shows that could be asked for, for "select all on this page".
 */
const props = withDefaults(defineProps<{ selection: BulkSelection; pageItems: BulkRequestItemPayload[]; actions?: readonly BulkRequestAction[] }>(), {
  actions: () => BULK_REQUEST_ACTIONS,
})
/** `sent` once the batch is queued; `finished` once every book of it was worked, when its requests all exist. */
const emit = defineEmits<{ sent: []; finished: [] }>()
installBulkRequestMessages()
const { t } = useI18n()
const run = useBulkRequestRun()

watch(run.batch, (next, previous) => {
  if (next && batchDone(next) && !(previous?.id === next.id && batchDone(previous))) emit('finished')
})

async function handleRun(action: BulkRequestAction) {
  if (await run.send(action, props.selection.items.value)) {
    props.selection.stop()
    emit('sent')
  }
}

function handleSelectPage() {
  if (!props.selection.selectAll(props.pageItems)) toast.error(t(`${BULK_REQUEST_MESSAGE_ROOT}.tooMany`, { max: MAX_BULK_REQUEST_ITEMS }))
}

function handleClear() {
  props.selection.clear()
}

function handleClose() {
  run.close()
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
</template>
