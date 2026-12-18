import { MetadataProviderKey } from '@bookorbit/types';

/**
 * Upper bound for a provider-reported series length. Matches the ceiling the series gap
 * finder already applies, so a nonsense total can never widen gap detection past it.
 */
export const MAX_SERIES_TOTAL_BOOKS = 10_000;

/**
 * Providers report series length as untrusted JSON: missing, null, floats, negatives and
 * numeric strings all occur. Returns undefined for anything that is not a usable count.
 */
export function normalizeSeriesTotalBooks(value: unknown): number | undefined {
  const numeric = typeof value === 'string' ? Number(value.trim()) : value;
  if (typeof numeric !== 'number' || !Number.isInteger(numeric)) return undefined;
  if (numeric < 1 || numeric > MAX_SERIES_TOTAL_BOOKS) return undefined;
  return numeric;
}

/**
 * Where the main run of a series starts. A book numbered below it, such as a #0 prequel, sits
 * outside the run: it is never missing and never decides where the run starts or ends.
 */
export const FIRST_MAIN_SERIES_POSITION = 1;

/** Source marker for a total a person typed in the metadata editor. */
export const MANUAL_SERIES_TOTAL_SOURCE = 'manual';

/**
 * Sources whose total is the number of the last main book rather than a count of books. Only such
 * a total can be read past a prequel or a novella the reader owns: a count may include them. A
 * manual total is a count, because the metadata editor asks for the books in the series.
 */
export const LAST_NUMBER_SERIES_TOTAL_SOURCES: readonly string[] = [MetadataProviderKey.HARDCOVER];
