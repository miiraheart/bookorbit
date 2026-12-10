import { MetadataProviderKey, normalizeReadAlongLanguage, normalizeWorkToken, readAlongTitleFlags } from '@bookorbit/types';

import { canonicalizeIsbn, normalizeIsbn } from '../book-duplicates/book-duplicate-normalize';
import {
  cleanReadAlongTitle,
  LEADING_SERIES_BOOK_PATTERN,
  personAuthors,
  personSurname,
  TRAILING_SERIES_BOOK_PATTERN,
} from '../read-aloud-pairs/read-aloud-match-keys';

/** The `book_metadata` column that stores each provider's id for a book. */
export const PROVIDER_ID_COLUMNS = {
  [MetadataProviderKey.GOOGLE]: 'googleBooksId',
  [MetadataProviderKey.GOODREADS]: 'goodreadsId',
  [MetadataProviderKey.AMAZON]: 'amazonId',
  [MetadataProviderKey.HARDCOVER]: 'hardcoverId',
  [MetadataProviderKey.OPEN_LIBRARY]: 'openLibraryId',
  [MetadataProviderKey.ITUNES]: 'itunesId',
  [MetadataProviderKey.AUDIBLE]: 'audibleId',
  [MetadataProviderKey.LIBROFM]: 'librofmId',
  [MetadataProviderKey.KOBO]: 'koboId',
  [MetadataProviderKey.COMICVINE]: 'comicvineId',
  [MetadataProviderKey.RANOBEDB]: 'ranobedbId',
  [MetadataProviderKey.LUBIMYCZYTAC]: 'lubimyczytacId',
  [MetadataProviderKey.ALADIN]: 'aladinId',
} as const;

export type ProviderIdProvider = keyof typeof PROVIDER_ID_COLUMNS;
export type ProviderIdColumn = (typeof PROVIDER_ID_COLUMNS)[ProviderIdProvider];

export function providerIdColumn(provider: string): ProviderIdColumn | null {
  return Object.hasOwn(PROVIDER_ID_COLUMNS, provider) ? PROVIDER_ID_COLUMNS[provider as ProviderIdProvider] : null;
}

/**
 * Providers whose id names one edition, read from each provider's mapper: a Google Books volume,
 * a Goodreads book page (its work is a separate record), an Amazon, Audible or Apple id, a Kobo
 * product, a Libro.fm ISBN and a Comic Vine issue. Every other provider's id is treated as naming
 * the work, shared by its editions and translations: Hardcover's book slug (editions carry a
 * separate edition id), Open Library's `/works/` key, RanobeDB's book (its releases are the
 * editions), and the providers with no mapper here to prove otherwise.
 */
const EDITION_ID_PROVIDERS: ReadonlySet<string> = new Set([
  MetadataProviderKey.GOOGLE,
  MetadataProviderKey.GOODREADS,
  MetadataProviderKey.AMAZON,
  MetadataProviderKey.AUDIBLE,
  MetadataProviderKey.ITUNES,
  MetadataProviderKey.KOBO,
  MetadataProviderKey.LIBROFM,
  MetadataProviderKey.COMICVINE,
]);

/** Whether a provider's id names one edition rather than the work. */
export function isEditionIdProvider(provider: string): boolean {
  return EDITION_ID_PROVIDERS.has(provider);
}

/** What is known about a work, from a request, a search result or a book on the shelf. Every field is optional. */
export interface WorkIdentityInput {
  /** ISBN-10 or ISBN-13, any spelling. Invalid ones are ignored. */
  isbns?: ReadonlyArray<string | null | undefined>;
  /** Provider ids, keyed by metadata provider (`google`, `goodreads`, `hardcover`, `openLibrary`, ...). */
  providerIds?: ReadonlyArray<{ provider: string; id: string | null | undefined }>;
  title?: string | null;
  /** Joins the title, so "Dune" with the subtitle "House Atreides" reads as "Dune: House Atreides". */
  subtitle?: string | null;
  authors?: ReadonlyArray<string> | null;
  /** Any spelling: "fr", "fre", "French", "en-US". Placeholders such as "und" count as unknown. */
  language?: string | null;
  abridged?: boolean | null;
}

