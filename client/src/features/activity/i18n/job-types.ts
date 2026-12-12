/** Jobs-area wording for the fork's own job types, merged under `jobsArea.types` beside upstream's. */
export const JOB_TYPES_EN = {
  'book-complete': {
    label: 'Get complete',
    phases: {
      waiting: 'Getting the missing format',
      linking: 'Linking the editions',
      pairing: 'Pairing ebook and audiobook',
      building: 'Building the read-along',
      review: 'Read-along waiting for review',
    },
    completed: 'Book complete.',
    failedDefault: 'Stopped, needs a look.',
  },
  'discover-refresh': {
    label: 'Discover fill',
    title: 'Discover',
    running: 'Reading lists',
    completed: 'Discover filled.',
    completedFailed: '{count, plural, one {Discover filled, # list could not be read.} other {Discover filled, # lists could not be read.}}',
    failedDefault: 'The fill stopped early.',
  },
  'goodreads-sync': {
    label: 'Goodreads sync',
    title: 'Goodreads',
    running: 'Reading the shelves',
    completed: 'Shelves read.',
    completedCount: '{count, plural, =0 {Read, no books there.} one {# book read from Goodreads.} other {# books read from Goodreads.}}',
    failedDefault: 'Goodreads could not be read. The reason is on the Goodreads page.',
    reasons: {
      blocked: 'Goodreads refused the request. It is tried again at the next sync.',
      unreachable: 'Goodreads did not answer. It is tried again at the next sync.',
    },
  },
}

export const JOB_TYPES_FR: typeof JOB_TYPES_EN = {
  'book-complete': {
    label: 'Version complète',
    phases: {
      waiting: 'Récupération du format manquant',
      linking: 'Liaison des éditions',
      pairing: 'Association du livre et du livre audio',
      building: 'Création de la lecture synchronisée',
      review: 'Lecture synchronisée en attente de vérification',
    },
    completed: 'Livre complet.',
    failedDefault: 'Arrêté, à vérifier.',
  },
  'discover-refresh': {
    label: 'Remplissage de Découvrir',
    title: 'Découvrir',
    running: 'Lecture des listes',
    completed: 'Découvrir rempli.',
    completedFailed:
      '{count, plural, one {Découvrir rempli, # liste n’a pas pu être lue.} many {Découvrir rempli, # listes n’ont pas pu être lues.} other {Découvrir rempli, # listes n’ont pas pu être lues.}}',
    failedDefault: 'Le remplissage s’est arrêté avant la fin.',
  },
  'goodreads-sync': {
    label: 'Synchronisation Goodreads',
    title: 'Goodreads',
    running: 'Lecture des étagères',
    completed: 'Étagères lues.',
    completedCount:
      '{count, plural, =0 {Lu, aucun livre.} one {# livre lu sur Goodreads.} many {# livres lus sur Goodreads.} other {# livres lus sur Goodreads.}}',
    failedDefault: 'Goodreads n’a pas pu être lu. La raison est sur la page Goodreads.',
    reasons: {
      blocked: 'Goodreads a refusé la demande. Nouvel essai à la prochaine synchronisation.',
      unreachable: 'Goodreads n’a pas répondu. Nouvel essai à la prochaine synchronisation.',
    },
  },
}
