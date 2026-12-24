import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { computed, ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import type { BookFileExtensionBatch, BookFileExtensionPreview, BookFileExtensionPreviewItem } from '@bookorbit/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const permissions = ref<string[]>(['manage_libraries'])

vi.mock('@/features/auth/composables/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: (name: string) => permissions.value.includes(name), isDemoRestrictedAccount: computed(() => false) }),
}))

vi.mock('../../api/book-file-extension', () => ({
  getFileTypePreview: vi.fn<(...args: unknown[]) => unknown>(),
  getFileTypeHistory: vi.fn<(...args: unknown[]) => unknown>(),
  startFileTypeRenames: vi.fn<(...args: unknown[]) => unknown>(),
  undoFileTypeRenames: vi.fn<(...args: unknown[]) => unknown>(),
}))

vi.mock('vue-sonner', () => ({ toast: { info: vi.fn<(...args: unknown[]) => void>(), error: vi.fn<(...args: unknown[]) => void>() } }))

import { toast } from 'vue-sonner'
import { i18n } from '@/i18n'
import * as api from '../../api/book-file-extension'
import FileTypesView from './FileTypesView.vue'

function item(fileId: number, overrides: Partial<BookFileExtensionPreviewItem> = {}): BookFileExtensionPreviewItem {
  return {
    fileId,
    bookId: fileId * 10,
    title: `Book ${fileId}`,
    libraryId: 1,
    libraryName: 'Read Later',
    contentProblem: 'pdf',
    currentRelPath: `Book ${fileId}.epub`,
    newRelPath: `Book ${fileId}.pdf`,
    newFormat: 'pdf',
    status: 'ready',
    ...overrides,
  }
}

function preview(items: BookFileExtensionPreviewItem[]): BookFileExtensionPreview {
  const totalByStatus = {
    ready: 0,
    'target-exists': 0,
    'library-read-only': 0,
    'format-not-allowed': 0,
    'file-missing': 0,
    'in-progress': 0,
    'not-renamable': 0,
  }
  for (const entry of items) totalByStatus[entry.status]++
  return { items, truncated: false, totalByStatus }
}

const batch: BookFileExtensionBatch = {
  batchId: '0b5c3a52-38f0-4a7e-9d2e-6c1f1b3f8a11',
  createdAt: '2026-12-23T10:00:00.000Z',
  requestedBy: 'mira',
  renamed: 1,
  undone: 0,
  undoable: 1,
  canUndo: true,
  records: [
    {
      id: 1,
      fileId: 5,
      bookId: 50,
      title: 'Old one',
      oldRelPath: 'Old one.epub',
      newRelPath: 'Old one.pdf',
      status: 'renamed',
      code: null,
      renamedAt: '2026-12-23T10:00:01.000Z',
      undoneAt: null,
    },
  ],
}

let wrapper: VueWrapper | null = null

async function mountView(): Promise<VueWrapper> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/book/:bookId', name: 'book-detail', component: { template: '<div />' } }],
  })
  wrapper = mount(FileTypesView, {
    global: {
      plugins: [router],
      stubs: {
        ConfirmDialog: {
          props: ['open', 'title'],
          emits: ['confirm', 'cancel'],
          template: '<div v-if="open" data-test="confirm"><button data-test="confirm-yes" @click="$emit(\'confirm\')">{{ title }}</button></div>',
        },
      },
    },
  })
  await flushPromises()
  return wrapper
}