export interface WorkTitleKey {
  full: string;
  /** The part before ':' when the title has a subtitle, otherwise null. */
  head: string | null;
}

/** A work identity reduced to the keys two records are compared on. */
export interface WorkKeys {
  isbn13s: Set<string>;
  /** `provider:id` for providers whose id names one edition, the provider being a key of `PROVIDER_ID_COLUMNS`. */
  providerIds: Set<string>;
  /** `provider:id` for providers whose id names the work, shared across its editions and translations. */
  workIds: Set<string>;
  title: WorkTitleKey | null;
  surnames: Set<string>;
  /** Two-letter codes; empty when no side said. A merged identity can hold more than one. */
  languages: Set<string>;
  /** What sets one edition of a title apart from another; null without a title. */
  edition: WorkEditionKey | null;
}

/** Volume and part numbers and edition flags, read from the raw title before any of it is stripped. */
export interface WorkEditionKey {
  volumes: string;
  flags: string;
}

export type WorkMatchedOn = 'isbn' | 'provider' | 'work' | 'title';

/**
 * How two identities' languages and editions compare, strictly. `same`: both state a language and it
 * is the same, and nothing sets the editions apart. `unknown`: a side does not say its language.
 * `conflict`: different languages, or any difference in volume, part, abridgement or omnibus.
 */
export type EditionAgreement = 'same' | 'unknown' | 'conflict';

/**
 * Languages and editions compared apart, each `same`, `unknown` (a side does not say) or `conflict`
 * (both say, and differently). Languages: placeholders such as "eee", "und" or "zxx" say nothing.
 * Editions: volume or part numbers conflict only when both sides state some and none is shared, and
 * abridgement only when one side says abridged and the other unabridged; any other difference, such
 * as a flag or a number only one side states, is unknown. A side with no title says nothing, so agrees.
 */
export interface WorkAgreement {
  language: EditionAgreement;
  edition: EditionAgreement;
}

function canonicalIsbn13(value: string | null | undefined): string | null {
  const normalized = normalizeIsbn(value ?? null);
  if (!normalized) return null;
  return normalized.length === 13 ? canonicalizeIsbn(null, normalized) : canonicalizeIsbn(normalized, null);
}

/** The ISBN-10 spelling of a 978 ISBN-13, for records that only store the old form. */
export function isbn13ToIsbn10(isbn13: string): string | null {
  if (!isbn13.startsWith('978')) return null;
  const body = isbn13.slice(3, 12);
  let sum = 0;
  for (let index = 0; index < 9; index += 1) sum += Number(body[index]) * (10 - index);
  const check = (11 - (sum % 11)) % 11;
  return `${body}${check === 10 ? 'X' : check}`;
}

/**
 * Subtitles that only say what kind of book it is, so "Circe: A Novel" is "Circe" and "L'Étranger :
 * roman" is "L'Étranger". Matched against the whole subtitle, never a part of one.
 */
const GENERIC_SUBTITLES: ReadonlySet<string> = new Set([
  'anovel',
  'novel',
  'anovella',
  'amemoir',
  'athriller',
  'amystery',
  'roman',
  'unroman',
  'recit',
  'unrecit',
]);

function withoutGenericSubtitle(cleaned: string): string {
  const colon = cleaned.lastIndexOf(':');
  return colon > 0 && GENERIC_SUBTITLES.has(normalizeWorkToken(cleaned.slice(colon + 1))) ? cleaned.slice(0, colon).trim() : cleaned;
}

/**
 * Lower-cased, accents and punctuation removed, with what an audiobook edition adds ("(Unabridged)",
 * bracketed notes, "Book 2") taken off. The head is what comes before a ':' subtitle.
 */
export function workTitleKey(title: string | null | undefined, subtitle?: string | null): WorkTitleKey | null {
  const cleaned = withoutGenericSubtitle(cleanReadAlongTitle(subtitle?.trim() ? `${title ?? ''}: ${subtitle}` : (title ?? '')));
  const full = normalizeWorkToken(cleaned);
  if (!full) return null;
  const colon = cleaned.indexOf(':');
  const head = colon > 0 ? normalizeWorkToken(cleaned.slice(0, colon)) : '';
  return { full, head: head && head !== full ? head : null };
}

