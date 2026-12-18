import { BadRequestException, Injectable } from '@nestjs/common';
import {
  CBX_SPREAD_GAP_MAX,
  CBX_SPREAD_GAP_MIN,
  CSS_FONT_WEIGHT_MAX,
  CSS_FONT_WEIGHT_MIN,
  EPUB_COMFORT_KEYS,
  EPUB_FONT_SIZE_MAX,
  EPUB_FONT_SIZE_MIN,
  EPUB_LETTER_SPACING_MAX,
  EPUB_LETTER_SPACING_MIN,
  EPUB_PARAGRAPH_SPACING_MAX,
  EPUB_PARAGRAPH_SPACING_MIN,
  EPUB_TEXT_INDENT_MAX,
  EPUB_TEXT_INDENT_MIN,
  EPUB_WORD_SPACING_MAX,
  EPUB_WORD_SPACING_MIN,
  FONT_FAMILY_MAX,
  FONT_FAMILY_PATTERN,
  READER_GROUP_DEFAULTS,
  getFormatGroup,
  type CustomReaderTheme,
  type ReaderFormatGroup,
} from '@bookorbit/types';
import { z } from 'zod';

import type { RequestUser } from '../../common/types/request-user';
import { BookService } from '../book/book.service';
import { EPUB_COMFORT_SCHEMA_SHAPE } from './reader-comfort.schema';
import { CustomThemesService } from './custom-themes.service';
import { serverTimes } from './reader-settings-clock';
import type { DefaultsSeen, Tx } from './custom-themes.repository';
import { ReaderPreferencesRepository } from './reader-preferences.repository';
import { orderedPatch, orderedPut, orderedReset, type OrderScope, type RequestClock } from './reader-settings-ordering';

const VALID_FORMAT_GROUPS = Object.keys(READER_GROUP_DEFAULTS) as ReaderFormatGroup[];
const VALID_FORMAT_GROUPS_SET = new Set(VALID_FORMAT_GROUPS);

const EPUB_SETTINGS_SCHEMA = z
  .object({
    themeName: z.string().min(1),
    isDark: z.boolean(),
    fontFamily: z.string().min(1).max(FONT_FAMILY_MAX).regex(FONT_FAMILY_PATTERN).nullable(),
    fontWeight: z.number().int().min(CSS_FONT_WEIGHT_MIN).max(CSS_FONT_WEIGHT_MAX),
    fontStyle: z.enum(['normal', 'italic']),
    fontSize: z.number().min(EPUB_FONT_SIZE_MIN).max(EPUB_FONT_SIZE_MAX),
    lineHeight: z.number().min(0.8).max(3),
    paragraphSpacing: z.number().min(EPUB_PARAGRAPH_SPACING_MIN).max(EPUB_PARAGRAPH_SPACING_MAX),
    letterSpacing: z.number().min(EPUB_LETTER_SPACING_MIN).max(EPUB_LETTER_SPACING_MAX).nullable(),
    wordSpacing: z.number().min(EPUB_WORD_SPACING_MIN).max(EPUB_WORD_SPACING_MAX).nullable(),
    textIndent: z.number().min(EPUB_TEXT_INDENT_MIN).max(EPUB_TEXT_INDENT_MAX).nullable(),
    maxColumnCount: z.number().int().min(1).max(10),
    gap: z.number().min(0).max(0.5),
    maxInlineSize: z.number().int().min(400).max(1600),
    maxBlockSize: z.number().int().min(600).max(2400),
    justify: z.boolean(),
    hyphenate: z.boolean(),
    flow: z.enum(['paginated', 'scrolled']),
    overrideBookFormatting: z.boolean(),
    footerDisplayMode: z.union([z.literal(0), z.literal(1), z.literal(2)]),
    fixedLayoutSpread: z.enum(['auto', 'none']),
    pageChosen: z.literal(true).optional(),
    ...EPUB_COMFORT_SCHEMA_SHAPE,
  })
  .strict();

const PDF_SETTINGS_SCHEMA = z
  .object({
    scrollMode: z.enum(['vertical', 'horizontal', 'wrapped', 'page']).transform((mode) => (mode === 'wrapped' ? 'vertical' : mode)),
    spread: z.enum(['none', 'odd', 'even', 'auto']),
    zoomMode: z.enum(['fit-width', 'fit-page', 'automatic', 'custom']),
    customScale: z.number().min(0.25).max(4),
    rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
  })
  .strict();