describe('FileTypesView', () => {
  beforeEach(() => {
    permissions.value = ['manage_libraries']
    vi.mocked(api.getFileTypeHistory).mockResolvedValue({ batches: [] })
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    vi.clearAllMocks()
  })

  it('lists every file with its old and new name, and says why one cannot be renamed', async () => {
    vi.mocked(api.getFileTypePreview).mockResolvedValue(
      preview([
        item(1),
        item(2, { status: 'target-exists' }),
        item(3, { contentProblem: 'cut-off', newRelPath: null, newFormat: null, status: 'not-renamable' }),
      ]),
    )
    const view = await mountView()

    const rows = view.findAll('li[data-status]')
    expect(rows.map((row) => row.attributes('data-status'))).toEqual(['ready', 'target-exists', 'not-renamable'])
    expect(rows[0]!.text()).toContain('Book 1')
    expect(rows[0]!.text()).toContain(i18n.global.t('tools.fileTypes.status.ready'))
    expect(rows[1]!.text()).toContain(i18n.global.t('tools.fileTypes.reason.target-exists'))
    expect(rows[2]!.text()).toContain(i18n.global.t('tools.fileTypes.reason.not-renamable'))
    expect(rows[0]!.find('[role="checkbox"]').exists()).toBe(true)
    expect(rows[1]!.find('[role="checkbox"]').exists()).toBe(false)
  })

  it('renames the selected files after the confirm, then points to Jobs', async () => {
    vi.mocked(api.getFileTypePreview).mockResolvedValue(preview([item(1), item(2)]))
    vi.mocked(api.startFileTypeRenames).mockResolvedValue({ runId: 'r', total: 1 })
    const view = await mountView()

    await view.findAll('li[data-status] [role="checkbox"]')[1]!.trigger('click')
    const renameButton = view.findAll('button').find((button) => button.text() === i18n.global.t('tools.fileTypes.rename', { count: 1 }))!
    await renameButton.trigger('click')
    await view.find('[data-test="confirm-yes"]').trigger('click')
    await flushPromises()

    expect(api.startFileTypeRenames).toHaveBeenCalledWith({ fileIds: [1] })
    expect(toast.info).toHaveBeenCalledWith(i18n.global.t('tools.fileTypes.toast.started'), expect.anything())
  })

  it('shows past renames with an Undo for the batch, which runs only after the confirm', async () => {
    vi.mocked(api.getFileTypePreview).mockResolvedValue(preview([]))
    vi.mocked(api.getFileTypeHistory).mockResolvedValue({ batches: [batch] })
    vi.mocked(api.undoFileTypeRenames).mockResolvedValue({ runId: 'u', total: 1 })
    const view = await mountView()

    const undo = view.findAll('button').find((button) => button.text() === i18n.global.t('tools.fileTypes.history.undo'))!
    await undo.trigger('click')
    await flushPromises()
    expect(api.undoFileTypeRenames).not.toHaveBeenCalled()
    expect(view.find('[data-test="confirm"]').text()).toBe(i18n.global.t('tools.fileTypes.undoConfirm.title', { count: 1 }))

    await view.find('[data-test="confirm-yes"]').trigger('click')
    await flushPromises()

    expect(api.undoFileTypeRenames).toHaveBeenCalledWith(batch.batchId)
    expect(view.text()).toContain(i18n.global.t('tools.fileTypes.recordStatus.renamed'))
  })

  it('never adds a file to the selection on its own once the list has loaded', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      vi.mocked(api.getFileTypePreview)
        .mockResolvedValueOnce(preview([item(1), item(2, { status: 'in-progress' })]))
        .mockResolvedValue(preview([item(1), item(2)]))
      const view = await mountView()

      await vi.advanceTimersByTimeAsync(3000)
      await flushPromises()

      expect(api.getFileTypePreview).toHaveBeenCalledTimes(2)
      const labels = view.findAll('button').map((button) => button.text())
      expect(labels).toContain(i18n.global.t('tools.fileTypes.rename', { count: 1 }))
    } finally {
      vi.useRealTimers()
    }
  })

  it('says so when every file already has its real extension', async () => {
    vi.mocked(api.getFileTypePreview).mockResolvedValue(preview([]))
    const view = await mountView()

    expect(view.text()).toContain(i18n.global.t('tools.fileTypes.empty.title'))
  })

  it('stays closed to an account that cannot manage libraries', async () => {
    permissions.value = []
    const view = await mountView()

    expect(view.find('[role="alert"]').text()).toBe(i18n.global.t('tools.fileTypes.accessDenied'))
    expect(api.getFileTypePreview).not.toHaveBeenCalled()
  })
})