/**
 * Same title, or one side's head equals the other's whole title when that other side has no
 * subtitle. Two different subtitles never match: "Dune: House Atreides" is not "Dune: House Harkonnen".
 */
export function sameWorkTitle(left: WorkTitleKey | null, right: WorkTitleKey | null): boolean {
  if (!left || !right) return false;
  if (left.full === right.full) return true;
  if (left.head && !right.head && left.head === right.full) return true;
  return Boolean(right.head && !left.head && right.head === left.full);
}

/** The whole title, subtitle included: "Dune: House Atreides" is not "Dune", and "Dune: Deluxe Edition" is not either. */
export function sameFullTitle(left: WorkTitleKey | null, right: WorkTitleKey | null): boolean {
  return Boolean(left && right && left.full === right.full);
}

const SERIES_LABEL_BRACKET =
  /\([^()]*(?:#\s*\d|,\s*(?:book|volume|vol|tome)\.?\s+\S+|[a-z]\s+(?:book|volume|vol|tome)\.?\s+\S+|(?:book|volume|vol|tome)\.?\s+\S+\s+of\s+[a-z])[^()]*\)/g;
const SERIES_LABEL_SUBTITLE = /:[^:]*,\s*(?:book|volume|vol|tome)\.?\s+\S+\s*$/;
const VOLUME_MARKER = '(?:parts?|partie|volumes?|vol|books?|tomes?|livre|episode)';
const MARKER_THEN_WORD = new RegExp(`\\b${VOLUME_MARKER}\\.?\\s+([a-z]+)\\b`, 'g');
const MARKER_THEN_DIGITS = new RegExp(`\\b${VOLUME_MARKER}\\.?\\s+(\\d+)\\b`, 'g');
const WORD_THEN_MARKER = new RegExp(`\\b([a-z]+)\\s+${VOLUME_MARKER}\\b`, 'g');
const ROMAN_NUMERAL = /^(?:x{0,3})(?:ix|iv|v?i{0,3})$/;
const ORDINAL_WORDS: Readonly<Record<string, number>> = {
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
  ninth: 9,
  tenth: 10,
  premier: 1,
  premiere: 1,
  seconde: 2,
  deuxieme: 2,
  troisieme: 3,
  quatrieme: 4,
  cinquieme: 5,
};
const NUMBER_WORDS: Readonly<Record<string, number>> = {
  ...ORDINAL_WORDS,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  un: 1,
  une: 1,
  deux: 2,
  trois: 3,
  quatre: 4,
  cinq: 5,
  sept: 7,
  huit: 8,
  neuf: 9,
  dix: 10,
};
const FRENCH_ABRIDGED_PATTERN = /\babregee?\b/;
/** Says the text is whole: "Unabridged", "Non-abridged", "Non abrégé", "Version intégrale". */
const NOT_ABRIDGED_PATTERN = /\b(?:un|non[\s-]?)abridged\b|\bnon[\s-]?abregee?\b|\b(?:version|edition|texte)\s+integrale?\b/;
const FRENCH_OMNIBUS_PATTERN = /\bcoffret\b/;

function plainText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '');
}

function romanValue(token: string): number | null {
  if (!ROMAN_NUMERAL.test(token)) return null;
  const values: Record<string, number> = { i: 1, v: 5, x: 10 };
  let total = 0;
  for (let index = 0; index < token.length; index += 1) {
    const value = values[token[index]!]!;
    const next = values[token[index + 1] ?? ''] ?? 0;
    total += value < next ? -value : value;
  }
  return total || null;
}

/**
 * Every volume or part number a title states: digits, and after a marker word ("Part One", "Book II",
 * "Tome III") number words and roman numerals, and an ordinal before one ("Première partie"). A bare roman numeral of two letters
 * or more counts too; a lone "I" does not, or "I, Robot" would be volume one. A series position the
 * title only carries as a label ("(Dune Chronicles, #1)", "(Mistborn Book 1)", "(Book One of the Wheel of Time)",
 * ": Mistborn, Book 1", "Series Book 2 - Title") is left out; a bare "(Volume 1)" or "(Part One)" is not a label.
 */
