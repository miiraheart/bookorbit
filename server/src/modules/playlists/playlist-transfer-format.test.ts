import { BadRequestException } from '@nestjs/common';

import type { PlaylistItemView } from '@bookorbit/types';
import { cblListName, normalizeIsbn, normalizeText, parseImport, renderExport, sourceKeyOf } from './playlist-transfer-format';

describe('playlist transfer format', () => {
  it('reads a Goodreads export: Excel-quoted ISBNs, ISBN13 first, Last, First authors', () => {
    const csv = [
      'Book Id,Title,Author,Author l-f,ISBN,ISBN13,My Rating',
      '1,"L\'Étranger",Albert Camus,"Camus, Albert","=""2070360024""","=""9782070360024""",5',
      '2,No Isbn Book,Jane Doe,"Doe, Jane","=""""","=""""",0',
    ].join('\n');

    const rows = parseImport('goodreads', csv);

    expect(rows).toEqual([
      { title: "L'Étranger", author: 'Albert Camus', isbn: '9782070360024', label: null },
      { title: 'No Isbn Book', author: 'Jane Doe', isbn: null, label: null },
    ]);
  });

  it('reads a semicolon CSV with a BOM and French headers', () => {
    const rows = parseImport('csv', '﻿Titre;Auteur;#\nLe Petit Prince;Saint-Exupéry;1\n');

    expect(rows).toEqual([{ title: 'Le Petit Prince', author: 'Saint-Exupéry', isbn: null, label: '1' }]);
  });

  it('refuses a CSV without a title column', () => {
    expect(() => parseImport('csv', 'Author\nSomeone\n')).toThrow(BadRequestException);
  });

  it('reads a Kavita CBL reading list in order, with its name', () => {
    const cbl = `<?xml version="1.0"?><ReadingList><Name>Event</Name><Books>
      <Book Series="Saga" Number="1" Volume="2019" Year="2019" />
      <Book Series="Saga" Number="2" />
    </Books></ReadingList>`;

    expect(parseImport('cbl', cbl).map((row) => row.title)).toEqual(['Saga #1', 'Saga #2']);
    expect(cblListName(cbl)).toBe('Event');
  });

  it('keys a row by ISBN when it has one, else by normalised title and author', () => {
    expect(sourceKeyOf({ title: 'X', author: null, isbn: '978-2-07-036002-4', label: null })).toBe('isbn:9782070360024');
    expect(sourceKeyOf({ title: "L'Étranger (Folio)", author: 'Camus', isbn: null, label: null })).toBe('text:l etranger|camus');
    expect(normalizeIsbn('12')).toBeNull();
    expect(normalizeText('Éé  Ç!')).toBe('ee c');
  });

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

  it('writes a CBL that reads back to the same order', () => {
    const items = [
      { book: { title: 'Saga 1', authors: [], seriesName: 'Saga', seriesIndex: 1 }, wanted: null, label: null },
      { book: { title: 'Saga 2', authors: [], seriesName: 'Saga', seriesIndex: 2 }, wanted: null, label: null },
    ] as unknown as PlaylistItemView[];

    const { body, extension } = renderExport('cbl', 'Run', items);

    expect(extension).toBe('cbl');
    expect(parseImport('cbl', body).map((row) => row.title)).toEqual(['Saga #1', 'Saga #2']);
    expect(cblListName(body)).toBe('Run');
  });
});
