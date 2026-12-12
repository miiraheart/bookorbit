/** Kept beside the feature, not in the locale catalogs upstream rewrites, so the fork's patches keep applying. */
export const EN = {
  via: '{protocol} via {client}',
  sendToClient: 'Send to {client} from {source}',
  sendDirect: 'Download directly from {source}',
  sendFromSource: 'Send from {source}',
  showOnly: 'Show only releases from {source}',
  showAll: 'Show releases from every source',
  cannotSearch: 'BookOrbit cannot search this source type',
  groupedFailure: '{count, plural, one {# source} other {# sources}} {state}',
  showWhich: 'Show which',
  hideWhich: 'Hide',
}

/** Wording for the failure codes the fork adds, merged beside upstream's under `bookRequests.releases.failures`. */
export const FAILURES_EN = {
  credentialUnreadable: 'saved login cannot be read',
  noAdapter: 'BookOrbit cannot search this source type',
}

export type ReleaseRouteMessages = typeof EN
