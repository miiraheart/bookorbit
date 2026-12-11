import type { RouteLocationRaw } from 'vue-router'
import { isAudioFormat, type BookCard, type BookFileRef, type PlaylistFormat } from '@bookorbit/types'

export type OpenableFormat = Exclude<PlaylistFormat, 'auto'>

const isContent = (file: BookFileRef) => file.role === 'content' && !!file.format
const isAudio = (file: BookFileRef) => isContent(file) && isAudioFormat(file.format!.toLowerCase())
const isEbook = (file: BookFileRef) => isContent(file) && !isAudio(file)

/** The formats a row can switch between, best first: a pair, then the audiobook, then the ebook. */
export function availableFormats(book: Pick<BookCard, 'files'>): OpenableFormat[] {
  const audio = book.files.some(isAudio)
  const ebook = book.files.some(isEbook)
  return [...(audio && ebook ? (['pair'] as const) : []), ...(audio ? (['audiobook'] as const) : []), ...(ebook ? (['ebook'] as const) : [])]
}

export function resolveFormat(book: Pick<BookCard, 'files'>, chosen: PlaylistFormat): OpenableFormat | null {
  const available = availableFormats(book)
  if (chosen !== 'auto' && available.includes(chosen)) return chosen
  return available[0] ?? null
}

/** The file a row opens: a pair opens the ebook, which plays along when the two are synced. */
export function fileFor(book: Pick<BookCard, 'files'>, format: OpenableFormat): BookFileRef | null {
  const ebooks = book.files.filter(isEbook)
  if (format === 'audiobook') return book.files.find(isAudio) ?? null
  if (format === 'pair') return ebooks.find((file) => file.mediaOverlay) ?? ebooks[0] ?? null
  return ebooks[0] ?? null
}

export function readerLocation(bookId: number, file: BookFileRef): RouteLocationRaw {
  return { name: 'reader', params: { bookId, fileId: file.id }, query: { format: file.format ?? 'epub' } }
}
