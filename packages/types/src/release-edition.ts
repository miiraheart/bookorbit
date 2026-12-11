/**
 * What kind of recording an audiobook edition is, and who made it, read the same way for a release
 * at a source and for a copy already in the library, so a wish profile ranks both on one scale.
 *
 * `dramatized` is a full-cast production (GraphicAudio and the like), `single` is one reader, and
 * `multi` is several readers without the source calling it dramatized (a duet, a two-voice read).
 */
export const RELEASE_PRODUCTIONS = ["dramatized", "single", "multi"] as const;
export type ReleaseProduction = (typeof RELEASE_PRODUCTIONS)[number];

/** The production a tier can ask for. "Any" is the condition left out. */
export const RELEASE_PRODUCTION_WISHES = ["dramatized", "singleNarrator"] as const;
export type ReleaseProductionWish = (typeof RELEASE_PRODUCTION_WISHES)[number];

/** How GraphicAudio names itself: "GraphicAudio", "Graphic Audio LLC", "GRAPHIC AUDIO". */
const GRAPHIC_AUDIO = /graphic\s*audio/i;

/** Words a source uses for a full-cast production, in a title, a tag or a publisher line. */
const DRAMATIZED_WORDS = /\b(?:graphic\s*audio|dramati[sz](?:ed|ation)|full[\s-]+cast|audio\s+drama|radio\s+drama|audio\s+movie)\b/i;

/** A narrator credit that names the cast as a whole rather than a person. */
const CAST_CREDIT = /^(?:a\s+)?full[\s-]+cast$|^(?:the\s+)?cast$|^various(?:\s+(?:narrators|readers))?$/i;

export const GRAPHIC_AUDIO_PUBLISHER = "GraphicAudio";

export function isGraphicAudioPublisher(publisher: string | null | undefined): boolean {
  return !!publisher && GRAPHIC_AUDIO.test(publisher);
}

/** Whether any of these texts calls the edition a full-cast production. */
export function textNamesDramatization(...texts: ReadonlyArray<string | null | undefined>): boolean {
  return texts.some((text) => !!text && DRAMATIZED_WORDS.test(text));
}

export function isCastCredit(name: string): boolean {
  return CAST_CREDIT.test(name.trim());
}

/** The people credited, leaving out a "full cast" line, which says what the edition is, not who reads it. */
export function creditedReaders(narrators: readonly string[]): string[] {
  return narrators.filter((name) => name.trim() !== "" && !isCastCredit(name));
}

/**
 * The production, or null where nothing says. A cast credit, a GraphicAudio publisher or a
 * dramatized flag decides "dramatized"; otherwise the count of credited readers does.
 */
export function releaseProductionOf(edition: {
  dramatized?: boolean | null;
  narrators?: readonly string[] | null;
  publisher?: string | null;
}): ReleaseProduction | null {
  const narrators = edition.narrators ?? [];
  if (edition.dramatized === true || isGraphicAudioPublisher(edition.publisher) || narrators.some(isCastCredit)) return "dramatized";
  const readers = creditedReaders(narrators);
  if (readers.length === 0) return null;
  return readers.length === 1 ? "single" : "multi";
}

/**
 * A name reduced to what two spellings of the same person share: no accents, no case, no
 * punctuation, and initials joined, so "R. C. Bray", "R.C. Bray" and "RC Bray" all read "rc bray".
 */
export function normalizePersonName(name: string): string {
  const tokens = name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
  const joined: string[] = [];
  let previousWasInitial = false;
  for (const token of tokens) {
    const initial = token.length === 1;
    if (initial && previousWasInitial) joined[joined.length - 1] += token;
    else joined.push(token);
    previousWasInitial = initial;
  }
  return joined.join(" ");
}

/** One credit line split into people: "A, B and C", "A & B", "A; B", "A et B". */
export function splitPersonNames(text: string): string[] {
  return text
    .split(/\s*(?:,|;|&|\band\b|\bet\b|\/)\s*/i)
    .map((name) => name.trim())
    .filter((name) => name.length > 1);
}

/** Whether a wished name is among these credits, by person rather than by spelling. */
export function narratorIsCredited(wanted: string, narrators: readonly string[]): boolean {
  const target = normalizePersonName(wanted);
  if (!target) return false;
  return narrators.some((credit) => splitPersonNames(credit).some((name) => normalizePersonName(name) === target));
}

/** A publisher compared without case, spaces or a company suffix, so "Graphic Audio LLC" is "GraphicAudio". */
export function normalizePublisherName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\b(?:llc|inc|ltd|limited|gmbh|co|company|publishing|publishers|audio\s*books?)\b\.?/g, " ")
    .replace(/[^a-z0-9]+/g, "");
}

export function publisherMatches(wanted: string, publisher: string): boolean {
  const a = normalizePublisherName(wanted);
  const b = normalizePublisherName(publisher);
  return a !== "" && b !== "" && (a === b || b.startsWith(a) || a.startsWith(b));
}

/** Text compared word by word, without accents or case. */
export function foldWords(text: string): string {
  return ` ${text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()} `;
}

/** The first of these words or phrases the text holds as whole words, or null. */
export function firstWordFound(text: string, words: readonly string[]): string | null {
  const haystack = foldWords(text);
  for (const word of words) {
    const needle = foldWords(word);
    if (needle.trim() !== "" && haystack.includes(needle)) return word;
  }
  return null;
}
