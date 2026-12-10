import { describe, expect, it } from 'vitest';
import {
  isGraphicAudioPublisher,
  narratorIsCredited,
  normalizePersonName,
  publisherMatches,
  rankOwnedCopy,
  releaseProductionOf,
  splitPersonNames,
  type OwnedCopyFacts,
  type ReleaseTier,
} from '@bookorbit/types';

import type { ReleaseCandidate } from './indexer-adapter';
import { narratorsInTitle, readReleaseEdition, sanitizeTags } from './release-edition';

function candidate(overrides: Partial<ReleaseCandidate> = {}): ReleaseCandidate {
  return { indexerId: 1, guid: 'g', title: 'Some Book', sizeBytes: null, seeders: null, leechers: null, ...overrides };
}

/** The 14 GraphicAudio books in the library on 2026-12-10, as book_metadata and book_narrators hold them. */
const OWNED_GRAPHIC_AUDIO: Array<{ title: string; publisher: string; narrators: string[]; format: string }> = [
  {
    title: 'Iron Flame (Part 1 of 2) (Dramatized Adaptation)',
    publisher: 'Graphic Audio LLC',
    narrators: ['full cast', 'Gabriel Michael', 'Torian Brackett'],
    format: 'm4b',
  },
  {
    title: 'A Court of Frost and Starlight (Dramatized Adaptation)',
    publisher: 'Graphic Audio LLC',
    narrators: ['Gabriel Michael', 'Amanda Forstrom', 'Colleen Delany'],
    format: 'mp3',
  },
  {
    title: 'Golden Son (Part 1 of 2) (Dramatized Adaptation)',
    publisher: 'Graphic Audio LLC',
    narrators: ['Amanda Forstrom', 'Jon Vertullo'],
    format: 'm4b',
  },
  {
    title: 'Golden Son (Part 2 of 2) (Dramatized Adaptation)',
    publisher: 'Graphic Audio LLC',
    narrators: ['Amanda Forstrom', 'Jon Vertullo'],
    format: 'm4b',
  },
  {
    title: 'Morning Star (1 of 2) (Dramatized Adaptation)',
    publisher: 'GraphicAudio',
    narrators: ['full cast', 'Jon Vertullo', 'Stewart Crank'],
    format: 'm4b',
  },
  {
    title: 'Morning Star (Part 2 of 2) (Dramatized Adaptation)',
    publisher: 'Graphic Audio LLC',
    narrators: ['Amanda Forstrom', 'Jon Vertullo'],
    format: 'm4b',
  },
  {
    title: 'Red Rising (Part 1 of 2) (Dramatized Adaptation)',
    publisher: 'Graphic Audio LLC',
    narrators: ['full cast', 'Jon Vertullo', 'Stephanie Németh-Parker'],
    format: 'm4b',
  },
  {
    title: 'A Court of Mist and Fury (Part 2 of 2) (Dramatized Adaptation)',
    publisher: 'Graphic Audio LLC',
    narrators: ['Gabriel Michael', 'Henry W. Kramer'],
    format: 'm4b',
  },
  {
    title: 'A Court of Silver Flames (Part 1 of 2) (Dramatized Adaptation)',
    publisher: 'Graphic Audio LLC',
    narrators: ['Amanda Forstrom', 'Colleen Delany'],
    format: 'm4b',
  },
  {
    title: 'A Court of Silver Flames (Part 1 of 2) (Dramatized Adaptation)',
    publisher: 'Graphic Audio LLC',
    narrators: ['Amanda Forstrom', 'Colleen Delany'],
    format: 'm4b',
  },
  {
    title: 'A Court of Thorns and Roses (Part 1 of 2) (Dramatized Adaptation)',
    publisher: 'Graphic Audio LLC',
    narrators: ['Gabriel Michael', 'Henry W. Kramer'],
    format: 'm4b',
  },
  {
    title: 'A Court of Thorns and Roses (Part 2 of 2) (Dramatized Adaptation)',
    publisher: 'Graphic Audio LLC',
    narrators: ['Gabriel Michael', 'Henry W. Kramer'],
    format: 'm4b',
  },
  {
    title: 'A Court of Wings and Ruin (Part 2 of 3) (Dramatized Adaptation)',
    publisher: 'Graphic Audio LLC',
    narrators: ['Gabriel Michael', 'Danny Gavigan'],
    format: 'm4b',
  },
  {
    title: 'A Court of Wings and Ruin (Part 3 of 3) (Dramatized Adaptation)',
    publisher: 'Graphic Audio LLC',
    narrators: ['Amanda Forstrom', 'Nora Achrati'],
    format: 'm4b',
  },
];

