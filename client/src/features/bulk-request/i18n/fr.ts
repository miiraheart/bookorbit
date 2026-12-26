import type { EN } from './en'

export const FR: typeof EN = {
  select: 'Sélectionner',
  done: 'Terminé',
  selectBook: 'Sélectionner {title}',
  selected: '{count, plural, one {# livre sélectionné} other {# livres sélectionnés}}',
  selectPage: 'Tout sélectionner sur cette page',
  clear: 'Effacer',
  barLabel: 'Demande groupée',
  actions: {
    ebook: 'Demander le livre numérique',
    audiobook: 'Demander le livre audio',
    both: 'Demander les deux',
    complete: 'Version complète',
  },
  completeHint: 'Demande le format manquant, relie et associe les deux, puis crée la lecture synchronisée.',
  tooMany: '{max} livres au plus à la fois',
  failed: 'Impossible d’envoyer la demande groupée',
  completionsFailed: 'Impossible de charger l’avancement de vos livres complets',
  sheet: {
    title: {
      ebook: 'Demande des livres numériques',
      audiobook: 'Demande des livres audio',
      both: 'Demande des livres numériques et des livres audio',
      complete: 'Livres en version complète',
    },
    description:
      'Les livres sont demandés un par un, pour ne pas solliciter tous les indexeurs en même temps. Vous pouvez fermer : la demande continue.',
    progress: '{done} sur {total} traités',
    finished: 'Tout est traité',
    stopped: 'Arrêt anticipé : trop de téléchargements sont en cours. Terminez-en ou annulez-en quelques-uns, puis recommencez.',
    queued: 'En attente',
    running: 'En cours',
    seeProgress: 'Voir l’avancement sur la page des demandes',
    notCompleted: {
      foreignRequest: {
        ebook:
          'Non suivi jusqu’à la lecture synchronisée : quelqu’un d’autre a déjà demandé le livre numérique. Rejoignez sa demande, puis redemandez la version complète de ce livre.',
        audiobook:
          'Non suivi jusqu’à la lecture synchronisée : quelqu’un d’autre a déjà demandé le livre audio. Rejoignez sa demande, puis redemandez la version complète de ce livre.',
      },
      trackingFailed:
        'Non suivi jusqu’à la lecture synchronisée : les deux formats sont là, mais leur suivi n’a pas pu démarrer. Redemandez la version complète de ce livre pour réessayer.',
      other:
        'Non suivi jusqu’à la lecture synchronisée : un format n’est ni dans votre bibliothèque ni demandé par vous. Redemandez la version complète quand ce sera le cas.',
    },
  },
  mediaKind: { ebook: 'Livre numérique', audiobook: 'Livre audio' },
  outcome: { requested: 'Demandé', skipped: 'Ignoré', failed: 'Échec' },
  reason: {
    owned: 'Déjà dans votre bibliothèque',
    possiblyOwned: 'Peut-être déjà dans votre bibliothèque',
    requested: 'Déjà demandé',
    selfServeLimit: 'Non demandé : trop de téléchargements en cours',
  },
  openRequest: 'Ouvrir la demande',
  openBook: 'Ouvrir le livre',
  getComplete: {
    action: 'Version complète',
    busy: 'Demande…',
    needsReadAlong:
      'Votre compte ne peut pas créer de lecture synchronisée, il ne peut donc pas compléter un livre. Demandez plutôt le livre numérique ou le livre audio.',
  },
  completions: {
    title: 'Livres complets',
    description:
      'Chaque livre demandé en version complète : son livre numérique et son livre audio, reliés, associés et transformés en lecture synchronisée.',
    ebook: 'Livre numérique',
    audiobook: 'Livre audio',
    paired: 'Associés',
    readAlong: 'Lecture synchronisée',
    yes: 'Oui',
    no: 'Pas encore',
    onShelf: 'En bibliothèque',
    state: {
      waiting: 'En attente des téléchargements',
      linking: 'Liaison des éditions',
      pairing: 'Association',
      building: 'Création de la lecture synchronisée',
      review: 'Lecture synchronisée à vérifier',
      ready: 'Prêt',
      attention: 'Action requise',
      failed: 'Arrêté',
    },
    progress: {
      none: 'Pas commencée',
      queued: 'En file',
      building: 'En cours',
      review: 'À vérifier',
      ready: 'Prête',
      failed: 'Échec',
    },
    reasons: {
      REQUEST_FAILED: 'Une demande a échoué.',
      REQUEST_CANCELLED: 'Une demande a été annulée.',
      REQUEST_REJECTED: 'Une demande a été refusée.',
      NOT_LINKED: 'Les deux éditions n’ont pas été reliées comme une même œuvre. Reliez-les depuis la page du livre.',
      EDITIONS_MERGED: 'Le livre numérique et le livre audio ont été fusionnés en un seul livre : il n’y a plus rien à relier ni à associer.',
      NOT_LINKED_LANGUAGE: 'Non reliées : les éditions sont dans des langues différentes.',
      NOT_LINKED_EDITION: 'Non reliées : les éditions diffèrent (tome ou version abrégée).',
      NOT_LINKED_TITLE: 'Non reliées : les titres diffèrent.',
      NOT_LINKED_AUTHOR: 'Non reliées : les auteurs diffèrent.',
      NOT_LINKED_GROUP_FULL: 'Non reliées : le livre a déjà trop d’éditions.',
      NOT_LINKED_UNAVAILABLE: 'Non reliées : l’autre édition est illisible.',
      NOT_LINKED_FAILED: 'Non reliées : la liaison a échoué.',
      NOT_LINKED_LINKED_ELSEWHERE: 'Non reliées : le livre audio est déjà relié à une autre œuvre. Vérifiez ses liens sur la page du livre.',
      LINK_REFUSED: 'Impossible de relier les éditions.',
      LINK_SKIPPED_NO_ACCESS:
        'Liaison ignorée : votre compte ne peut pas modifier l’un de ces livres ou ses éditions liées. Ils ont été associés sans elle.',
      LINK_SKIPPED_NO_PERMISSION: 'Liaison ignorée : votre compte ne peut pas modifier les détails des livres. Ils ont été associés sans elle.',
      NO_PERMISSION_READ_ALONG:
        'En pause : votre compte ne peut plus créer de lecture synchronisée. Cela reprendra là où c’était arrêté si ce droit revient.',
      PAIR_CHANGED:
        'Arrêté : le livre audio a été associé à un autre livre numérique après cette demande, et cette association plus récente est gardée. Associez-le à ce livre numérique sur la page du livre audio pour continuer, ou refaites la demande si elle a plus d’un mois.',
      NO_PLAIN_EPUB: 'Le livre numérique n’a pas d’EPUB simple à partir duquel créer la lecture synchronisée.',
      UNSUPPORTED_LANGUAGE: 'La lecture synchronisée n’est pas disponible dans la langue de ce livre.',
      LANGUAGE_REQUIRED:
        'Le livre audio n’a pas de langue indiquée, la lecture synchronisée n’a donc pas été lancée. Indiquez la langue sur la page du livre audio ; un nouvel essai a lieu toutes les quelques heures, jusqu’à 30 jours après la demande.',
      WORKER_UNAVAILABLE: 'Le service de lecture synchronisée est arrêté. Nouvel essai plus tard.',
      USER_UNAVAILABLE: 'Votre compte ne peut plus être utilisé pour cela.',
      PAIR_REFUSED: 'Impossible d’associer les deux pour la lecture synchronisée.',
      READ_ALONG_REFUSED: 'Impossible de lancer la lecture synchronisée.',
      READ_ALONG_FAILED: 'La lecture synchronisée a échoué.',
      READ_ALONG_CANCELLED: 'La lecture synchronisée a été annulée.',
      EXPIRED: 'Abandonné : ce n’était toujours pas terminé un mois après la demande. Redemandez pour recommencer.',
    },
  },
  autoBuild: {
    label: 'Créer automatiquement la lecture synchronisée des nouvelles paires livre numérique et livre audio',
    hint: 'À chaque association d’un livre numérique à un livre audio, sa lecture synchronisée est mise en file. Les paires faites avant l’activation ne sont pas touchées.',
    failed: 'Impossible d’enregistrer le réglage',
  },
}