const CBX_SETTINGS_SCHEMA = z
  .object({
    fitMode: z.enum(['fit-page', 'fit-width', 'fit-height', 'actual']),
    viewMode: z.enum(['single', 'two-page']),
    scrollMode: z.enum(['paginated', 'infinite', 'long-strip']),
    direction: z.enum(['ltr', 'rtl']),
    spreadAlignment: z.enum(['normal', 'shifted']),
    spreadGap: z.number().int().min(CBX_SPREAD_GAP_MIN).max(CBX_SPREAD_GAP_MAX).default(CBX_SPREAD_GAP_MIN),
    forceTwoPage: z.boolean(),
    widePageSingletonMode: z.enum(['auto', 'disable']),
    bgColor: z.enum(['black', 'gray', 'white']),
    // Optional, not defaulted: a default here is injected into per-book deltas too, which would
    // pin every book the reader touches to the default and override the user's cbx default.
    autoAdvance: z.boolean().optional(),
  })
  .strict();

const AUDIO_SETTINGS_SCHEMA = z
  .object({
    playbackSpeed: z.number().min(0.5).max(3),
    volume: z.number().min(0).max(1),
    skipBackSeconds: z.number().int().min(0),
    skipForwardSeconds: z.number().int().min(0),
  })
  .strict();

const FULL_SETTINGS_SCHEMA_BY_GROUP = {
  epub: EPUB_SETTINGS_SCHEMA,
  pdf: PDF_SETTINGS_SCHEMA,
  cbx: CBX_SETTINGS_SCHEMA,
  audio: AUDIO_SETTINGS_SCHEMA,
} satisfies Record<ReaderFormatGroup, z.ZodTypeAny>;

const PARTIAL_SETTINGS_SCHEMA_BY_GROUP = {
  epub: EPUB_SETTINGS_SCHEMA.partial(),
  pdf: PDF_SETTINGS_SCHEMA.partial(),
  cbx: CBX_SETTINGS_SCHEMA.partial(),
  audio: AUDIO_SETTINGS_SCHEMA.partial(),
} satisfies Record<ReaderFormatGroup, z.ZodTypeAny>;

const SETTINGS_KEYS_BY_GROUP = {
  epub: new Set(Object.keys(EPUB_SETTINGS_SCHEMA.shape)),
  pdf: new Set(Object.keys(PDF_SETTINGS_SCHEMA.shape)),
  cbx: new Set(Object.keys(CBX_SETTINGS_SCHEMA.shape)),
  audio: new Set(Object.keys(AUDIO_SETTINGS_SCHEMA.shape)),
} satisfies Record<ReaderFormatGroup, Set<string>>;

/**
 * Zod applies `.default()` while parsing a partial, so a cbx patch that never mentioned
 * `spreadGap` comes back carrying one. Writing that would pin the key on the book. Keep only the
 * keys the caller actually sent, while keeping the parsed value for each so schema transforms
 * (the pdf `wrapped` -> `vertical` rewrite) survive.
 */
function keepProvidedKeys(input: Record<string, unknown>, parsed: Record<string, unknown>): Record<string, unknown> {
  const kept: Record<string, unknown> = {};
  for (const key of Object.keys(parsed)) {
    if (Object.hasOwn(input, key)) {
      kept[key] = parsed[key];
    }
  }
  return kept;
}

const COMFORT_KEYS: readonly string[] = EPUB_COMFORT_KEYS;

/**
 * The built-in values a first PATCH folds under the row. Comfort keys stay out, so a row only
 * carries them once its owner set one, and other clients read the same rows as before.
 */
function builtinDefaultsFor(group: ReaderFormatGroup): Record<string, unknown> {
  const builtin = { ...READER_GROUP_DEFAULTS[group] } as Record<string, unknown>;
  if (group === 'epub') for (const key of COMFORT_KEYS) delete builtin[key];
  return builtin;
}

function normalizeFormatGroup(formatGroup: string): ReaderFormatGroup {
  const normalized = formatGroup.trim().toLowerCase();
  if (!VALID_FORMAT_GROUPS_SET.has(normalized as ReaderFormatGroup)) {
    throw new BadRequestException(`Invalid format group "${formatGroup}". Must be one of: ${VALID_FORMAT_GROUPS.join(', ')}`);
  }
  return normalized as ReaderFormatGroup;
}

/**
 * A full save from an older client that predates the comfort keys would otherwise wipe the reader's
 * read-along settings and colour themes, so stored comfort keys the body omits are kept.
 */
const BOOK_SCOPE: OrderScope = { legacyTimes: true, builtin: null, keepOmitted: COMFORT_KEYS };

function defaultsScope(group: ReaderFormatGroup): OrderScope {
  return { legacyTimes: false, builtin: builtinDefaultsFor(group), keepOmitted: COMFORT_KEYS };
}

const THEMES_KEY = 'customThemes';

