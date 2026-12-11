import { createHash } from 'node:crypto';
import unzipper from 'unzipper';
import { describe, expect, it, vi } from 'vitest';
import { ANKI_DECK_ID, ANKI_NOTE_FIELDS, ANKI_NOTE_TYPE_ID, type Word } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { clipFor, ffmpegClipArgs } from './words-audio.service';
import type { WordsAudioService } from './words-audio.service';
import type { WordsCacheRepository } from './words-cache.repository';
import type { WordsLookupService } from './words-lookup.service';
import { ankiNoteId, csvCell, fieldsHash, markedSentence, noteFields, WordsExportService } from './words-export.service';
import type { WordsService } from './words.service';

const user = { id: 3 } as RequestUser;

function word(id: number, translations: string[]): Word {
  return {
    id,
    language: 'fr',
    lemma: 'chuchoter',
    pos: 'v',
    status: 'learning',
    translations,
    notes: null,
    definition: 'Parler à voix basse.',
    occurrences: [
      {
        id: 10 + id,
        wordId: id,
        bookId: 6498,
        bookTitle: 'The September House',
        bookFileId: 24283,
        surface: 'chuchotait',
        sentence: 'Elle chuchotait des <mots> & des secrets.',
        cfi: 'epubcfi(/6/4!/4/2)',
        chapterTitle: 'Chapitre 3',
        sessionId: null,
        annotationId: null,
        hasAudio: false,
        createdAt: '2026-12-11T10:00:00.000Z',
      },
    ],
    createdAt: '2026-12-11T10:00:00.000Z',
    updatedAt: '2026-12-11T10:00:00.000Z',
  };
}

function exporter(words: Word[]) {
  const service = {
    list: vi.fn(() => Promise.resolve({ items: words, total: words.length, page: 1, pageSize: 200 })),
    get: vi.fn(),
  } as unknown as WordsService;
  const cache = { take: vi.fn(() => Promise.resolve(null)) } as unknown as WordsCacheRepository;
  const audio = { occurrenceClip: vi.fn(() => Promise.resolve(null)) } as unknown as WordsAudioService;
  const lookups = { cachedConjugation: vi.fn(() => Promise.resolve(null)) } as unknown as WordsLookupService;
  return new WordsExportService(service, cache, lookups, audio);
}

async function collection(apkg: Buffer): Promise<string> {
  const zip = await unzipper.Open.buffer(apkg);
  const entry = zip.files.find((file) => file.path === 'collection.anki2');
  return (await entry!.buffer()).toString('latin1');
}

describe('Anki note fields', () => {
  it('fills every frozen field, escaping the book text and bolding the word in its sentence', () => {
    const fields = noteFields(word(7, ['whispered', 'murmured']), {
      examples: [{ source: 'Elle <em>chuchotait</em>.', target: 'She <em>whispered</em>.' }],
      conjugation: null,
      audio: true,
    });
    expect(Object.keys(fields)).toEqual([...ANKI_NOTE_FIELDS]);
    expect(fields.BookOrbitId).toBe('bookorbit-word-7');
    expect(fields.Sentence).toBe('Elle <b>chuchotait</b> des &lt;mots&gt; &amp; des secrets.');
    expect(fields.Examples).toContain('<em>chuchotait</em>');
    expect(fields.Audio).toBe('[sound:bookorbit-word-7.mp3]');
    expect(fields.Book).toBe('The September House · Chapitre 3');
    expect(markedSentence('Il est là.', 'absent')).toBe('Il est là.');
  });

  it('changes the hash only when the content changes', () => {
    const a = noteFields(word(7, ['whispered']), { examples: [], conjugation: null, audio: false });
    expect(fieldsHash(a)).toBe(fieldsHash({ ...a }));
    expect(fieldsHash(a)).not.toBe(fieldsHash({ ...a, Translation: 'murmured' }));
  });

  it('keeps a spreadsheet from running a cell as a formula', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe('"\'=HYPERLINK(""x"")"');
    expect(csvCell('plain, text')).toBe('"plain, text"');
  });
});

describe('.apkg export', () => {
  const guidOf = (wordId: number) =>
    createHash('sha1')
      .update(JSON.stringify([ANKI_DECK_ID, ANKI_NOTE_TYPE_ID, ['id', ankiNoteId(wordId)]]))
      .digest('hex');

  it('gives each word the same note GUID in every export, whatever the deck is called and whatever changed', async () => {
    const first = await collection(await exporter([word(7, ['whispered']), word(8, ['murmured'])]).apkg(user, { scope: 'all' }, 'BookOrbit Words'));
    const second = await collection(await exporter([word(7, ['whispered, softly'])]).apkg(user, { scope: 'all' }, 'Lesson 3'));
    expect(first).toContain(guidOf(7));
    expect(first).toContain(guidOf(8));
    expect(second).toContain(guidOf(7));
    expect(second).toContain('whispered, softly');
    expect(first).toContain('BookOrbit Word');
  });
});

describe('sentence clips', () => {
  const items = [
    {
      index: 0,
      sectionIndex: 3,
      smilHref: 's.smil',
      textHref: 'ch.xhtml',
      textFragment: 's1',
      audioHref: 'audio/ch.mp4',
      audioMimeType: 'audio/mp4',
      clipBeginSeconds: 10,
      clipEndSeconds: 13.5,
      durationSeconds: 3.5,
      label: null,
    },
    {
      index: 1,
      sectionIndex: 3,
      smilHref: 's.smil',
      textHref: 'ch.xhtml',
      textFragment: 's2',
      audioHref: 'audio/ch.mp4',
      audioMimeType: 'audio/mp4',
      clipBeginSeconds: 13.5,
      clipEndSeconds: 90,
      durationSeconds: 76.5,
      label: null,
    },
  ];

  it('cuts the sentence a fragment points at, padded a little and never longer than 30 s', () => {
    expect(clipFor(items, 'OEBPS/ch.xhtml#s1')).toEqual({ audioHref: 'audio/ch.mp4', begin: 9.85, end: 13.65 });
    expect(clipFor(items, 's2')!.end - clipFor(items, 's2')!.begin).toBe(30);
    expect(clipFor(items, 'missing')).toBeNull();
    expect(ffmpegClipArgs({ audioHref: 'x', begin: 9.85, end: 13.65 })).toEqual(expect.arrayContaining(['-ss', '9.850', '-t', '3.800', '-f', 'mp3']));
  });
});
