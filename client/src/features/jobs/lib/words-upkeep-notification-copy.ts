import { NotificationType } from '@bookorbit/types'

const UPKEEP = 'jobsArea.types.words-upkeep'

/**
 * Words a failing Reverso check in the reader's locale from its `meta.code`, with the Jobs area's
 * reason for it so both read the same. Null for any other type; the server's English text shows then.
 */
export function wordsUpkeepNotificationCopy(
  notification: { type: string; meta: Record<string, unknown> | null },
  t: (key: string) => string,
  te: (key: string) => boolean,
): { title: string; message: string } | null {
  if (notification.type !== NotificationType.WordsLookupsFailing) return null
  const code = notification.meta?.code
  const reason = typeof code === 'string' ? `${UPKEEP}.reasons.${code}` : null
  return { title: t('notifications.words.lookupsFailingTitle'), message: t(reason && te(reason) ? reason : `${UPKEEP}.failedDefault`) }
}
