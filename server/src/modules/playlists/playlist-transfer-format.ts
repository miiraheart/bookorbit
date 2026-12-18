import { XMLBuilder } from 'fast-xml-parser';

import type { PlaylistExportFormat, PlaylistItemView } from '@bookorbit/types';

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
