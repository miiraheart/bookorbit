import type { ActivityMessages } from './en'

export const FR: ActivityMessages = {
  title: 'Activité en arrière-plan',
  orb: '{count, plural, =0 {Activité en arrière-plan} one {Activité en arrière-plan, # en cours} many {Activité en arrière-plan, # en cours} other {Activité en arrière-plan, # en cours}}',
  orbFailed:
    '{count, plural, one {Activité en arrière-plan, # tâche en échec} many {Activité en arrière-plan, # tâches en échec} other {Activité en arrière-plan, # tâches en échec}}',
  empty: 'Rien n’est en cours pour le moment.',
  getComplete: 'Version complète',
  discover: 'Remplissage de Découvrir',
  discoverLists: '{count, plural, one {# liste lue} many {# listes lues} other {# listes lues}}',
  failed: '{count, plural, one {# tâche en échec depuis 24 h} many {# tâches en échec depuis 24 h} other {# tâches en échec depuis 24 h}}',
  olderFailed: '{count, plural, one {# échec plus ancien} many {# échecs plus anciens} other {# échecs plus anciens}}',
  dismissAll: 'Tout masquer',
  openJobs: 'Ouvrir Tâches',
  close: 'Fermer',
  ai: 'IA',
  aiLanguage: 'Utilise un modèle de langage',
  aiLanguageNamed: 'Utilise un modèle de langage : {names}',
  aiSpeech: 'Utilise un modèle de reconnaissance vocale sur ce serveur',
}
