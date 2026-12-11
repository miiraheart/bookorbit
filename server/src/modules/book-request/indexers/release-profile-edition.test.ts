import { describe, expect, it } from 'vitest';
import {
  explainReleaseProfileMismatch,
  matchReleaseTier,
  releaseTierFailures,
  type ReleaseTier,
  type ReleaseTierConditions,
  type ReleaseTierInput,
} from '@bookorbit/types';

function release(overrides: Partial<ReleaseTierInput> = {}): ReleaseTierInput {
  return {
    formats: ['m4b'],
    fileCount: 1,
    audio: null,
    language: 'en',
    indexerId: 1,
    freeleech: false,
    vipOnly: false,
    seeders: 10,
    sizeBytes: 500_000_000,
    title: 'Author - Book (read by Kate Reading) [m4b]',
    tags: [],
    narrators: ['Kate Reading'],
    abridged: null,
    publisher: null,
    production: 'single',
    ...overrides,
  };
}

const codes = (input: ReleaseTierInput, conditions: ReleaseTierConditions, blocked: string[] = []) =>
  releaseTierFailures(input, conditions, blocked).map((failure) => failure.code);

describe('production', () => {
  it('matches a dramatized wish only on a dramatized release', () => {
    expect(codes(release({ production: 'dramatized' }), { production: 'dramatized' })).toEqual([]);
    expect(releaseTierFailures(release(), { production: 'dramatized' })).toEqual([{ code: 'production', expected: 'dramatized', actual: 'single' }]);
  });

  it('matches a single-reader wish only on one credited reader', () => {
    expect(codes(release(), { production: 'singleNarrator' })).toEqual([]);
    expect(codes(release({ production: 'multi' }), { production: 'singleNarrator' })).toEqual(['production']);
    expect(codes(release({ production: 'dramatized' }), { production: 'singleNarrator' })).toEqual(['production']);
  });

  it('does not take silence for either production', () => {
    expect(codes(release({ production: null, narrators: [] }), { production: 'dramatized' })).toEqual(['productionUnknown']);
    expect(codes(release({ production: null, narrators: [] }), { production: 'singleNarrator' })).toEqual(['productionUnknown']);
  });

  it('works out the production itself when the caller states none', () => {
    const input = release({ production: undefined, narrators: ['A Reader'], publisher: 'Graphic Audio LLC' });
    expect(codes(input, { production: 'dramatized' })).toEqual([]);
  });
});

describe('narrators', () => {
  it('matches when any wished reader reads, by person rather than spelling', () => {
    expect(codes(release({ narrators: ['Kate Reading & Michael Kramer'] }), { narrators: ['Michael  Kramer'] })).toEqual([]);
    expect(codes(release({ narrators: ['R.C. Bray'] }), { narrators: ['Someone', 'RC Bray'] })).toEqual([]);
  });

  it('fails a release read by somebody else, and one naming no reader', () => {
    expect(releaseTierFailures(release(), { narrators: ['Rob Inglis'] })).toEqual([
      { code: 'narrator', expected: ['Rob Inglis'], actual: ['Kate Reading'] },
    ]);
    expect(codes(release({ narrators: [] }), { narrators: ['Rob Inglis'] })).toEqual(['narratorUnknown']);
    expect(codes(release({ narrators: ['full cast'] }), { narrators: ['Rob Inglis'] })).toEqual(['narratorUnknown']);
  });

  it('excludes a named reader and lets an unnamed release through', () => {
    expect(releaseTierFailures(release(), { excludeNarrators: ['kate reading'] })).toEqual([{ code: 'excludedNarrator', actual: 'kate reading' }]);
    expect(codes(release({ narrators: [] }), { excludeNarrators: ['Kate Reading'] })).toEqual([]);
  });
});

describe('abridgement, publisher and words', () => {
  it('refuses only a release that says it is abridged', () => {
    expect(codes(release({ abridged: true }), { unabridgedOnly: true })).toEqual(['abridged']);
    expect(codes(release({ abridged: false }), { unabridgedOnly: true })).toEqual([]);
    expect(codes(release({ abridged: null }), { unabridgedOnly: true })).toEqual([]);
  });

  it('matches a publisher by name, without suffix or spacing, and needs one stated', () => {
    expect(codes(release({ publisher: 'Graphic Audio LLC' }), { publishers: ['GraphicAudio'] })).toEqual([]);
    expect(codes(release({ publisher: 'Tantor Audio' }), { publishers: ['GraphicAudio'] })).toEqual(['publisher']);
    expect(codes(release({ publisher: null }), { publishers: ['GraphicAudio'] })).toEqual(['publisherUnknown']);
  });

  it('needs one of the required words in the title or tags, as whole words', () => {
    expect(codes(release({ tags: ['Retail'] }), { mustContain: ['retail', 'web'] })).toEqual([]);
    expect(codes(release(), { mustContain: ['Kate'] })).toEqual([]);
    expect(codes(release(), { mustContain: ['Kat'] })).toEqual(['missingWords']);
  });

  it('refuses a forbidden word, accents and case aside', () => {
    expect(releaseTierFailures(release({ title: 'Book Résumé [epub]' }), { mustNotContain: ['resume'] })).toEqual([
      { code: 'forbiddenWord', actual: 'resume' },
    ]);
    expect(codes(release(), { mustNotContain: ['sample'] })).toEqual([]);
  });
});

describe('blocked words', () => {
  const tiers: ReleaseTier[] = [
    { id: 'a', name: 'M4B', conditions: { formats: ['m4b'] } },
    { id: 'b', name: 'Anything', conditions: {} },
  ];

  it('keeps a release holding one out of every tier, catch-all included, and says which word', () => {
    const summary = release({ title: 'Book Summary and Study Guide [m4b]' });
    expect(matchReleaseTier(summary, tiers, ['study guide'])).toBeNull();
    expect(explainReleaseProfileMismatch(summary, tiers, ['study guide'])?.failures).toEqual([{ code: 'blockedWord', actual: 'study guide' }]);
  });

  it('changes nothing when no word is set', () => {
    expect(matchReleaseTier(release(), tiers, [])).toBe(0);
    expect(matchReleaseTier(release(), tiers)).toBe(0);
  });
});

describe('a release that states none of the edition facts', () => {
  it('matches the older conditions exactly as before', () => {
    const bare: ReleaseTierInput = {
      formats: ['mp3'],
      fileCount: 3,
      audio: null,
      language: 'en',
      indexerId: 4,
      freeleech: false,
      vipOnly: false,
      seeders: 2,
      sizeBytes: 1,
    };
    expect(
      releaseTierFailures(bare, {
        formats: ['mp3'],
        fileLayout: 'single',
        excludeNarrators: ['X'],
        unabridgedOnly: true,
        mustNotContain: ['sample'],
      }),
    ).toEqual([]);
  });
});
