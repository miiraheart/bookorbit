import type { BookFileExtensionHistory, BookFileExtensionPreview, BookFileExtensionRunStarted, StartBookFileExtensionRun } from '@bookorbit/types'

import { apiJson, jsonBody } from '@/lib/api-json'

const BASE = '/api/v1/book-files/extension-fixes'

export function getFileTypePreview(): Promise<BookFileExtensionPreview> {
  return apiJson(`${BASE}/preview`, undefined, 'tools.fileTypes.errors.load')
}

export function getFileTypeHistory(): Promise<BookFileExtensionHistory> {
  return apiJson(`${BASE}/history`, undefined, 'tools.fileTypes.errors.load')
}

export function startFileTypeRenames(body: StartBookFileExtensionRun): Promise<BookFileExtensionRunStarted> {
  return apiJson(`${BASE}/runs`, jsonBody('POST', body), 'tools.fileTypes.errors.start')
}

export function undoFileTypeRenames(runId: string): Promise<BookFileExtensionRunStarted> {
  return apiJson(`${BASE}/runs/${encodeURIComponent(runId)}/undo`, { method: 'POST' }, 'tools.fileTypes.errors.undo')
}
