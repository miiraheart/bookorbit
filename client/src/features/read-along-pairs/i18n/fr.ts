import type { FILTER_EN, MARKS_EN } from './en'

export const MARKS_FR: typeof MARKS_EN = {
  group: 'Formats et lecture synchronisée',
  ebook: 'Livre numérique',
  audiobook: 'Livre audio',
  ebookElsewhere: 'Livre numérique dans une autre fiche',
  audiobookElsewhere: 'Livre audio dans une autre fiche',
  ready: 'Lecture synchronisée prête',
  paired: 'Associé pour la lecture synchronisée',
  pairable: 'Peut être associé pour la lecture synchronisée',
  pair: 'Associer',
  pairHint: 'Associer dans Outils, Lecture synchronisée',
}

export const FILTER_FR: typeof FILTER_EN = {
  fields: { mediaKinds: 'Médias', readAlongState: 'Lecture synchronisée' },
  values: {
    mediaKinds: { ebook: 'Livre numérique', audiobook: 'Livre audio', both: 'Livre numérique et livre audio' },
    readAlongState: { ready: 'Prête', paired: 'Associé', pairable: 'Peut être associé' },
  },
}