function withoutThemes<T extends Record<string, unknown> | null>(settings: T): T {
  if (!settings || !Object.hasOwn(settings, THEMES_KEY)) return settings;
  const rest = { ...settings };
  delete rest[THEMES_KEY];
  return rest as T;
}

/** An epub defaults answer with the custom page colours from their table in place of the frozen copy. */
function withThemes(settings: Record<string, unknown> | null, themes: CustomReaderTheme[] | undefined): Record<string, unknown> | null {
  if (themes === undefined || (settings === null && themes.length === 0)) return settings;
  return { ...(settings ?? {}), [THEMES_KEY]: themes };
}

@Injectable()
export class ReaderPreferencesService {
  constructor(
    private readonly repo: ReaderPreferencesRepository,
    private readonly bookService: BookService,
    private readonly customThemes: CustomThemesService,
  ) {}

  private validateSettings(formatGroup: ReaderFormatGroup, settings: Record<string, unknown>, allowPartial: boolean): Record<string, unknown> {
    const schema = allowPartial ? PARTIAL_SETTINGS_SCHEMA_BY_GROUP[formatGroup] : FULL_SETTINGS_SCHEMA_BY_GROUP[formatGroup];
    const result = schema.safeParse(settings);
    if (!result.success) {
      const firstIssue = result.error.issues[0];
      const issuePath = firstIssue?.path.length ? firstIssue.path.join('.') : 'settings';
      const issueMessage = firstIssue?.message ?? 'Invalid settings payload';
      throw new BadRequestException(`Invalid ${formatGroup} reader settings at "${issuePath}": ${issueMessage}`);
    }
    return result.data as Record<string, unknown>;
  }

  /** Validates a sparse settings object and narrows it back to the keys the caller sent. */
  private validatePartialSettings(formatGroup: ReaderFormatGroup, settings: Record<string, unknown>): Record<string, unknown> {
    return keepProvidedKeys(settings, this.validateSettings(formatGroup, settings, true));
  }

  private validateUnsetKeys(formatGroup: ReaderFormatGroup, keys: string[]): string[] {
    const known = SETTINGS_KEYS_BY_GROUP[formatGroup];
    const unknown = keys.filter((key) => !known.has(key));
    if (unknown.length > 0) {
      throw new BadRequestException(`Invalid ${formatGroup} reader settings key in "unset": ${unknown.join(', ')}`);
    }
    return [...new Set(keys)];
  }

  async getPreference(user: RequestUser, bookFileId: number) {
    await this.bookService.verifyFileAccess(bookFileId, user);
    const row = await this.repo.findPreference(user.id, bookFileId);
    return row ? { ...row, settings: withoutThemes(row.settings as Record<string, unknown>) } : row;
  }

  /** Validates the change times: one for every key changed, or none at all (an older client). */
  private validateTimes(keys: string[], times: Record<string, unknown> | undefined): Record<string, number> | undefined {
    if (times === undefined) return undefined;
    const timed = Object.keys(times);
    const valid = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 1;
    if (timed.length !== keys.length || keys.some((key) => !Object.hasOwn(times, key) || !valid(times[key]))) {
      throw new BadRequestException('Reader settings "times" must give one positive whole number of ms for every key in "set" and "unset"');
    }
    return Object.fromEntries(keys.map((key) => [key, times[key] as number]));
  }

  private async bookScope(user: RequestUser, bookFileId: number): Promise<ReaderFormatGroup> {
    const file = await this.bookService.verifyFileAccess(bookFileId, user);
    return getFormatGroup(file.format ?? '');
  }

  async upsertPreference(user: RequestUser, bookFileId: number, settings: Record<string, unknown>, request: RequestClock) {
    const formatGroup = await this.bookScope(user, bookFileId);
    const validatedSettings = withoutThemes(this.validatePartialSettings(formatGroup, settings));
    await this.repo.savePreferenceInOrder(user.id, bookFileId, (stored) => orderedPut(stored, validatedSettings, request, BOOK_SCOPE));
  }

  async patchPreference(
    user: RequestUser,
    bookFileId: number,
    change: { set?: Record<string, unknown>; unset?: string[]; times?: Record<string, unknown> },
    request: RequestClock,
  ): Promise<Record<string, unknown> | null> {
    const formatGroup = await this.bookScope(user, bookFileId);
    const { set, unset } = change;

    const hasSet = !!set && Object.keys(set).length > 0;
    const hasUnset = !!unset && unset.length > 0;
    if (!hasSet && !hasUnset) {
      throw new BadRequestException('Reader preference patch must carry at least one key in "set" or "unset"');
    }

    // Custom page colours live on the account only: a book save that carries them leaves them out.
    const validatedSet = withoutThemes(hasSet ? this.validatePartialSettings(formatGroup, set) : {});
    const validatedUnset = (hasUnset ? this.validateUnsetKeys(formatGroup, unset) : []).filter((key) => key !== THEMES_KEY);

    const conflicting = validatedUnset.filter((key) => Object.hasOwn(validatedSet, key));
    if (conflicting.length > 0) {
      throw new BadRequestException(`Reader preference patch sets and unsets the same key: ${conflicting.join(', ')}`);
    }
    const times = this.validateTimes([...Object.keys(validatedSet), ...validatedUnset], withoutThemes(change.times ?? null) ?? undefined);

    const written = await this.repo.savePreferenceInOrder(user.id, bookFileId, (stored) =>
      orderedPatch(stored, { set: validatedSet, unset: validatedUnset, times }, request, BOOK_SCOPE),
    );
    return withoutThemes(written.settings);
  }