export function titleVolumes(title: string | null | undefined): string {
  const text = volumeText(title);
  const numbers = markedVolumes(text);
  for (const [digits] of text.matchAll(/\d+/g)) numbers.add(Number(digits));
  for (const [token] of text.matchAll(/\b[ivx]{2,6}\b/g)) {
    const value = romanValue(token);
    if (value) numbers.add(value);
  }
  return [...numbers].sort((left, right) => left - right).join(' ');
}

function volumeText(title: string | null | undefined): string {
  return plainText(title ?? '')
    .replace(SERIES_LABEL_BRACKET, ' ')
    .replace(SERIES_LABEL_SUBTITLE, '')
    .replace(LEADING_SERIES_BOOK_PATTERN, '')
    .replace(TRAILING_SERIES_BOOK_PATTERN, '');
}

/** Only the numbers a marker word names ("Part 1", "Book Two", "Tome III", "Première partie"). */
function markedVolumes(text: string): Set<number> {
  const numbers = new Set<number>();
  for (const [, digits] of text.matchAll(MARKER_THEN_DIGITS)) numbers.add(Number(digits));
  for (const [, word] of text.matchAll(MARKER_THEN_WORD)) {
    const value = NUMBER_WORDS[word!] ?? romanValue(word!);
    if (value) numbers.add(value);
  }
  for (const [, word] of text.matchAll(WORD_THEN_MARKER)) {
    const value = ORDINAL_WORDS[word!];
    if (value) numbers.add(value);
  }
  return numbers;
}

/**
 * Abridged, summary, omnibus, part-of and dramatized, read the way the read-along scorer reads them,
 * plus the French spellings, and `unabridged` where the title says the text is whole.
 */
function editionFlags(input: WorkIdentityInput): string {
  const flags = new Set<string>(
    readAlongTitleFlags({ title: input.title, subtitle: input.subtitle, abridged: input.abridged, authors: input.authors ?? [] }, 'audio').map(
      (flag) => (flag === 'omnibus_audio' ? 'omnibus' : flag),
    ),
  );
  const text = plainText([input.title ?? '', input.subtitle ?? ''].join(' '));
  if (FRENCH_ABRIDGED_PATTERN.test(text)) flags.add('abridged');
  if (input.abridged !== true && NOT_ABRIDGED_PATTERN.test(text)) {
    flags.delete('abridged');
    flags.add('unabridged');
  }
  if (FRENCH_OMNIBUS_PATTERN.test(plainText(input.title ?? ''))) flags.add('omnibus');
  return [...flags].sort().join(' ');
}

/** Flags that set a file apart from the plain edition, so a named book that does not state them is another edition. */
const FILE_EDITION_FLAGS: ReadonlySet<string> = new Set(['abridged', 'summary', 'omnibus', 'part_of']);

/**
 * The volumes a title states once it is known to be one file's of a set of `fileCount` (the most
 * content files of one format): a lone 1 is then the first track's own number, as in "After The
 * Quake - Part 01", not a volume of the work. Any other number, as in a set tagged "Part 2", stands.
 */
export function setVolumes(volumes: string, fileCount: number): string {
  return fileCount > 1 && volumes === '1' ? '' : volumes;
}

/**
 * What a file says about its own edition, read before it is filed under the request's title: the
 * flags its tags or its release name state, and the volume or part numbers its embedded title names
 * with a marker word ("Part One", "Book 2"). A bare number in a tag can be a track or a year, and a
 * release name carries years and bitrates, so neither counts. Null when nothing is said.
 * In a set of `fileCount` files the tag title is the first file's, so its "Part 1 of 4" says nothing
 * and neither does a lone volume 1 (see `setVolumes`); the release name still speaks for the set.
 */
