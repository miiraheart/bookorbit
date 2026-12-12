/** Kept beside the feature, not in the locale catalogs upstream rewrites, so the fork's patches keep applying. */
export const EN = {
  title: 'Background activity',
  orb: '{count, plural, =0 {Background activity} one {Background activity, # under way} other {Background activity, # under way}}',
  orbFailed: '{count, plural, one {Background activity, # job failed} other {Background activity, # jobs failed}}',
  empty: 'Nothing is running right now.',
  getComplete: 'Get complete',
  discover: 'Filling Discover',
  discoverLists: '{count, plural, one {# list read} other {# lists read}}',
  failed: '{count, plural, one {# job failed} other {# jobs failed}}',
  openJobs: 'Open Jobs',
  close: 'Close',
  ai: 'AI',
  aiLanguage: 'Uses a language model',
  aiLanguageNamed: 'Uses a language model: {names}',
  aiSpeech: 'Uses a speech recognition model on this server',
}

export type ActivityMessages = typeof EN
