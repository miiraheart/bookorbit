import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import type { IndexerPluginBackup, IndexerPluginBackupListResult, PluginRestoreResult } from '@bookorbit/types'

import { api } from '@/lib/api'
import { jobsFilterQuery } from '@/features/jobs/lib/jobs-filter'

const BASE_PATH = '/api/v1/admin/request-indexers/plugins/backups'

/**
 * The plugin file kept from before each plugin's last change, and putting it back.
 *
 * Kept by folder rather than by plugin type, because the plugin a restore is most needed for is
 * one that no longer loads, and such a plugin has a folder but no type the server can name.
 */
export function useIndexerPluginBackups(options: { afterRestore: () => Promise<void> }) {
  const { t } = useI18n()
  const backups = ref<IndexerPluginBackup[]>([])
  const restoring = ref<string | null>(null)
  const pendingRestore = ref<IndexerPluginBackup | null>(null)

  const backupByDirectory = computed(() => new Map(backups.value.map((backup) => [backup.directory, backup])))

  function backupFor(directory: string | undefined): IndexerPluginBackup | undefined {
    return directory ? backupByDirectory.value.get(directory) : undefined
  }

  /** The type's folder is the type's name unless the plugin was put in place by hand under another one. */
  function backupForType(type: string): IndexerPluginBackup | undefined {
    return backups.value.find((backup) => backup.type === type)
  }

  async function fetchBackups(): Promise<void> {
    try {
      const res = await api(BASE_PATH)
      if (!res.ok) return
      const result = (await res.json()) as Partial<IndexerPluginBackupListResult>
      if (Array.isArray(result.backups)) backups.value = result.backups
    } catch {
      // The list is a convenience on top of the page; without it there is simply no restore button.
    }
  }

  function askRestore(backup: IndexerPluginBackup) {
    pendingRestore.value = backup
  }

  function cancelRestore() {
    pendingRestore.value = null
  }

  function confirmRestore() {
    const backup = pendingRestore.value
    if (!backup) return
    pendingRestore.value = null
    void restore(backup)
  }

  /** A failed restore is a failed run on the Jobs page, with its reason; this opens it there. */
  function openFailedPluginRuns(): void {
    const query = jobsFilterQuery({ view: 'failed', type: 'indexer-plugin' })
    void import('@/router').then(({ default: router }) => router.push({ name: 'jobs-activity', query }))
  }

  async function restore(backup: IndexerPluginBackup): Promise<void> {
    restoring.value = backup.directory
    try {
      const res = await api(`${BASE_PATH}/${encodeURIComponent(backup.directory)}/restore`, { method: 'POST' })
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { message?: string | string[] }
        const message = Array.isArray(body.message) ? body.message[0] : body.message
        toast.error(message ?? t('settings.system.requests.indexers.plugins.restoreFailed'), {
          action: { label: t('jobsArea.bulk.openJobs'), onClick: openFailedPluginRuns },
        })
        return
      }
      const result = (await res.json()) as PluginRestoreResult
      const restored = result.version
        ? t('settings.system.requests.indexers.plugins.restoredVersion', { label: result.label, version: result.version })
        : t('settings.system.requests.indexers.plugins.restored', { label: result.label })
      toast.success(
        restored,
        result.autoUpdateTurnedOff ? { description: t('settings.system.requests.indexers.plugins.restoredAutoUpdateOff') } : undefined,
      )
      await options.afterRestore()
    } catch {
      toast.error(t('settings.system.requests.indexers.plugins.restoreFailed'))
    } finally {
      restoring.value = null
    }
  }

  return { backups, restoring, pendingRestore, backupFor, backupForType, fetchBackups, askRestore, cancelRestore, confirmRestore }
}
