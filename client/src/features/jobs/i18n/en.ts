/** Jobs-area wording for the fork's own job types, kept beside the feature and merged under `jobsArea.types`. */
export const EN = {
  'book-complete': {
    label: 'Get complete',
    title: 'Book asked for complete',
    phases: {
      waiting: 'Getting the missing format',
      linking: 'Linking the editions',
      pairing: 'Pairing ebook and audiobook',
      building: 'Building the read-along',
    },
    completed: 'Book complete: ebook, audiobook and read-along.',
    failedDefault: 'Stopped before the read-along was made.',
    reasons: {
      review: 'The read-along is ready for your review.',
    },
  },
  'bulk-request': {
    label: 'Bulk request',
    title: 'Bulk request',
    titles: {
      ebook: 'Request ebooks',
      audiobook: 'Request audiobooks',
      both: 'Request ebooks and audiobooks',
      complete: 'Get books complete',
    },
    progress: '{done} of {total} books',
    phases: {
      cancelling: 'Cancelling after the book being asked for now',
    },
    completed: 'Every book was asked for.',
    completedFailed: '{count, plural, one {Finished, # book could not be asked for.} other {Finished, # books could not be asked for.}}',
    cancelledAt: 'Cancelled after {done} of {total} books. Requests already made stay.',
    failedDefault: 'Stopped before the end.',
    reasons: {
      selfServeLimit: 'Stopped early: too many downloads are in flight. Finish or cancel some, then ask again.',
    },
  },
  'read-along-states': {
    label: 'Read-along marks',
    title: 'Refresh of the read-along marks',
    titles: {
      boot: 'Read-along marks after the server started',
      schedule: 'Read-along marks, every five minutes',
      'pair-write': 'Read-along marks after a pair changed',
      retry: 'Read-along marks, tried again',
    },
    running: 'Reading pairs and suggestions',
    completed: 'Read-along marks and filters are up to date.',
    failedDefault: 'The refresh failed. The marks and filters show the last refresh that worked.',
    reasons: {
      error: 'The refresh failed. The marks and filters show the last refresh that worked.',
      interrupted: 'Stopped when the server restarted. The next refresh runs within five minutes.',
    },
  },
  'read-along-auto-build': {
    label: 'Automatic read-along',
    title: 'Automatic read-along for a new pair',
    running: 'Queueing the read-along',
    completed: 'Read-along queued. It shows as its own read-along job.',
    failedDefault: 'The read-along was not queued.',
    reasons: {
      'job-active': 'Not queued: a read-along job for this audiobook is already under way.',
      'worker-unavailable': 'Not queued: the read-along worker is not running. Start it from the audiobook page once it is back.',
      'language-required': 'Not queued: the audiobook has no language set. Set it on the audiobook page, then start the read-along.',
      'unsupported-language': 'Not queued: read-alongs cannot be made in this book’s language.',
      refused: 'Not queued: the files of this pair cannot make a read-along. Check them on the audiobook page.',
      error: 'Not queued: something went wrong. Start the read-along from the audiobook page.',
      interrupted: 'Stopped when the server restarted. Start the read-along from the audiobook page.',
    },
  },
}