export function fileEditionKey(
  embedded: { title?: string | null; subtitle?: string | null; abridged?: boolean | null } | null,
  releaseTitle: string | null,
  fileCount = 1,
): WorkEditionKey | null {
  const tagFlags = words(embedded ? editionFlags(embedded) : '');
  if (fileCount > 1) tagFlags.delete('part_of');
  const flags = new Set([...tagFlags, ...words(releaseTitle ? editionFlags({ title: releaseTitle }) : '')]);
  const volumes = setVolumes([...markedVolumes(volumeText(embedded?.title))].sort((left, right) => left - right).join(' '), fileCount);
  return flags.size > 0 || volumes ? { volumes, flags: [...flags].sort().join(' ') } : null;
}

/**
 * Whether a file says it is another edition than a book: abridged, a summary, an omnibus or one part
 * of a book that does not say so, or volume numbers that book does not state. Stricter than
 * `workAgreement`, where a side that says nothing agrees, since naming a book names its edition too.
 */
export function fileEditionDiffers(file: WorkEditionKey, book: WorkEditionKey | null): boolean {
  const bookFlags = words(book?.flags ?? '');
  if ([...words(file.flags)].some((flag) => FILE_EDITION_FLAGS.has(flag) && !bookFlags.has(flag))) return true;
  return Boolean(file.volumes) && file.volumes !== (book?.volumes ?? '');
}

function sameSet(left: Set<string>, right: Set<string>): boolean {
  return left.size === right.size && [...left].every((value) => right.has(value));
}

function words(value: string): Set<string> {
  return new Set(value.split(' ').filter(Boolean));
}

function volumesAgreement(left: string, right: string): EditionAgreement {
  if (left === right) return 'same';
  if (!left || !right) return 'unknown';
  return shares(words(left), words(right)) ? 'unknown' : 'conflict';
}

function flagsAgreement(left: string, right: string): EditionAgreement {
  const [leftFlags, rightFlags] = [words(left), words(right)];
  const opposed = (one: Set<string>, other: Set<string>) => one.has('abridged') && other.has('unabridged');
  if (opposed(leftFlags, rightFlags) || opposed(rightFlags, leftFlags)) return 'conflict';
  leftFlags.delete('unabridged');
  rightFlags.delete('unabridged');
  return sameSet(leftFlags, rightFlags) ? 'same' : 'unknown';
}

function worst(...agreements: EditionAgreement[]): EditionAgreement {
  return agreements.includes('conflict') ? 'conflict' : agreements.includes('unknown') ? 'unknown' : 'same';
}

/** See `WorkAgreement`. */
export function workAgreement(left: WorkKeys, right: WorkKeys): WorkAgreement {
  const edition =
    left.edition && right.edition
      ? worst(volumesAgreement(left.edition.volumes, right.edition.volumes), flagsAgreement(left.edition.flags, right.edition.flags))
      : 'same';
  const language =
    left.languages.size === 0 || right.languages.size === 0 ? 'unknown' : sameSet(left.languages, right.languages) ? 'same' : 'conflict';
  return { language, edition };
}

/** See `EditionAgreement`: editions that are not plainly the same conflict, which is what a guess needs. */
export function editionAgreement(left: WorkKeys, right: WorkKeys): EditionAgreement {
  const { language, edition } = workAgreement(left, right);
  return edition === 'same' ? language : 'conflict';
}

/** Family names of the people among the authors: the last word, or what precedes the comma in "Harpman, Jacqueline". */
export function authorSurnames(authors: ReadonlyArray<string> | null | undefined): Set<string> {
  return new Set(
    personAuthors([...(authors ?? [])])
      .map(personSurname)
      .filter((surname): surname is string => Boolean(surname)),
  );
}

const LANGUAGE_NAMES = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' });

/** A two-letter code, or null for a placeholder ("eee", "und", "zxx") or anything that names no language ("xx"). */
function knownLanguage(value: string | null | undefined): string | null {
  const code = normalizeReadAlongLanguage(value);
  return code && LANGUAGE_NAMES.of(code) ? code : null;
}