  async deletePreference(
    user: RequestUser,
    bookFileId: number,
    changedAt: number | undefined,
    request: RequestClock,
  ): Promise<Record<string, unknown> | null> {
    await this.bookService.verifyFileAccess(bookFileId, user);
    const written = await this.repo.savePreferenceInOrder(user.id, bookFileId, (stored) => orderedReset(stored, changedAt, request, BOOK_SCOPE));
    return written.settings;
  }

  /** Every format's account defaults, the epub ones carrying the custom page colours from their table. */
  async getAllDefaults(userId: number, request: RequestClock): Promise<Record<string, Record<string, unknown>>> {
    const rows = await this.repo.findAllDefaults(userId);
    const all = Object.fromEntries(rows.map((row) => [row.formatGroup, row.settings as Record<string, unknown>]));
    const epub = withThemes(all.epub ?? null, await this.customThemes.list(userId, request));
    if (epub) all.epub = epub;
    return all;
  }

  /** The epub defaults save's theme step: the list an older client sent whole, applied as a diff. */
  private themeStep(userId: number, sent: unknown, sentTime: number | undefined, request: RequestClock) {
    const at = () =>
      sentTime === undefined
        ? request.now
        : serverTimes([THEMES_KEY], { [THEMES_KEY]: sentTime }, request.sentAt, request.now, { resetAt: null, keyTimes: {} })[THEMES_KEY]!;
    return (tx: Tx, defaults: DefaultsSeen) => this.customThemes.withinDefaultsSave(tx, userId, defaults, sent, at, request.now);
  }

  async upsertDefault(userId: number, formatGroup: string, settings: Record<string, unknown>, request: RequestClock) {
    const normalizedGroup = normalizeFormatGroup(formatGroup);
    const validated = this.validateSettings(normalizedGroup, settings, false);
    const validatedSettings = withoutThemes(validated);
    await this.repo.saveDefaultInOrder(
      userId,
      normalizedGroup,
      (stored) => orderedPut(stored, validatedSettings, request, defaultsScope(normalizedGroup)),
      normalizedGroup === 'epub' ? this.themeStep(userId, validated[THEMES_KEY], undefined, request) : undefined,
    );
  }

  async patchDefault(
    userId: number,
    formatGroup: string,
    change: { set?: Record<string, unknown>; times?: Record<string, unknown> },
    request: RequestClock,
  ): Promise<Record<string, unknown> | null> {
    const normalizedGroup = normalizeFormatGroup(formatGroup);
    if (!change.set || Object.keys(change.set).length === 0) {
      throw new BadRequestException('Reader defaults patch must carry at least one key in "set"');
    }
    const validated = this.validatePartialSettings(normalizedGroup, change.set);
    const allTimes = this.validateTimes(Object.keys(validated), change.times);
    const validatedSet = withoutThemes(validated);
    const times = withoutThemes(allTimes ?? null) ?? undefined;
    const written = await this.repo.saveDefaultInOrder(
      userId,
      normalizedGroup,
      (stored) => orderedPatch(stored, { set: validatedSet, unset: [], times }, request, defaultsScope(normalizedGroup)),
      normalizedGroup === 'epub' ? this.themeStep(userId, validated[THEMES_KEY], allTimes?.[THEMES_KEY], request) : undefined,
    );
    return withThemes(written.settings, written.themes);
  }

  async deleteDefault(
    userId: number,
    formatGroup: string,
    changedAt: number | undefined,
    request: RequestClock,
  ): Promise<Record<string, unknown> | null> {
    const normalizedGroup = normalizeFormatGroup(formatGroup);
    const written = await this.repo.saveDefaultInOrder(
      userId,
      normalizedGroup,
      (stored) => orderedReset(stored, changedAt, request, defaultsScope(normalizedGroup)),
      normalizedGroup === 'epub' ? this.themeStep(userId, null, undefined, request) : undefined,
    );
    return withThemes(written.settings, written.themes);
  }
}
