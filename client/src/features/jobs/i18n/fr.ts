import type { EN } from './en'

export const FR: typeof EN = {
  'book-complete': {
    label: 'Version complète',
    title: 'Livre demandé en version complète',
    phases: {
      waiting: 'Récupération du format manquant',
      linking: 'Liaison des éditions',
      pairing: 'Association du livre et du livre audio',
      building: 'Création de la lecture synchronisée',
    },
    completed: 'Livre complet : livre, livre audio et lecture synchronisée.',
    failedDefault: 'Arrêté avant la création de la lecture synchronisée.',
    reasons: {
      review: 'La lecture synchronisée attend votre vérification.',
    },
  },
  'bulk-request': {
    label: 'Demande groupée',
    title: 'Demande groupée',
    titles: {
      ebook: 'Demander des livres',
      audiobook: 'Demander des livres audio',
      both: 'Demander livres et livres audio',
      complete: 'Livres en version complète',
    },
    progress: '{done} sur {total} livres',
    phases: {
      cancelling: 'Annulation après le livre en cours de demande',
    },
    completed: 'Tous les livres ont été demandés.',
    completedFailed:
      '{count, plural, one {Terminé, # livre n’a pas pu être demandé.} many {Terminé, # livres n’ont pas pu être demandés.} other {Terminé, # livres n’ont pas pu être demandés.}}',
    cancelledAt: 'Annulé après {done} livres sur {total}. Les demandes déjà faites sont conservées.',
    failedDefault: 'Arrêté avant la fin.',
    reasons: {
      selfServeLimit: 'Arrêt anticipé : trop de téléchargements sont en cours. Terminez-en ou annulez-en quelques-uns, puis recommencez.',
    },
  },
  'read-along-states': {
    label: 'Marques de lecture synchronisée',
    title: 'Mise à jour des marques de lecture synchronisée',
    titles: {
      boot: 'Marques de lecture synchronisée au démarrage du serveur',
      schedule: 'Marques de lecture synchronisée, toutes les cinq minutes',
      'pair-write': 'Marques de lecture synchronisée après une association modifiée',
      retry: 'Marques de lecture synchronisée, nouvel essai',
    },
    running: 'Lecture des associations et des suggestions',
    completed: 'Les marques et les filtres de lecture synchronisée sont à jour.',
    failedDefault: 'La mise à jour a échoué. Les marques et les filtres montrent la dernière mise à jour réussie.',
    reasons: {
      error: 'La mise à jour a échoué. Les marques et les filtres montrent la dernière mise à jour réussie.',
      interrupted: 'Arrêtée au redémarrage du serveur. La prochaine mise à jour a lieu dans les cinq minutes.',
    },
  },
  'read-along-auto-build': {
    label: 'Lecture synchronisée automatique',
    title: 'Lecture synchronisée automatique d’une nouvelle association',
    running: 'Mise en file de la lecture synchronisée',
    completed: 'Lecture synchronisée mise en file. Elle apparaît comme sa propre tâche de lecture synchronisée.',
    failedDefault: 'La lecture synchronisée n’a pas été mise en file.',
    reasons: {
      'job-active': 'Pas mise en file : une tâche de lecture synchronisée est déjà en cours pour ce livre audio.',
      'worker-unavailable':
        'Pas mise en file : le service de lecture synchronisée ne tourne pas. Lancez-la depuis la page du livre audio quand il est revenu.',
      'language-required':
        'Pas mise en file : le livre audio n’a pas de langue. Indiquez-la sur la page du livre audio, puis lancez la lecture synchronisée.',
      'unsupported-language': 'Pas mise en file : la lecture synchronisée n’est pas possible dans la langue de ce livre.',
      refused:
        'Pas mise en file : les fichiers de cette association ne permettent pas de lecture synchronisée. Vérifiez-les sur la page du livre audio.',
      error: 'Pas mise en file : une erreur est survenue. Lancez la lecture synchronisée depuis la page du livre audio.',
      interrupted: 'Arrêtée au redémarrage du serveur. Lancez la lecture synchronisée depuis la page du livre audio.',
    },
  },
}