const WISH: ReleaseTier[] = [
  { id: 'ga', name: 'GraphicAudio', conditions: { production: 'dramatized' } },
  { id: 'kr', name: 'Kate Reading', conditions: { narrators: ['Kate Reading'], formats: ['m4b'] } },
  { id: 'any', name: 'Any unabridged', conditions: { unabridgedOnly: true } },
];

function owned(overrides: Partial<OwnedCopyFacts> = {}): OwnedCopyFacts {
  return { formats: ['m4b'], bitrateKbps: null, narrators: [], publisher: null, language: 'en', title: 'A Book', ...overrides };
}

describe('person names', () => {
  it('reads initials, accents and case as one person', () => {
    expect(normalizePersonName('R. C. Bray')).toBe('rc bray');
    expect(normalizePersonName('R.C. Bray')).toBe('rc bray');
    expect(normalizePersonName('RC Bray')).toBe('rc bray');
    expect(normalizePersonName('Stephanie Németh-Parker')).toBe('stephanie nemeth parker');
  });

  it('splits a credit line on commas, ampersands, "and" and "et"', () => {
    expect(splitPersonNames('Kate Reading and Michael Kramer')).toEqual(['Kate Reading', 'Michael Kramer']);
    expect(splitPersonNames('A. Person, B. Person & C. Person')).toEqual(['A. Person', 'B. Person', 'C. Person']);
    expect(splitPersonNames('Jean Dupont et Marie Curie')).toEqual(['Jean Dupont', 'Marie Curie']);
  });

  it('finds a wished reader inside a multi-reader credit', () => {
    expect(narratorIsCredited('michael kramer', ['Kate Reading & Michael Kramer'])).toBe(true);
    expect(narratorIsCredited('R.C. Bray', ['RC Bray'])).toBe(true);
    expect(narratorIsCredited('Kate Reading', ['Katherine Kellgren'])).toBe(false);
  });
});

describe('production and publisher', () => {
  it('reads every owned GraphicAudio book as dramatized and its publisher as GraphicAudio', () => {
    for (const book of OWNED_GRAPHIC_AUDIO) {
      expect(isGraphicAudioPublisher(book.publisher)).toBe(true);
      expect(publisherMatches('GraphicAudio', book.publisher)).toBe(true);
      expect(releaseProductionOf({ narrators: book.narrators, publisher: book.publisher })).toBe('dramatized');
    }
  });

  it('tells one reader from several, and says nothing when no reader is named', () => {
    expect(releaseProductionOf({ narrators: ['Rob Inglis'] })).toBe('single');
    expect(releaseProductionOf({ narrators: ['Kate Reading', 'Michael Kramer'] })).toBe('multi');
    expect(releaseProductionOf({ narrators: ['full cast'] })).toBe('dramatized');
    expect(releaseProductionOf({ narrators: [] })).toBeNull();
  });

  it('does not take another publisher for GraphicAudio', () => {
    expect(publisherMatches('GraphicAudio', 'Tantor Audio')).toBe(false);
    expect(publisherMatches('Tantor', 'Tantor Audio')).toBe(true);
  });
});

