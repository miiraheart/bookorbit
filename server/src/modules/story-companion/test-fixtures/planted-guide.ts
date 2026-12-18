import type { StoryGuidePayloadV1 } from '@bookorbit/types';

/**
 * A guide whose later sections carry planted strings. Read at a cut of section 2, no planted string
 * may appear anywhere in what a route sends.
 */
export const PLANTED = [
  'Zanthor',
  'Queen Ysolde',
  'Ysolde',
  'queen-ysolde',
  'The Hollow Crown',
  'Night of Ashes',
  'sworn enemy of the crown',
  'betrays Arin',
  'enemy_of',
  'sibling_of',
  'the stranger was',
  'Mirelle',
  'is the lost heir',
] as const;

export const CUT_AT = 2;

export const PLANTED_GUIDE: StoryGuidePayloadV1 = {
  format: 1,
  textKey: 'planted-text-key',
  pipeline: 'test',
  builtAt: '2026-12-17T00:00:00.000Z',
  language: 'en',
  models: {},
  coverage: 1,
  fixesRevision: 0,
  sections: [
    { s: 1, title: 'The Road North', chars: 100, h: 'aaaaaaaa' },
    { s: 2, title: 'A Fire at Night', chars: 100, h: 'bbbbbbbb' },
    { s: 3, title: 'The Hollow Crown', chars: 100, h: 'cccccccc' },
    { s: 4, title: 'Night of Ashes', chars: 100, h: 'dddddddd' },
  ],
  entities: [
    {
      key: 'arin',
      name: 'Arin',
      kind: 'character',
      names: [{ text: 'Arin', at: { s: 1, o: 0, q: 'Arin' } }],
      joins: [],
      lines: [
        { through: { s: 1, end: true }, text: 'A farm boy leaving home' },
        { through: { s: 4, end: true }, text: 'Arin, now sworn enemy of the crown' },
      ],
      profiles: [
        { through: { s: 2, end: true }, text: 'A farm boy who left home with the wanderer.' },
        { through: { s: 3, end: true }, text: 'Arin learns Mirelle is the lost heir.' },
      ],
      fixed: true,
    },
    {
      key: 'queen-ysolde',
      name: 'Queen Ysolde',
      kind: 'character',
      names: [
        { text: 'the wanderer', at: { s: 1, o: 10, q: 'the wanderer' } },
        { text: 'Queen Ysolde', at: { s: 3, o: 0, q: 'Queen Ysolde' } },
      ],
      joins: [],
      lines: [
        { through: { s: 1, end: true }, text: 'A cloaked traveller' },
        { through: { s: 3, end: true }, text: 'Queen Ysolde in hiding, who betrays Arin' },
      ],
      fixed: false,
    },
    {
      key: 'zanthor',
      name: 'Zanthor',
      kind: 'character',
      names: [{ text: 'Zanthor', at: { s: 3, o: 0, q: 'Zanthor' } }],
      joins: [
        {
          key: 'the-stranger',
          name: 'the stranger',
          names: [{ text: 'the stranger', at: { s: 2, o: 0, q: 'the stranger' } }],
          lines: [{ through: { s: 2, end: true }, text: 'A man watching the fire' }],
          at: { s: 4, o: 0, q: 'the stranger was Zanthor' },
        },
      ],
      lines: [{ through: { s: 3, end: true }, text: 'Zanthor, master of the Hollow Crown' }],
      fixed: false,
    },
    {
      key: 'mirelle',
      name: 'Mirelle',
      kind: 'character',
      names: [{ text: 'Mirelle', at: { s: 3, o: 5, q: 'Mirelle' } }],
      joins: [],
      lines: [{ through: { s: 3, end: true }, text: 'Mirelle is the lost heir' }],
      fixed: false,
    },
    {
      key: 'greywater',
      name: 'Greywater',
      kind: 'place',
      names: [{ text: 'Greywater', at: { s: 1, o: 20, q: 'Greywater' } }],
      joins: [],
      lines: [{ through: { s: 1, end: true }, text: 'The village Arin leaves' }],
      fixed: false,
    },
  ],
  ties: [
    {
      key: 'arin|friend_of|queen-ysolde',
      a: 'arin',
      type: 'friend_of',
      b: 'queen-ysolde',
      label: 'friend of',
      at: { s: 1, o: 30, q: 'Arin and the wanderer' },
      quotes: [{ s: 1, o: 30, q: 'Arin and the wanderer' }],
      count: 3,
      fixed: true,
    },
    {
      key: 'arin|lives_at|greywater',
      a: 'arin',
      type: 'lives_at',
      b: 'greywater',
      label: 'lives at',
      at: { s: 1, o: 40, q: 'Arin of Greywater' },
      quotes: [{ s: 1, o: 40, q: 'Arin of Greywater' }],
      count: 1,
      fixed: false,
    },
    {
      key: 'queen-ysolde|enemy_of|the-stranger',
      a: 'queen-ysolde',
      type: 'enemy_of',
      b: 'the-stranger',
      label: 'enemy of',
      at: { s: 3, o: 0, q: 'the wanderer hated the stranger' },
      quotes: [{ s: 3, o: 0, q: 'the wanderer hated the stranger' }],
      count: 1,
      fixed: false,
    },
    {
      key: 'arin|sibling_of|mirelle',
      a: 'arin',
      type: 'sibling_of',
      b: 'mirelle',
      label: 'sibling of',
      at: { s: 4, o: 0, q: 'Arin and Mirelle' },
      quotes: [{ s: 4, o: 0, q: 'Arin and Mirelle' }],
      count: 1,
      fixed: false,
    },
  ],
  summaries: [
    { through: { s: 1, end: true }, text: 'Arin leaves Greywater with the wanderer.' },
    { through: { s: 2, end: true }, text: 'A stranger watches their fire.' },
    { through: { s: 3, end: true }, text: 'The wanderer is Queen Ysolde; Zanthor rises.' },
    { through: { s: 4, end: true }, text: 'On the Night of Ashes, Ysolde betrays Arin.' },
  ],
};
