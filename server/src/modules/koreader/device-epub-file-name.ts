import { sanitizePathSegment } from '@bookorbit/types';

const MAX_STEM_BYTES = 110;

function withoutControlCharacters(value: string): string {
  return Array.from(value, (char) => (char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127 ? ' ' : char)).join('');
}

// CrossInk expands `{title_enc}` and the like after it has put this name into the filename template.
function withoutTemplateBraces(value: string): string {
  return value.replace(/\{/g, '(').replace(/\}/g, ')');
}

function truncateToBytes(value: string, maxBytes: number): string {
  let out = '';
  let bytes = 0;
  for (const char of value) {
    const size = Buffer.byteLength(char, 'utf8');
    if (bytes + size > maxBytes) break;
    out += char;
    bytes += size;
  }
  return out;
}

/**
 * A name for a book's EPUB on a FAT card that a device can write as is: no reserved characters, no
 * "..", which CrossInk rejects as path traversal after its own sanitising, and room left in its
 * 150-byte limit. The id keeps two editions with the same title and author apart.
 */
export function deviceEpubFileName(bookId: number, title: string, authors: readonly string[]): string {
  const author = authors.find((name) => name.trim().length > 0)?.trim();
  const label = author ? `${title.trim()} - ${author}` : title.trim();
  const cleaned = sanitizePathSegment(withoutTemplateBraces(withoutControlCharacters(label)).replace(/\.{2,}/g, '.'));
  const stem = truncateToBytes(cleaned, MAX_STEM_BYTES).replace(/[ .]+$/, '');
  return `${stem || 'book'} (${bookId}).epub`;
}
