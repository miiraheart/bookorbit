import { BadRequestException } from '@nestjs/common';
import { XMLBuilder, XMLParser } from 'fast-xml-parser';

import { PLAYLIST_MAX_ITEMS, type PlaylistExportFormat, type PlaylistImportFormat, type PlaylistItemView } from '@bookorbit/types';
import { parseCsvRecords } from '../annotation/annotation-import-file';

export type ImportedRow = { title: string; author: string | null; isbn: string | null; label: string | null };

const clean = (value: string | undefined | null): string => (value ?? '').replace(/^="?|"$/g, '').trim();

export function normalizeIsbn(value: string | null | undefined): string | null {
  const digits = (value ?? '').replace(/[^0-9Xx]/g, '').toUpperCase();
  return digits.length === 10 || digits.length === 13 ? digits : null;
}

export function normalizeText(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function sourceKeyOf(row: ImportedRow): string {
  const isbn = normalizeIsbn(row.isbn);
  return isbn ? `isbn:${isbn}` : `text:${normalizeText(row.title)}|${normalizeText(row.author)}`;
}

function csvRows(content: string): ImportedRow[] {
  const delimiter = (content.split('\n')[0] ?? '').includes(';') && !(content.split('\n')[0] ?? '').includes(',') ? ';' : ',';
  const [header, ...records] = parseCsvRecords(content.replace(/^\uFEFF/, ''), delimiter, PLAYLIST_MAX_ITEMS + 1);
  if (!header) return [];
  const names = header.map((name) => name.trim().toLowerCase());
  const column = (...candidates: string[]) => names.findIndex((name) => candidates.includes(name));
  const title = column('title', 'titre', 'book title', 'name');
  if (title === -1) throw new BadRequestException('The file needs a Title column');
  const author = column('author', 'authors', 'auteur', 'author l-f');
  const isbn13 = column('isbn13', 'isbn 13');
  const isbn = column('isbn', 'isbn10');
  const label = column('label', 'number', 'order', 'position', '#');
  return records.map((record) => ({
    title: clean(record[title]),
    author: author >= 0 ? clean(record[author]) || null : null,
    isbn: normalizeIsbn(isbn13 >= 0 ? clean(record[isbn13]) : null) ?? normalizeIsbn(isbn >= 0 ? clean(record[isbn]) : null),
    label: label >= 0 ? clean(record[label]) || null : null,
  }));
}

/** Kavita CBL v2: a reading list of series and issue numbers. */
function cblRows(content: string): ImportedRow[] {
  let parsed: unknown;
  try {
    parsed = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' }).parse(content);
  } catch {
    throw new BadRequestException('The CBL file is not valid XML');
  }
  const list = (parsed as { ReadingList?: { Books?: { Book?: unknown } } }).ReadingList;
  const raw = list?.Books?.Book;
  const entries = (Array.isArray(raw) ? raw : raw ? [raw] : []) as Array<Record<string, string>>;
  return entries.map((book) => {
    const series = clean(book['@_Series'] ?? book.Series);
    const number = clean(book['@_Number'] ?? book.Number);
    return { title: number ? `${series} #${number}` : series, author: null, isbn: null, label: number || null };
  });
}

export function parseImport(format: PlaylistImportFormat, content: string): ImportedRow[] {
  const rows = format === 'cbl' ? cblRows(content) : csvRows(content);
  return rows.filter((row) => row.title.length > 0).slice(0, PLAYLIST_MAX_ITEMS);
}

export function cblListName(content: string): string | null {
  const match = /<Name>([^<]{1,200})<\/Name>/.exec(content);
  return match ? match[1]!.trim() : null;
}

const csvCell = (value: string | number | null | undefined): string => {
  const text = value === null || value === undefined ? '' : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export function renderExport(
  format: PlaylistExportFormat,
  name: string,
  items: PlaylistItemView[],
): { body: string; contentType: string; extension: string } {
  const rows = items.map((item, index) => ({
    position: index + 1,
    title: item.book?.title ?? item.wanted?.title ?? '',
    author: item.book?.authors.join(', ') ?? item.wanted?.author ?? '',
    isbn: item.wanted?.isbn ?? '',
    label: item.label ?? '',
    note: item.note ?? '',
    dueDate: item.dueDate ?? '',
    series: item.book?.seriesName ?? '',
    seriesIndex: item.book?.seriesIndex ?? '',
  }));
  if (format === 'json') return { body: JSON.stringify({ name, items: rows }, null, 2), contentType: 'application/json', extension: 'json' };
  if (format === 'cbl') {
    const books = rows.map((row) => ({ '@_Series': row.series || row.title, '@_Number': String(row.seriesIndex || row.label || row.position) }));
    const xml = new XMLBuilder({ ignoreAttributes: false, attributeNamePrefix: '@_', suppressEmptyNode: true, format: true }).build({
      ReadingList: { Name: name, Books: { Book: books } },
    }) as string;
    return { body: `<?xml version="1.0" encoding="utf-8"?>\n${xml}`, contentType: 'application/xml', extension: 'cbl' };
  }
  const header =
    format === 'goodreads' ? ['Title', 'Author', 'ISBN13', 'Bookshelves'] : ['Position', 'Title', 'Author', 'ISBN', 'Label', 'Note', 'Due date'];
  const lines = rows.map((row) =>
    format === 'goodreads'
      ? [row.title, row.author, row.isbn, name].map(csvCell).join(',')
      : [row.position, row.title, row.author, row.isbn, row.label, row.note, row.dueDate].map(csvCell).join(','),
  );
  return { body: [header.join(','), ...lines].join('\n') + '\n', contentType: 'text/csv; charset=utf-8', extension: 'csv' };
}