describe('readReleaseEdition', () => {
  it('reads the reader from the release name when the source names none', () => {
    expect(narratorsInTitle('J.R.R. Tolkien - The Fellowship of the Ring Narrated by Rob Inglis Unabridged MP3')).toEqual(['Rob Inglis']);
    expect(narratorsInTitle('Author - Book (read by Kate Reading, Michael Kramer) [m4b] [FL]')).toEqual(['Kate Reading', 'Michael Kramer']);
    expect(narratorsInTitle('Book - Author [mp3 64 Kbps]')).toEqual([]);
  });

  it('keeps what the source states over what the name suggests', () => {
    const edition = readReleaseEdition(candidate({ title: 'Book (read by Someone Else)', narrators: ['Rob Inglis'], publisher: 'Recorded Books' }));
    expect(edition.narrators).toEqual(['Rob Inglis']);
    expect(edition.publisher).toBe('Recorded Books');
    expect(edition.production).toBe('single');
  });

  it('recognises GraphicAudio and full-cast productions in names and tags', () => {
    const named = readReleaseEdition(candidate({ title: 'The Fellowship of the Ring (GraphicAudio) - J.R.R. Tolkien [m4b 128 Kbps]' }));
    expect(named).toMatchObject({ dramatized: true, publisher: 'GraphicAudio', production: 'dramatized' });
    expect(named.audio?.bitrateKbps).toBe(128);

    const tagged = readReleaseEdition(candidate({ title: 'Book', tags: ['Full Cast', 'Fantasy'] }));
    expect(tagged).toMatchObject({ dramatized: true, publisher: null, production: 'dramatized', tags: ['Full Cast', 'Fantasy'] });

    expect(readReleaseEdition(candidate({ title: 'Dramatized Adaptation of Book' })).dramatized).toBe(true);
    expect(readReleaseEdition(candidate({ title: 'Book [m4b]' })).dramatized).toBe(false);
  });

  it('keeps the bitrate the source states, and ignores numbers that are no bitrate', () => {
    const stated = { bitrateKbps: 64, bitrateMode: 'CBR', channels: 1, samplingRateHz: null, durationSeconds: null, chapterCount: null };
    expect(readReleaseEdition(candidate({ title: 'Book [128 kbps]', audio: stated })).audio).toBe(stated);
    expect(readReleaseEdition(candidate({ title: 'Book 1984 [mp3]' })).audio).toBeNull();
    expect(readReleaseEdition(candidate({ title: 'Book [5000 kbps]' })).audio).toBeNull();
  });

  it('keeps tags short, readable and once each', () => {
    expect(sanitizeTags(['Fantasy', 'fantasy', ' ', 3, 'x'.repeat(200)])).toEqual(['Fantasy', 'x'.repeat(100)]);
    expect(sanitizeTags('Fantasy')).toEqual([]);
  });
});

describe('rankOwnedCopy', () => {
  it('puts every owned GraphicAudio book at rank 1 of a GraphicAudio-first wish', () => {
    for (const book of OWNED_GRAPHIC_AUDIO) {
      expect(rankOwnedCopy(owned({ title: book.title, publisher: book.publisher, narrators: book.narrators, formats: [book.format] }), WISH)).toBe(1);
    }
  });

  it('ranks a single reader by name, then falls to the catch-all', () => {
    expect(rankOwnedCopy(owned({ narrators: ['Kate Reading'] }), WISH)).toBe(2);
    expect(rankOwnedCopy(owned({ narrators: ['Kate Reading'], formats: ['mp3'] }), WISH)).toBe(3);
    expect(rankOwnedCopy(owned({ narrators: ['Rob Inglis'] }), WISH)).toBe(3);
  });

  it('holds a measured bitrate against a floor and leaves an unmeasured one alone', () => {
    const tiers: ReleaseTier[] = [{ id: 'hq', name: 'HQ', conditions: { formats: ['m4b'], minBitrateKbps: 96 } }];
    expect(rankOwnedCopy(owned({ bitrateKbps: 64 }), tiers)).toBeNull();
    expect(rankOwnedCopy(owned({ bitrateKbps: 128 }), tiers)).toBe(1);
    expect(rankOwnedCopy(owned({ bitrateKbps: null }), tiers)).toBe(1);
  });

  it('ignores conditions a copy on disk cannot have, such as seeders or a source', () => {
    const tiers: ReleaseTier[] = [{ id: 'x', name: 'x', conditions: { minSeeders: 10, indexerIds: [3], freeleechOnly: true, formats: ['m4b'] } }];
    expect(rankOwnedCopy(owned(), tiers)).toBe(1);
  });
});
