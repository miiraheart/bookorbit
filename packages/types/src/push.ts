import { NOTIFICATION_CATEGORIES, NOTIFICATION_TYPE_META, NotificationType } from "./notification";
import type { NotificationCategory } from "./notification";

/**
 * Per category "also push to my devices" switch, stored in user settings next to
 * `notificationPreferences`. A category left unset falls back to `NOTIFICATION_PUSH_DEFAULTS`.
 */
export type NotificationPushPreferences = {
  [K in NotificationCategory]?: boolean;
};

/**
 * Whether a type pushes while its category switch is unset. Only outcomes somebody is waiting on
 * push by default; scans and other housekeeping stay in the in-app feed.
 */
export const NOTIFICATION_PUSH_DEFAULTS: Record<NotificationType, boolean> = {
  [NotificationType.ScanCompleted]: false,
  [NotificationType.ScanFailed]: false,
  [NotificationType.BooksUnavailable]: false,
  [NotificationType.BooksRestored]: false,
  [NotificationType.MetadataFetchCompleted]: false,
  [NotificationType.MetadataFetchFailed]: false,
  [NotificationType.BookDockFinalized]: false,
  [NotificationType.BookDockFinalizedWithErrors]: false,
  [NotificationType.BookDockDigest]: false,
  [NotificationType.BookDockDigestNeedsReview]: false,
  [NotificationType.BookRequestSubmitted]: false,
  [NotificationType.BookRequestApproved]: false,
  [NotificationType.BookRequestRejected]: false,
  [NotificationType.BookRequestAvailable]: true,
  [NotificationType.BookRequestNeedsReview]: true,
  [NotificationType.BookRequestNeedsRelease]: false,
  [NotificationType.BookRequestFailed]: true,
  [NotificationType.AuthorEnrichmentCompleted]: false,
  [NotificationType.AuthorEnrichmentFailed]: false,
  [NotificationType.EmailSent]: false,
  [NotificationType.EmailFailed]: false,
  [NotificationType.MigrationCompleted]: false,
  [NotificationType.MigrationFailed]: false,
  [NotificationType.FileWriteBackCompleted]: false,
  [NotificationType.FileWriteBackFailed]: false,
  [NotificationType.FileRenameCompleted]: false,
  [NotificationType.FileRenameFailed]: false,
  [NotificationType.BulkRenameCompleted]: false,
  [NotificationType.BulkRenameFailed]: false,
  [NotificationType.AchievementUnlocked]: false,
  [NotificationType.ReadAloudReady]: false,
  [NotificationType.ReadAloudNeedsReview]: false,
  [NotificationType.ReadAloudFailed]: false,
  [NotificationType.ReadAloudReviewExpiring]: false,
  [NotificationType.StoryGuideReady]: false,
  [NotificationType.StoryGuideFailed]: false,
  [NotificationType.StoryGuidesImported]: false,
  [NotificationType.StoryGuidesImportedNeedsReview]: false,
  [NotificationType.BulkRunCompleted]: false,
  [NotificationType.BulkRunCompletedWithErrors]: false,
  [NotificationType.BulkRunFailed]: false,
  [NotificationType.BulkRunInterrupted]: false,
  [NotificationType.HardcoverTokenInvalid]: false,
  [NotificationType.WatchNewBook]: true,
  [NotificationType.WatchDateChanged]: true,
  [NotificationType.WatchOutToday]: true,
  [NotificationType.WatchAvailable]: true,
  [NotificationType.WatchBelowWish]: true,
  [NotificationType.WatchLanded]: true,
  [NotificationType.WatchUpgradeAvailable]: true,
  [NotificationType.GoodreadsReadSync]: true,
  [NotificationType.WatchUpgradeLanded]: true,
  [NotificationType.WatchPatience]: true,
  [NotificationType.SeriesFollowPrompt]: true,
  [NotificationType.SeriesDigest]: true,
};

/** Tolerates junk in stored settings: anything that is not a boolean counts as unset. */
export function isPushEnabledForType(prefs: NotificationPushPreferences | null | undefined, type: NotificationType): boolean {
  const meta = NOTIFICATION_TYPE_META[type];
  if (!meta) return false;
  const stored: unknown = prefs?.[meta.category];
  if (typeof stored === "boolean") return stored;
  return NOTIFICATION_PUSH_DEFAULTS[type] === true;
}

/**
 * Category switches whose untouched state is fixed instead of derived from their types. `watches`
 * (followed authors, monitored books) is reserved before it has any type and pushes by default.
 */
export const NOTIFICATION_PUSH_CATEGORY_DEFAULTS: Partial<Record<NotificationCategory, boolean>> = {
  watches: true,
};

/** What an untouched category switch shows: its fixed default, else on when any of its types pushes by default. */
export function categoryPushDefault(category: NotificationCategory): boolean {
  return NOTIFICATION_PUSH_CATEGORY_DEFAULTS[category] ?? NOTIFICATION_CATEGORIES[category].some((type) => NOTIFICATION_PUSH_DEFAULTS[type]);
}

export interface PushVapidPublicKeyResponse {
  publicKey: string;
}

export interface PushSubscriptionKeys {
  p256dh: string;
  auth: string;
}

/** The shape `PushSubscription.toJSON()` produces; `expirationTime` is accepted and ignored. */
export interface SavePushSubscriptionRequest {
  endpoint: string;
  expirationTime?: number | null;
  keys: PushSubscriptionKeys;
}

export interface RemovePushSubscriptionRequest {
  endpoint: string;
}

/** Optional so the client can send the test text in the reader's language. */
export interface SendTestPushRequest {
  title?: string;
  body?: string;
}

export interface PushDeliveryResult {
  /** Subscriptions the send was attempted on. */
  devices: number;
  sent: number;
  failed: number;
  /** Subscriptions the push service reported gone (404/410); they are deleted. */
  expired: number;
}

/** The JSON body the service worker receives. `url` is always a same-origin path. */
export interface PushMessage {
  title: string;
  body: string;
  url: string;
  tag: string;
}
