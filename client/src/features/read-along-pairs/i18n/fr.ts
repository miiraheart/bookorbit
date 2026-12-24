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
  readyShort: 'Synchro',
  pairedShort: 'Associé',
  pairableShort: 'Paire possible',
  readAlong: 'Lecture synchronisée',
  readAlongHint: 'Ouvrir la lecture synchronisée : le texte se surligne pendant la narration',
  createReadAlong: 'Créer la lecture synchronisée',
  createReadAlongHint: 'Créer une lecture synchronisée à partir du livre numérique et du livre audio',
  setUpReadAlong: 'Configurer la lecture synchronisée',
  pairHintAudiobook: 'Associe le texte à votre livre audio',
  pairHintEbook: 'Associe la narration à votre livre numérique',
  pairHintBook: 'Associer ce livre à son autre format pour créer une lecture synchronisée',
  unpairConfirm: {
    title: '{count, plural, one {Supprimer cette lecture synchronisée ?} other {Supprimer # lectures synchronisées ?}}',
    description: '{names} : supprimé du disque définitivement. Le livre audio et le livre numérique restent tels quels.',
    confirm: '{count, plural, one {Supprimer la lecture synchronisée} other {Supprimer les lectures synchronisées}}',
    cancel: '{count, plural, one {La garder} other {Les garder}}',
  },
}

export const FILTER_FR: typeof FILTER_EN = {
  fields: { mediaKinds: 'Médias', readAlongState: 'Lecture synchronisée' },
  values: {
    mediaKinds: { ebook: 'Livre numérique', audiobook: 'Livre audio', both: 'Livre numérique et livre audio' },
    readAlongState: { ready: 'Prête', paired: 'Associé', pairable: 'Peut être associé' },
  },
}
