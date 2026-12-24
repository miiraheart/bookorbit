/**
 * Marks that are optional in practice: accents on Latin, Greek and Cyrillic letters, and Arabic and
 * Hebrew vowel pointing. Every other script keeps its marks, since Devanagari writes vowels as marks
 * and kana voicing tells two words apart.
 */
const OPTIONAL_MARKS = /([\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Arabic}\p{Script=Hebrew}])\p{Mn}+/gu;

/** Decomposes, drops optional marks so that "Sōseki" and "Soseki" agree, and lowercases. */
export function foldTextForComparison(value: string): string {
  return value.normalize("NFKD").replace(OPTIONAL_MARKS, "$1").toLowerCase();
}

/**
 * Folds a title to its comparable form: letters, marks and digits of any script, separated by
 * single spaces.
 *
 * Restricting this to `[a-z0-9]` would empty every title written in a non-Latin script, which makes
 * two providers reporting the identical Japanese or Russian title look like different books.
 */
export function normalizeTitleText(value: string): string {
  return foldTextForComparison(value)
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
}

/** The words that tell two names apart; initials are written too many ways to count. */
function nameWords(name: string): string[] {
  const words = normalizeTitleText(name).split(" ").filter(Boolean);
  const long = words.filter((word) => word.length > 1);
  return long.length > 0 ? long : words;
}

/**
 * Whether the author a file names wrote the book: "Doyle, Arthur Conan" agrees with "Sir Arthur Conan
 * Doyle", and one name of "Pratchett; Gaiman" is enough. Null when either side names nobody.
 */
export function authorsAgree(fileAuthor: string | null, bookAuthors: readonly string[]): boolean | null {
  const asked = fileAuthor ? nameWords(fileAuthor) : [];
  const known = bookAuthors.map(nameWords).filter((words) => words.length > 0);
  if (asked.length === 0 || known.length === 0) return null;
  return known.some((words) => words.every((word) => asked.includes(word)) || asked.every((word) => words.includes(word)));
}
