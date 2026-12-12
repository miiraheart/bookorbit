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
}
