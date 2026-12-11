/**
 * Language codes shared by the release matcher and by anything that has to offer a language to
 * choose from.
 *
 * Here rather than in the server, because the two have to agree exactly. A request states a
 * language, the matcher compares every release against it as a hard filter, and a picker offers
 * the choice: if the offered list and the comparable set ever drift apart, a user picks a language
 * that silently matches nothing and the request comes back empty for a book that is right there.
 */

/**
 * Three-letter codes that do not simply truncate to their two-letter form.
 *
 * Sources state either. A metadata provider writes "spa" where a request states "es", and
 * truncating "spa" to "sp" would hard-filter out every Spanish release. Both the bibliographic and
 * terminological variants are listed, since sources use either.
 */
export const ISO_639_2_TO_1: Record<string, string> = {
  alb: "sq",
  sqi: "sq",
  ara: "ar",
  arm: "hy",
  hye: "hy",
  baq: "eu",
  eus: "eu",
  ben: "bn",
  bul: "bg",
  bur: "my",
  mya: "my",
  cat: "ca",
  chi: "zh",
  zho: "zh",
  cze: "cs",
  ces: "cs",
  dan: "da",
  dut: "nl",
  nld: "nl",
  est: "et",
  fin: "fi",
  geo: "ka",
  kat: "ka",
  ger: "de",
  deu: "de",
  gre: "el",
  ell: "el",
  heb: "he",
  hin: "hi",
  hrv: "hr",
  hun: "hu",
  ice: "is",
  isl: "is",
  ind: "id",
  ita: "it",
  jpn: "ja",
  kor: "ko",
  lav: "lv",
  lit: "lt",
  mac: "mk",
  mkd: "mk",
  mao: "mi",
  mri: "mi",
  may: "ms",
  msa: "ms",
  nor: "no",
  per: "fa",
  fas: "fa",
  pol: "pl",
  por: "pt",
  rum: "ro",
  ron: "ro",
  rus: "ru",
  slo: "sk",
  slk: "sk",
  slv: "sl",
  spa: "es",
  srp: "sr",
  swe: "sv",
  tha: "th",
  tib: "bo",
  bod: "bo",
  tur: "tr",
  ukr: "uk",
  vie: "vi",
  wel: "cy",
  cym: "cy",
};

/**
 * Languages that never needed a mapping, because their three-letter form truncates to the right
 * two letters on its own. Listed because the map is not a catalogue of supported languages, only of
 * the awkward ones, so deriving the offered list from it alone would omit these.
 */
const SELF_TRUNCATING_CODES = ["en", "fr", "af", "ga", "gl", "la", "nn", "sw", "ta", "te", "ur", "bs", "eo", "lb", "mt", "nb"];

/** The two-letter codes offered when choosing a language. */
export const REQUEST_LANGUAGE_CODES: readonly string[] = [...new Set([...Object.values(ISO_639_2_TO_1), ...SELF_TRUNCATING_CODES])].sort();

/**
 * Compares only the language subtag, so "en" and "eng" and "en-GB" all agree. A three-letter code
 * with no two-letter form ("fil", "yue") is compared as it is: cut to two letters it would name
 * another language ("fi", Finnish).
 */
export function normalizeLanguage(value: string): string {
  const subtag = value.toLowerCase().split(/[-_]/)[0];
  if (subtag.length !== 3) return subtag.slice(0, 2);
  return ISO_639_2_TO_1[subtag] ?? (THREE_LETTER_TRUNCATING.has(subtag) ? subtag.slice(0, 2) : (twoLetterAlias(subtag) ?? subtag));
}

/** Whether a release's stated language is one the request can accept. */
export function languagesAgree(requested: string, released: string): boolean {
  return normalizeLanguage(requested) === normalizeLanguage(released);
}

/**
 * A language as a code the request can carry, or null.
 *
 * Deliberately not restricted to `REQUEST_LANGUAGE_CODES`. That list is what a person is *offered*,
 * and it is curated; this is what a *provider* may already have stated. Narrowing here to the
 * offered list would silently drop the language from any request for a book in something the
 * dropdown happens not to list, turning a filter the matcher handled perfectly well into no filter
 * at all. Any real ISO 639-1 language is kept, and the matcher compares it the same way it always did.
 *
 * Accepts a tag ("en-US"), a three-letter code ("eng", "fra"; one with no two-letter form such as
 * "fil", "yue" or "haw" stays three letters) or a name in English or in the language itself
 * ("English", "English (US)", "Belarusian", "français"). Anything else is no language: a placeholder
 * ("und", "xxx") or junk ("eee") must not become a filter that every release fails.
 */
