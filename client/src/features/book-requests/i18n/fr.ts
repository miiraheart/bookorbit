import type { FAILURES_EN, ReleaseRouteMessages } from './en'

export const FR: ReleaseRouteMessages = {
  via: '{protocol} via {client}',
  sendToClient: 'Envoyer à {client} depuis {source}',
  sendDirect: 'Télécharger directement depuis {source}',
  sendFromSource: 'Envoyer depuis {source}',
  showOnly: 'Afficher seulement les versions de {source}',
  showAll: 'Afficher les versions de toutes les sources',
  cannotSearch: 'BookOrbit ne sait pas chercher ce type de source',
  groupedFailure: '{count, plural, one {# source} many {# sources} other {# sources}} : {state}',
  showWhich: 'Voir lesquelles',
  hideWhich: 'Masquer',
}

export const FAILURES_FR: typeof FAILURES_EN = {
  credentialUnreadable: 'identifiants enregistrés illisibles',
  noAdapter: 'BookOrbit ne sait pas chercher ce type de source',
}
