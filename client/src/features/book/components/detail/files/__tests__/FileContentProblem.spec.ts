import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import type { BookFileContentProblem } from '@bookorbit/types'

import type { FileGroup, TreeFile } from '@/features/book/composables/useBookFileTree'
import FileDetailCard from '../FileDetailCard.vue'
import FileListCard from '../FileListCard.vue'

function epub(id: number, contentProblem: BookFileContentProblem | null): TreeFile {
  return {
    id,
    format: 'epub',
    role: 'content',
    sizeBytes: 1024,
    absolutePath: `/books/Therapy/book-${id}.epub`,
    createdAt: '2026-12-01T00:00:00.000Z',
    filename: `book-${id}.epub`,
    durationSeconds: null,
    mediaOverlay: null,
    contentProblem,
    formatKey: 'epub',
    editionKey: 'epub',
    group: 'ebook',
    leaf: `book-${id}.epub`,
    display: `book-${id}.epub`,
    track: null,
    progress: null,
    openable: true,
    isAudio: false,
  }
}

function listCard(files: TreeFile[]) {
  const groups: FileGroup[] = [{ key: 'ebook', label: 'Ebook', stem: '', files }]
  return mount(FileListCard, {
    props: { groups, selectedId: null, runtimeLabel: null, canDownload: false, canEdit: false, canDelete: false },
  })
}

function detailCard(file: TreeFile) {
  return mount(FileDetailCard, {
    props: {
      file,
      audioFiles: [],
      isMultiTrackAudio: false,
      runtimeSeconds: null,
      isWriteTarget: false,
      canDownload: false,
      canEdit: false,
      canDelete: false,
    },
  })
}

describe('a file named as an EPUB that is not one', () => {
  it.each([
    ['pdf', 'PDF inside'],
    ['mobi', 'Kindle file'],
    ['cut-off', 'Cut off'],
    ['not-epub', 'Not an EPUB'],
  ] as const)('labels a %s file in its row', (problem, label) => {
    const wrapper = listCard([epub(1, problem)])

    expect(wrapper.find('[data-slot="badge"]').text()).toBe(label)
  })

  it('shows no label for a readable EPUB', () => {
    const wrapper = listCard([epub(1, null)])

    expect(wrapper.find('[data-slot="badge"]').exists()).toBe(false)
  })

  it('explains the problem in full on the selected file', () => {
    const wrapper = detailCard(epub(1, 'pdf'))

    expect(wrapper.get('[role="note"]').text()).toBe(
      'This file is named .epub but holds a PDF, so it cannot open as an EPUB. Rename it to .pdf or replace it with a real EPUB.',
    )
  })

  it('shows no explanation for a readable EPUB', () => {
    const wrapper = detailCard(epub(1, null))

    expect(wrapper.find('[role="note"]').exists()).toBe(false)
  })
})
