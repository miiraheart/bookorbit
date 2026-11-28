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
}

export const FILTER_EN = {
  fields: { mediaKinds: 'Media', readAlongState: 'Read-along' },
  values: {
    mediaKinds: { ebook: 'Ebook', audiobook: 'Audiobook', both: 'Ebook and audiobook' },
    readAlongState: { ready: 'Ready', paired: 'Paired', pairable: 'Can be paired' },
  },
}