export function workKeys(input: WorkIdentityInput): WorkKeys {
  const isbn13s = new Set((input.isbns ?? []).map(canonicalIsbn13).filter((isbn): isbn is string => isbn !== null));
  const providerIds = new Set<string>();
  const workIds = new Set<string>();
  for (const { provider, id } of input.providerIds ?? []) {
    const trimmed = id?.trim();
    if (trimmed && providerIdColumn(provider)) (EDITION_ID_PROVIDERS.has(provider) ? providerIds : workIds).add(`${provider}:${trimmed}`);
  }
  const title = workTitleKey(input.title, input.subtitle);
  const language = knownLanguage(input.language);
  return {
    isbn13s,
    providerIds,
    workIds,
    title,
    surnames: authorSurnames(input.authors),
    languages: new Set(language ? [language] : []),
    edition: title ? { volumes: titleVolumes(input.title), flags: editionFlags(input) } : null,
  };
}

function joinedWords(left: string, right: string, order: (a: string, b: string) => number): string {
  return [...new Set([...left.split(' '), ...right.split(' ')].filter(Boolean))].sort(order).join(' ');
}

/** Both sides' volume numbers and edition flags, so an abridged import read against a plain request still reads as abridged. */
function mergeEditions(left: WorkEditionKey | null, right: WorkEditionKey | null): WorkEditionKey | null {
  if (!left || !right) return left ?? right;
  return {
    volumes: joinedWords(left.volumes, right.volumes, (a, b) => Number(a) - Number(b)),
    flags: joinedWords(left.flags, right.flags, (a, b) => a.localeCompare(b)),
  };
}

/**
 * Folds several identities of one work (a request and the book it was asked from) into one. Every
 * language and every volume or edition flag either side states is kept, so a request for French
 * asked from an English book, or an abridged file filed for a plain request, is in conflict with
 * the plain edition in either language, never quietly one of them.
 */
export function mergeWorkKeys(base: WorkKeys, extra: WorkKeys): WorkKeys {
  return {
    isbn13s: new Set([...base.isbn13s, ...extra.isbn13s]),
    providerIds: new Set([...base.providerIds, ...extra.providerIds]),
    workIds: new Set([...base.workIds, ...extra.workIds]),
    title: base.title ?? extra.title,
    surnames: new Set([...base.surnames, ...extra.surnames]),
    languages: new Set([...base.languages, ...extra.languages]),
    edition: mergeEditions(base.edition, extra.edition),
  };
}

function shares(left: Set<string>, right: Set<string>): boolean {
  for (const value of left) if (right.has(value)) return true;
  return false;
}

/** The same whole title, subtitle included, and at least one author surname in common. Either side without a title never agrees. */
export function sameTitleAndSurname(left: WorkKeys, right: WorkKeys): boolean {
  return sameFullTitle(left.title, right.title) && shares(left.surnames, right.surnames);
}

/** Whole author names, accents and punctuation removed, "Bailey, Lily" read as "Lily Bailey". */
function authorNameKeys(authors: ReadonlyArray<string>): Set<string> {
  return new Set(
    authors
      .map((name) => normalizeWorkToken(name.includes(',') ? name.split(',').reverse().join(' ') : name))
      .filter((name): name is string => Boolean(name)),
  );
}

/**
 * An author's whole name in common: a surname alone is not enough, since Frank and Brian Herbert share one.
 * A name may leave out the other's initials ("Ursula Le Guin" for "Ursula K. Le Guin") but keep two words.
 */
export function sharesAuthorName(left: ReadonlyArray<string>, right: ReadonlyArray<string>): boolean {
  return shares(authorNameKeys(left), authorNameKeys(right)) || left.some((one) => right.some((other) => sameNameButInitials(one, other)));
}

function sameNameButInitials(left: string, right: string): boolean {
  const words = (name: string) =>
    (name.includes(',') ? name.split(',').reverse().join(' ') : name)
      .split(/[\s.]+/)
      .map(normalizeWorkToken)
      .filter(Boolean);
  const withoutInitials = (name: string[]) => name.filter((word) => word.length > 1).join(' ');
  const [one, other] = [words(left), words(right)];
  return (other.length > 1 && withoutInitials(one) === other.join(' ')) || (one.length > 1 && withoutInitials(other) === one.join(' '));
}

