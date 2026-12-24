import { foldTextForComparison, normalizeTitleText } from './title-match';

// Release names put a year after the volume, "Series.1.2000.RETAIL": digits after a point that are a year are never its fraction.
const POINT_YEAR = String.raw`\.(?:19|20)\d\d(?!\d)`;
// A fraction is one separator between two runs of digits, so "1,2,3" or "10,11,12" is a list of volumes, and "3.5,4" one that starts at 3.5.
const POSITION_NUMBER = String.raw`\d+(?:(?!${POINT_YEAR})\.\d+(?!\d)(?:(?=${POINT_YEAR})|(?!\.\d))|,\d+(?!\d)(?:(?=${POINT_YEAR})|(?![.,]\d)))?`;
const EXPLICIT_POSITION = new RegExp(
  String.raw`(?:^|[^\p{L}\p{N}])(?:book|bk|vol(?:ume)?|part)\.?\s*(?:#\s*)?(${POSITION_NUMBER})(?![\p{L}\p{N}])`,
  'giu',
);
const HASH_POSITION = new RegExp(String.raw`(?:^|[^\p{L}\p{N}])#\s*(${POSITION_NUMBER})(?![\p{L}\p{N}])`, 'gu');
const TITLE_WORD = /[\p{L}\p{M}\p{N}]+/gu;
// Right after a series name only a point makes a fraction: "1,2" there starts a list, and "1.5 GB" is a size,
// so it keeps the whole number it read before fractions were read.
const NUMBER_AFTER_SERIES_NAME = String.raw`\d+(?:(?!${POINT_YEAR})\.\d+(?!\d)(?:(?=${POINT_YEAR})|(?!\.\d))(?!\s*[kmgt]i?b(?![\p{L}\p{N}])))?`;
const NUMBER_AFTER_SERIES = new RegExp(
  String.raw`[^\p{L}\p{M}\p{N}]*(?:(?:book|bk|vol|volume|part)[^\p{L}\p{M}\p{N}]+)?(${NUMBER_AFTER_SERIES_NAME})(?![\p{L}\p{N}])`,
  'uy',
);
const POSITION_LABEL = /^\d+(?:\.\d+)?$/;

/** A position as written, "3.5" or "03", a comma read as a point. Null where it is not one position. */
export function seriesPositionLabel(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const label = typeof value === 'number' ? String(value) : value.trim().replace(',', '.');
  return POSITION_LABEL.test(label) ? label : null;
}

/** Whether a position names a whole volume: "3" or "3.0", not "3.5". */
export function isWholeSeriesPosition(value: string | number | null | undefined): boolean {
  const key = positionKey(value);
  return key !== null && !key.includes('.');
}

/**
 * Decision aay5 (2026-12-23): a position only ever matches itself, compared as written the way the
 * series page orders them. "3" is "03" and "3.0", but 3.1 is not 3.10 and 3 is never 3.5.
 */
export function sameSeriesPosition(left: string | number | null | undefined, right: string | number | null | undefined): boolean {
  const a = positionKey(left);
  return a !== null && a === positionKey(right);
}

function positionKey(value: string | number | null | undefined): string | null {
  const label = seriesPositionLabel(value);
  if (label === null) return null;
  const [whole, fraction = ''] = label.split('.');
  const number = whole.replace(/^0+(?=\d)/, '');
  return /^0*$/.test(fraction) ? number : `${number}.${fraction}`;
}

export function sameSeriesName(left: string | null | undefined, right: string | null | undefined): boolean {
  if (!left?.trim() || !right?.trim()) return false;
  return normalizeTitleText(left) === normalizeTitleText(right);
}

/** Reads only explicit volume markers or a number immediately following the requested series name. */
export function inferSeriesPositionFromTitle(title: string, seriesName: string | null | undefined): string | null {
  if (!title.trim()) return null;

  if (seriesName?.trim()) {
    const folded = foldTextForComparison(title);
    const titleWords = [...folded.matchAll(TITLE_WORD)];
    const seriesTokens = normalizeTitleText(seriesName).split(' ').filter(Boolean);

    for (let start = 0; start <= titleWords.length - seriesTokens.length; start++) {
      if (!seriesTokens.every((token, offset) => titleWords[start + offset][0] === token)) continue;

      const last = titleWords[start + seriesTokens.length - 1];
      NUMBER_AFTER_SERIES.lastIndex = last.index + last[0].length;
      const inferred = parseInferredPosition(NUMBER_AFTER_SERIES.exec(folded)?.[1]);
      if (inferred !== null) return inferred;
    }
  }

  for (const pattern of [EXPLICIT_POSITION, HASH_POSITION]) {
    for (const match of title.matchAll(pattern)) {
      const inferred = parseInferredPosition(match[1]);
      if (inferred !== null) return inferred;
    }
  }

  return null;
}

function parseInferredPosition(value: string | undefined): string | null {
  const label = seriesPositionLabel(value);
  if (label === null) return null;
  const whole = Math.trunc(Number(label));
  return whole >= 1900 && whole <= 2099 ? null : label;
}
