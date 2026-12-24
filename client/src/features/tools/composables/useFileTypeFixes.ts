import { computed, onScopeDispose, ref } from 'vue'
import type { BookFileExtensionBatch, BookFileExtensionPreview, BookFileExtensionPreviewItem } from '@bookorbit/types'

import { toastWithJobsLink } from '@/features/jobs/lib/bulk-runs'
import { errorMessage } from '@/lib/api-json'
import { getFileTypeHistory, getFileTypePreview, startFileTypeRenames, undoFileTypeRenames } from '../api/book-file-extension'

/** While a rename waits or runs, the list reloads this often so each row moves on its own. */
const IN_PROGRESS_REFRESH_MS = 3000

/**
 * Files named `.epub` that hold another format: the preview of each rename, the confirmed run, and
 * past batches with their undo. Every file the preview can rename starts selected.
 */
export function useFileTypeFixes() {
  const preview = ref<BookFileExtensionPreview | null>(null)
  const batches = ref<BookFileExtensionBatch[]>([])
  const loading = ref(false)
  const loaded = ref(false)
  const error = ref<string | null>(null)
  const starting = ref(false)
  const undoingBatchId = ref<string | null>(null)
  const selectedIds = ref<Set<number>>(new Set())
  let refreshTimer: ReturnType<typeof setTimeout> | null = null

  const items = computed<BookFileExtensionPreviewItem[]>(() => preview.value?.items ?? [])
  const readyItems = computed(() => items.value.filter((item) => item.status === 'ready'))
  const renamableCount = computed(() => items.value.filter((item) => item.newRelPath !== null).length)
  const selectionCount = computed(() => readyItems.value.filter((item) => selectedIds.value.has(item.fileId)).length)
  const allReadySelected = computed(() => readyItems.value.length > 0 && selectionCount.value === readyItems.value.length)
  const inProgress = computed(() => items.value.some((item) => item.status === 'in-progress'))

  function scheduleRefresh(): void {
    if (refreshTimer) clearTimeout(refreshTimer)
    refreshTimer = inProgress.value ? setTimeout(() => void load({ quiet: true }), IN_PROGRESS_REFRESH_MS) : null
  }

  async function load(options: { quiet?: boolean } = {}): Promise<void> {
    if (!options.quiet) loading.value = true
    try {
      const [nextPreview, history] = await Promise.all([getFileTypePreview(), getFileTypeHistory()])
      const previouslyReady = new Set(readyItems.value.map((item) => item.fileId))
      preview.value = nextPreview
      batches.value = history.batches
      const next = new Set<number>()
      for (const item of nextPreview.items) {
        if (item.status !== 'ready') continue
        if (!loaded.value || !previouslyReady.has(item.fileId) || selectedIds.value.has(item.fileId)) next.add(item.fileId)
      }
      selectedIds.value = next
      error.value = null
      loaded.value = true
    } catch (cause) {
      error.value = errorMessage(cause, 'tools.fileTypes.errors.load')
    } finally {
      loading.value = false
      scheduleRefresh()
    }
  }

  function toggle(fileId: number): void {
    const next = new Set(selectedIds.value)
    if (next.has(fileId)) next.delete(fileId)
    else next.add(fileId)
    selectedIds.value = next
  }

  function toggleAll(): void {
    selectedIds.value = allReadySelected.value ? new Set() : new Set(readyItems.value.map((item) => item.fileId))
  }

  async function renameSelected(): Promise<boolean> {
    const fileIds = readyItems.value.filter((item) => selectedIds.value.has(item.fileId)).map((item) => item.fileId)
    if (fileIds.length === 0) return false
    starting.value = true
    try {
      await startFileTypeRenames({ fileIds })
      toastWithJobsLink('info', 'tools.fileTypes.toast.started')
      await load({ quiet: true })
      return true
    } catch (cause) {
      error.value = errorMessage(cause, 'tools.fileTypes.errors.start')
      return false
    } finally {
      starting.value = false
    }
  }

  async function undo(batchId: string): Promise<boolean> {
    undoingBatchId.value = batchId
    try {
      await undoFileTypeRenames(batchId)
      toastWithJobsLink('info', 'tools.fileTypes.toast.undoStarted')
      await load({ quiet: true })
      return true
    } catch (cause) {
      error.value = errorMessage(cause, 'tools.fileTypes.errors.undo')
      return false
    } finally {
      undoingBatchId.value = null
    }
  }

  onScopeDispose(() => {
    if (refreshTimer) clearTimeout(refreshTimer)
  })

  return {
    preview,
    items,
    batches,
    loading,
    loaded,
    error,
    starting,
    undoingBatchId,
    selectedIds,
    readyItems,
    renamableCount,
    selectionCount,
    allReadySelected,
    load,
    toggle,
    toggleAll,
    renameSelected,
    undo,
  }
}