/**
 * One side's title without its subtitle is the other's whole title (see `sameWorkTitle`), an author's
 * whole name is shared and nothing sets the two apart. Looser than `compareWorkKeys`, so only a recall:
 * "Dune" by Frank Herbert still never finds "Dune: House Atreides" by Brian Herbert.
 */
export function sameTitleHeadAndAuthor(
  left: WorkKeys,
  leftAuthors: ReadonlyArray<string>,
  right: WorkKeys,
  rightAuthors: ReadonlyArray<string>,
): boolean {
  return (
    sameWorkTitle(left.title, right.title) &&
    shares(authorNameKeys(leftAuthors), authorNameKeys(rightAuthors)) &&
    editionAgreement(left, right) !== 'conflict'
  );
}

/**
 * A title stated with no author at all against another, by title alone (see `sameWorkTitle`) and
 * with nothing setting the two apart. Only a recall, for a request typed by hand with no author:
 * never more than probable, so it only ever hints.
 */
export function sameTitleWithoutAuthor(left: WorkKeys, right: WorkKeys): boolean {
  return left.surnames.size === 0 && sameWorkTitle(left.title, right.title) && editionAgreement(left, right) !== 'conflict';
}

/**
 * What the candidate probe looks a title up by: the words before any subtitle, joined by `%`, so a
 * stored "Because We Are Bad: OCD and a Girl Lost in Thought" or "Don't Look Back" is found from what
 * was typed whatever its punctuation. Null when no word is long enough to ride the trigram index.
 */
export function titleProbePattern(title: string | null | undefined): string | null {
  const words = (title ?? '')
    .split(':')[0]!
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  return words.some((word) => word.length >= 3) ? `${words.join('%')}%` : null;
}

/**
 * Why two records may be the same work, strongest reason first, or null when nothing ties them.
 * A shared ISBN, edition id or work id ties them whatever else they say; how sure that is depends
 * on `editionAgreement`. Otherwise the whole titles, subtitle included, must be equal, at least one
 * author surname shared (which survives "TRN Harpman" against "Jacqueline Harpman"), and nothing may
 * set the two apart: another language, volume, part, abridgement or omnibus.
 */
export function compareWorkKeys(left: WorkKeys, right: WorkKeys): WorkMatchedOn | null {
  if (shares(left.isbn13s, right.isbn13s)) return 'isbn';
  if (shares(left.providerIds, right.providerIds)) return 'provider';
  if (shares(left.workIds, right.workIds)) return 'work';
  if (sameTitleAndSurname(left, right) && editionAgreement(left, right) !== 'conflict') return 'title';
  return null;
}

/** What the SQL candidate probe looks up for a set of identities: every ISBN spelling, provider column values and surnames. */
export interface WorkProbe {
  isbn13s: string[];
  isbn10s: string[];
  providerIds: Map<ProviderIdColumn, string[]>;
  surnames: string[];
  /** `titleProbePattern`s, for identities with no author that recall by title alone. */
  titles?: string[];
}

export function workProbe(keys: ReadonlyArray<WorkKeys>): WorkProbe {
  const isbn13s = new Set<string>();
  const providerIds = new Map<ProviderIdColumn, Set<string>>();
  const surnames = new Set<string>();
  for (const key of keys) {
    key.isbn13s.forEach((isbn) => isbn13s.add(isbn));
    for (const entry of [...key.providerIds, ...key.workIds]) {
      const separator = entry.indexOf(':');
      const column = providerIdColumn(entry.slice(0, separator));
      if (column) providerIds.set(column, (providerIds.get(column) ?? new Set()).add(entry.slice(separator + 1)));
    }
    // Only an identity with a title can match on title, so only its surnames are worth a probe.
    if (key.title) key.surnames.forEach((surname) => surnames.add(surname));
  }
  return {
    isbn13s: [...isbn13s],
    isbn10s: [...isbn13s].map(isbn13ToIsbn10).filter((isbn): isbn is string => isbn !== null),
    providerIds: new Map([...providerIds].map(([column, ids]) => [column, [...ids]])),
    surnames: [...surnames],
  };
}
