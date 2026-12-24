/** Kept beside the feature, like the Goodreads strings, so upstream catalog rewrites never touch them. */
export const MARKS_EN = {
  group: 'Formats and read-along',
  ebook: 'Ebook',
  audiobook: 'Audiobook',
  ebookElsewhere: 'Ebook in another record',
  audiobookElsewhere: 'Audiobook in another record',
  ready: 'Read-along ready',
  paired: 'Paired for read-along',
  pairable: 'Can be paired for read-along',
  pair: 'Pair',
  pairHint: 'Pair in Tools, Read-along',
  readyShort: 'Read-along',
  pairedShort: 'Paired',
  pairableShort: 'Match',
  readAlong: 'Read along',
  readAlongHint: 'Open the read-along: the text highlights as the narration plays',
  createReadAlong: 'Create read-along',
  createReadAlongHint: 'Make a read-along from the ebook and the audiobook',
  setUpReadAlong: 'Set up read-along',
  pairHintAudiobook: 'Pairs the text with your audiobook',
  pairHintEbook: 'Pairs the narration with your ebook',
  pairHintBook: 'Match this book with its other format to make a read-along',
  unpairConfirm: {
    title: '{count, plural, one {Delete this read-along?} other {Delete # read-alongs?}}',
    description: '{names}: deleted from disk for good. The audiobook and the ebook stay as they are.',
    confirm: '{count, plural, one {Delete read-along} other {Delete read-alongs}}',
    cancel: '{count, plural, one {Keep it} other {Keep them}}',
  },
}

export const FILTER_EN = {
  fields: { mediaKinds: 'Media', readAlongState: 'Read-along' },
  values: {
    mediaKinds: { ebook: 'Ebook', audiobook: 'Audiobook', both: 'Ebook and audiobook' },
    readAlongState: { ready: 'Ready', paired: 'Paired', pairable: 'Can be paired' },
  },
}