export function toRequestLanguage(value: string | null | undefined): string | null {
  const lowered = value?.trim().toLowerCase();
  if (!lowered) return null;
  const subtag = lowered.split(/[-_]/)[0];
  if (/^[a-z]{2}$/.test(subtag)) return isKnownTwoLetterCode(subtag) ? subtag : null;
  // Never truncated: "eee" is junk, and cutting it to "ee" would name Ewe.
  if (/^[a-z]{3}$/.test(subtag)) {
    return ISO_639_2_TO_1[subtag] ?? (THREE_LETTER_TRUNCATING.has(subtag) ? subtag.slice(0, 2) : (twoLetterAlias(subtag) ?? threeLetterLanguage(subtag)));
  }
  // A name, with any region after it left out: "English (US)" is English.
  const name = lowered.replace(/\s*[(\[].*$/, "").trim();
  return allTwoLetterCodes().find((code) => languageNamesOf(code).includes(name)) ?? null;
}

/**
 * Whether a string is a well-formed language tag naming a real language ("en", "en-US", "pt-BR",
 * "fil", "yue-HK"), as opposed to a name or junk. What a file states as such is kept as it is.
 */
export function isLanguageTag(value: string | null | undefined): boolean {
  const trimmed = value?.trim();
  if (!trimmed || !/^[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{1,8})*$/.test(trimmed)) return false;
  try {
    Intl.getCanonicalLocales(trimmed.replace(/_/g, "-"));
  } catch {
    return false;
  }
  const subtag = trimmed.toLowerCase().split(/[-_]/)[0];
  return subtag.length === 2 ? isKnownTwoLetterCode(subtag) : toRequestLanguage(subtag) !== null;
}

/** A three-letter code with no two-letter form, in its canonical spelling ("tgl" is "fil"), or null. */
function threeLetterLanguage(code: string): string | null {
  let canonical = code;
  try {
    canonical = Intl.getCanonicalLocales(code)[0] ?? code;
  } catch {
    return null;
  }
  if (!/^[a-z]{3}$/.test(canonical) || NO_LANGUAGE_SUBTAGS.has(canonical)) return null;
  englishCodeNames ??= new Intl.DisplayNames(["en"], { type: "language", fallback: "none" });
  try {
    const name = englishCodeNames.of(canonical);
    return name && name.toLowerCase() !== canonical ? canonical : null;
  } catch {
    return null;
  }
}

let twoLetterCodes: string[] | null = null;

/** Every ISO 639-1 code the locale data knows, offered ones first. */
function allTwoLetterCodes(): string[] {
  if (twoLetterCodes) return twoLetterCodes;
  const letters = "abcdefghijklmnopqrstuvwxyz";
  const all: string[] = [];
  for (const first of letters) for (const second of letters) all.push(first + second);
  twoLetterCodes = [...REQUEST_LANGUAGE_CODES, ...all.filter((code) => !REQUEST_LANGUAGE_CODES.includes(code) && isKnownTwoLetterCode(code))];
  return twoLetterCodes;
}

/** Three-letter codes whose two-letter form is their first two letters. */
const THREE_LETTER_TRUNCATING = new Set(["eng", "fre", "fra", "afr", "gle", "glg", "lat", "nno", "nob", "swa", "tam", "tel", "urd", "bos", "epo", "ltz", "mlt"]);

/** The ISO 639-1 code a three-letter code stands for ("bel" is "be"), from the locale data itself. */
function twoLetterAlias(code: string): string | null {
  try {
    const canonical = Intl.getCanonicalLocales(code)[0] ?? "";
    return /^[a-z]{2}$/.test(canonical) && isKnownTwoLetterCode(canonical) ? canonical : null;
  } catch {
    return null;
  }
}

let englishCodeNames: Intl.DisplayNames | null = null;

/** Whether a two-letter code is an ISO 639-1 language, not merely two letters. */
function isKnownTwoLetterCode(code: string): boolean {
  if (REQUEST_LANGUAGE_CODES.includes(code)) return true;
  englishCodeNames ??= new Intl.DisplayNames(["en"], { type: "language", fallback: "none" });
  try {
    const name = englishCodeNames.of(code);
    return !!name && name.toLowerCase() !== code;
  } catch {
    return false;
  }
}

/** Codes that say there is no single language, which no language-specific model can use. */
const NO_LANGUAGE_SUBTAGS = new Set(["und", "mul", "mis", "zxx"]);

let englishLanguageNames: Intl.DisplayNames | null = null;
const languageNamesByCode = new Map<string, readonly string[]>();

/** A code's name in English and in the language itself, lowercased. */
function languageNamesOf(code: string): readonly string[] {
  let names = languageNamesByCode.get(code);
  if (names) return names;
  englishLanguageNames ??= new Intl.DisplayNames(["en"], { type: "language", fallback: "none" });
  const found = new Set<string>();
  try {
    const english = englishLanguageNames.of(code);
    if (english) found.add(english.toLowerCase());
    const own = new Intl.DisplayNames([code], { type: "language", fallback: "none" }).of(code);
    if (own) found.add(own.toLowerCase());
  } catch {
    // Not a language code; nothing to match by name.
  }
  names = [...found];
  languageNamesByCode.set(code, names);
  return names;
}

/**
 * The language subtag a stored language value names ("en" for "en-GB", "eng" or "English"), or null.
 *
 * Book metadata states a language as a tag, a three-letter code or a name, and a name is not a tag:
 * `Intl.Locale` accepts "english" as a well-formed subtag and hands it straight back. Names are
 * matched in English and in the language's own name, against the request languages plus
 * `extraCodes` for anything those do not list.
 */
export function languageSubtagOf(value: string | null | undefined, extraCodes: readonly string[] = []): string | null {
  const lowered = value?.trim().toLowerCase();
  if (!lowered) return null;
  const named = [...REQUEST_LANGUAGE_CODES, ...extraCodes].find((code) => languageNamesOf(code).includes(lowered));
  if (named) return named;
  let language: string | undefined;
  try {
    language = new Intl.Locale(lowered).language;
  } catch {
    return null;
  }
  return language && /^[a-z]{2,3}$/.test(language) && !NO_LANGUAGE_SUBTAGS.has(language) ? language : null;
}
