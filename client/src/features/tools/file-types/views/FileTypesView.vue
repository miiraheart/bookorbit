<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { AlertCircle, FileCog, Loader2 } from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import type { BookFileExtensionBatch } from '@bookorbit/types'

import EmptyState from '@/components/EmptyState.vue'
import { Button } from '@/components/ui/button'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import { Skeleton } from '@/components/ui/skeleton'
import { usePermissions } from '@/features/auth/composables/usePermissions'
import SelectionCheckbox from '@/features/tools/bulk-rename/components/SelectionCheckbox.vue'
import { useFileTypeFixes } from '../../composables/useFileTypeFixes'
import FileTypeBatchList from '../components/FileTypeBatchList.vue'
import FileTypeRow from '../components/FileTypeRow.vue'

const { t } = useI18n()
const { hasPermission, isDemoRestrictedAccount } = usePermissions()
const fixes = useFileTypeFixes()
const confirmOpen = ref(false)
const pendingUndo = ref<BookFileExtensionBatch | null>(null)

const canUseTool = computed(() => hasPermission('manage_libraries'))
const canRename = computed(() => canUseTool.value && !isDemoRestrictedAccount.value)
const nothingToShow = computed(() => fixes.loaded.value && fixes.items.value.length === 0 && fixes.batches.value.length === 0)
const selectAllState = computed(() => (fixes.allReadySelected.value ? 'all' : fixes.selectionCount.value > 0 ? 'some' : 'none'))
const busy = computed(() => fixes.starting.value || fixes.undoingBatchId.value !== null)
const undoCount = computed(() => pendingUndo.value?.undoable ?? 0)

onMounted(() => {
  if (canUseTool.value) void fixes.load()
})

function handleToggle(fileId: number): void {
  fixes.toggle(fileId)
}

function handleToggleAll(): void {
  fixes.toggleAll()
}

function handleRequestRename(): void {
  confirmOpen.value = true
}

function handleCancelRename(): void {
  confirmOpen.value = false
}

async function handleConfirmRename(): Promise<void> {
  if (await fixes.renameSelected()) confirmOpen.value = false
}

function handleUndo(batchId: string): void {
  pendingUndo.value = fixes.batches.value.find((batch) => batch.batchId === batchId) ?? null
}

function handleCancelUndo(): void {
  pendingUndo.value = null
}

async function handleConfirmUndo(): Promise<void> {
  const batch = pendingUndo.value
  if (batch && (await fixes.undo(batch.batchId))) pendingUndo.value = null
}
</script>

<template>
  <div v-if="!canUseTool" role="alert" class="rounded-lg border border-border bg-card p-6 text-sm text-muted-foreground">
    {{ t('tools.fileTypes.accessDenied') }}
  </div>

  <div v-else class="flex h-full min-h-0 w-full flex-col gap-4 overflow-y-auto pr-1">
    <section class="space-y-1">
      <h2 class="text-base font-semibold text-foreground">{{ t('tools.fileTypes.title') }}</h2>
      <p class="max-w-3xl text-sm text-muted-foreground">{{ t('tools.fileTypes.intro') }}</p>
      <p class="max-w-3xl text-xs text-muted-foreground">{{ t('tools.fileTypes.devices') }}</p>
    </section>

    <div
      v-if="fixes.error.value"
      role="alert"
      class="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive"
    >
      <AlertCircle class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span>{{ fixes.error.value }}</span>
    </div>

    <div v-if="!fixes.loaded.value" class="space-y-2" :aria-label="t('common.loading')">
      <Skeleton v-for="index in 4" :key="index" class="h-16 w-full rounded-lg" />
    </div>

    <EmptyState v-else-if="nothingToShow" icon="FileCheck" :title="t('tools.fileTypes.empty.title')" :hint="t('tools.fileTypes.empty.hint')" />

    <template v-else>
      <section v-if="fixes.items.value.length > 0" class="space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-3">
            <SelectionCheckbox
              v-if="fixes.readyItems.value.length > 0 && canRename"
              :state="selectAllState"
              :label="t('tools.fileTypes.selectAll')"
              @toggle="handleToggleAll"
            />
            <p class="text-sm text-muted-foreground" aria-live="polite">
              {{ t('tools.fileTypes.found', { count: fixes.items.value.length, ready: fixes.readyItems.value.length }) }}
            </p>
          </div>
          <Button v-if="canRename" size="sm" :disabled="fixes.selectionCount.value === 0 || busy" @click="handleRequestRename">
            <Loader2 v-if="fixes.starting.value" class="animate-spin" aria-hidden="true" />
            <FileCog v-else aria-hidden="true" />
            {{ t('tools.fileTypes.rename', { count: fixes.selectionCount.value }) }}
          </Button>
        </div>
        <p v-if="fixes.preview.value?.truncated" class="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
          {{ t('tools.fileTypes.truncated') }}
        </p>
        <ul class="divide-y divide-border rounded-lg border border-border bg-card">
          <FileTypeRow
            v-for="item in fixes.items.value"
            :key="item.fileId"
            :item="item"
            :selected="fixes.selectedIds.value.has(item.fileId)"
            :disabled="busy || !canRename"
            @toggle="handleToggle"
          />
        </ul>
      </section>
      <p v-else class="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">{{ t('tools.fileTypes.empty.title') }}</p>

      <FileTypeBatchList
        v-if="fixes.batches.value.length > 0"
        :batches="fixes.batches.value"
        :undoing-batch-id="fixes.undoingBatchId.value"
        :disabled="busy || !canRename"
        @undo="handleUndo"
      />
    </template>

    <ConfirmDialog
      :open="confirmOpen"
      :title="t('tools.fileTypes.confirm.title', { count: fixes.selectionCount.value })"
      :description="t('tools.fileTypes.confirm.description', { count: fixes.selectionCount.value })"
      :confirm-label="t('tools.fileTypes.confirm.action', { count: fixes.selectionCount.value })"
      :cancel-label="t('tools.fileTypes.confirm.cancel')"
      :busy="fixes.starting.value"
      :destructive="false"
      @confirm="handleConfirmRename"
      @cancel="handleCancelRename"
    />

    <ConfirmDialog
      :open="pendingUndo !== null"
      :title="t('tools.fileTypes.undoConfirm.title', { count: undoCount })"
      :description="t('tools.fileTypes.undoConfirm.description', { count: undoCount })"
      :confirm-label="t('tools.fileTypes.undoConfirm.action', { count: undoCount })"
      :cancel-label="t('tools.fileTypes.undoConfirm.cancel')"
      :busy="fixes.undoingBatchId.value !== null"
      :destructive="false"
      @confirm="handleConfirmUndo"
      @cancel="handleCancelUndo"
    />
  </div>
</template>
