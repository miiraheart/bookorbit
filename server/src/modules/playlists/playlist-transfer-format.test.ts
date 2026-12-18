import type { PlaylistItemView } from '@bookorbit/types';
import { renderExport } from './playlist-transfer-format';

describe('playlist transfer format', () => {
  it('writes CSV with quoting and the Goodreads shelf column', () => {
    const items = [
      {
        book: { title: 'A, "quoted"', authors: ['One', 'Two'], seriesName: null, seriesIndex: null },
        wanted: null,
        label: null,
        note: 'n',
        dueDate: null,
      },
      {
        book: null,
        wanted: { title: 'Wanted', author: 'W', isbn: '9780000000002', requestId: null, requestStatus: null },
        label: '2',
        note: null,
        dueDate: '2026-12-31',
      },
    ] as unknown as PlaylistItemView[];

    const csv = renderExport('csv', 'List', items).body.split('\n');
    expect(csv[0]).toBe('Position,Title,Author,ISBN,Label,Note,Due date');
    expect(csv[1]).toBe('1,"A, ""quoted""","One, Two",,,n,');
    expect(csv[2]).toBe('2,Wanted,W,9780000000002,2,,2026-12-31');
    expect(renderExport('goodreads', 'List', items).body.split('\n')[2]).toBe('Wanted,W,9780000000002,List');
  });

  it('writes a CBL reading list in playlist order', () => {
    const items = [
      { book: { title: 'Saga 1', authors: [], seriesName: 'Saga', seriesIndex: 1 }, wanted: null, label: null },
      { book: { title: 'Saga 2', authors: [], seriesName: 'Saga', seriesIndex: 2 }, wanted: null, label: null },
    ] as unknown as PlaylistItemView[];

    const { body, extension } = renderExport('cbl', 'Run', items);

    expect(extension).toBe('cbl');
    expect(body).toContain('<Name>Run</Name>');
    expect([...body.matchAll(/<Book Series="([^"]+)" Number="([^"]+)"/g)].map((match) => `${match[1]} #${match[2]}`)).toEqual(['Saga #1', 'Saga #2']);
  });
});
