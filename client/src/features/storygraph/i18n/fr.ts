import type { StorygraphMessages } from './en'

export const FR: StorygraphMessages = {
  serverBlock: {
    notice: 'StoryGraph bloque le serveur (contrôle anti-robot). La synchronisation est en pause et réessaie {time}.',
    noticeSoon: 'StoryGraph bloque le serveur (contrôle anti-robot). La synchronisation est en pause et réessaie sous peu.',
    detail: 'Rien n’est perdu : les livres modifiés entre-temps restent en attente et se synchronisent au prochain essai.',
    book: 'En pause : contrôle anti-robot de StoryGraph, prochain essai {time}',
    bookSoon: 'En pause : contrôle anti-robot de StoryGraph, nouvel essai sous peu',
    lastRun:
      'Dernière synchronisation mise en pause par le contrôle anti-robot de StoryGraph : {synced} synchronisés · {skipped} ignorés · {failed} en échec',
    cookieCheck: 'Non vérifié : StoryGraph bloque le serveur (contrôle anti-robot). Cela ne dit rien de vos cookies.',
    unreadablePage: 'StoryGraph a renvoyé une page illisible pour BookOrbit (souvent un contrôle anti-robot)',
  },
}
