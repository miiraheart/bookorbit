<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Loader2, Trash2 } from '@lucide/vue'
import type { UnpairEbookResponse } from '@bookorbit/types'

import { Button } from '@/components/ui/button'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import { ApiError, errorMessage } from '@/lib/api-json'
import { deleteReadAlongFile } from '../api/read-along-pairs.api'
import { installReadAlongMarksMessages, READ_ALONG_MARKS_ROOT } from '../i18n'

installReadAlongMarksMessages()

/**
 * Shown after an unpair that left read-alongs made from the unpaired ebook. They keep working on
 * their own, so nothing is deleted unless the person asks for it here and confirms, since a
 * deleted file is gone for good.
 */
const props = defineProps<{ result: UnpairEbookResponse }>()
const emit = defineEmits<{ done: [deleted: boolean] }>()

const { t } = useI18n()
const deleting = ref(false)
const confirming = ref(false)
const error = ref<string | null>(null)
/** Files already deleted, so a retry after a partial failure only asks for the rest. */
const deletedIds = ref(new Set<number>())

const count = computed(() => props.result.readAlongs.length)
const names = computed(() => props.result.readAlongs.map((file) => file.filename).join(', '))
const remaining = computed(() => props.result.readAlongs.filter((file) => !deletedIds.value.has(file.fileId)))
const remainingNames = computed(() => remaining.value.map((file) => file.filename).join(', '))

function handleAskDelete(): void {
  if (deleting.value) return
  confirming.value = true
}

function handleCancelDelete(): void {
  confirming.value = false
}

async function handleDelete(): Promise<void> {
  if (deleting.value) return
  deleting.value = true
  error.value = null
  try {
    for (const file of remaining.value) {
      try {
        await deleteReadAlongFile(file.fileId)
      } catch (reason) {
        // Already gone, from another tab or an earlier try: that is what was asked for.
        if (!(reason instanceof ApiError && reason.status === 404)) throw reason
      }
      deletedIds.value = new Set([...deletedIds.value, file.fileId])
    }
    confirming.value = false
    emit('done', true)
  } catch (reason) {
    confirming.value = false
    error.value = errorMessage(reason, 'tools.readAlong.errors.deleteReadAlong')
  } finally {
    deleting.value = false
  }
}

function handleKeep(): void {
  emit('done', false)
}
</script>

<template>
  <div class="flex flex-col gap-2 rounded-lg border border-border bg-secondary px-3 py-2.5 text-[12.5px]" role="status" data-testid="unpair-offer">
    <p class="text-foreground">{{ t('tools.readAlong.unpair.kept', { count, names }) }}</p>
    <p v-if="!result.canDeleteReadAlong" class="text-muted-foreground">{{ t('tools.readAlong.unpair.cannotDelete') }}</p>
    <p v-if="error" class="text-destructive" role="alert">{{ error }}</p>
    <div class="flex flex-wrap gap-2">
      <Button
        v-if="result.canDeleteReadAlong"
        size="sm"
        variant="destructive"
        :disabled="deleting"
        data-testid="unpair-delete-read-along"
        @click="handleAskDelete"
      >
        <Loader2 v-if="deleting" class="animate-spin" aria-hidden="true" />
        <Trash2 v-else aria-hidden="true" />
        {{ t('tools.readAlong.unpair.delete', { count }) }}
      </Button>
      <Button size="sm" variant="outline" :disabled="deleting" data-testid="unpair-keep-read-along" @click="handleKeep">
        {{ t('tools.readAlong.unpair.keep', { count }) }}
      </Button>
    </div>
    <ConfirmDialog
      :open="confirming"
      :title="t(`${READ_ALONG_MARKS_ROOT}.unpairConfirm.title`, { count: remaining.length })"
      :description="t(`${READ_ALONG_MARKS_ROOT}.unpairConfirm.description`, { names: remainingNames })"
      :confirm-label="t(`${READ_ALONG_MARKS_ROOT}.unpairConfirm.confirm`, { count: remaining.length })"
      :cancel-label="t(`${READ_ALONG_MARKS_ROOT}.unpairConfirm.cancel`, { count: remaining.length })"
      :busy="deleting"
      @confirm="handleDelete"
      @cancel="handleCancelDelete"
    />
  </div>
</template>
