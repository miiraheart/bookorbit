/**
 * The fork's StoryGraph wording, kept beside the feature instead of in the locale catalogs, which
 * upstream rewrites constantly: the fork's patches have to keep applying on top of every new release.
 */
export const EN = {
  serverBlock: {
    notice: 'StoryGraph is blocking the server (bot check). Sync is paused and tries again {time}.',
    noticeSoon: 'StoryGraph is blocking the server (bot check). Sync is paused and tries again shortly.',
    detail: 'Nothing is lost: books changed meanwhile stay pending and sync on the next try.',
    book: 'Paused: StoryGraph bot check, next try {time}',
    bookSoon: 'Paused: StoryGraph bot check, trying again shortly',
    lastRun: 'Last run paused by the StoryGraph bot check: {synced} synced · {skipped} skipped · {failed} failed',
    cookieCheck: 'Not checked: StoryGraph is blocking the server (bot check). This says nothing about your cookies.',
    unreadablePage: 'StoryGraph sent a page BookOrbit could not read (often a bot check)',
  },
}

export type StorygraphMessages = typeof EN
