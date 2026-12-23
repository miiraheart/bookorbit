import { foldTextForComparison, normalizeTitleText } from './title-match';

const SERIES_POSITION_MARKERS = new Set(['book', 'bk', 'vol', 'volume', 'part']);
// A fraction is one separator between two runs of digits: "1,2,3" is a list of volumes, not 1.2.
const POSITION_NUMBER = String.raw`\d+(?:[.,]\d+(?![.,]\d))?`;
const EXPLICIT_POSITION = new RegExp(
  String.raw`(?:^|[^\p{L}\p{N}])(?:book|bk|vol(?:ume)?|part)\.?\s*(?:#\s*)?(${POSITION_NUMBER})(?![\p{L}\p{N}])`,
  'giu',
);
const HASH_POSITION = new RegExp(String.raw`(?:^|[^\p{L}\p{N}])#\s*(${POSITION_NUMBER})(?![\p{L}\p{N}])`, 'gu');
const POSITION_TOKEN = new RegExp(String.raw`${POSITION_NUMBER}|[\p{L}\p{M}\p{N}]+`, 'gu');

export function parseSeriesPosition(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = typeof value === 'number' ? value : Number(value.replace(',', '.'));
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

export function sameSeriesPosition(left: string | number | null | undefined, right: string | number | null | undefined): boolean {
  const a = parseSeriesPosition(left);
  const b = parseSeriesPosition(right);
  return a !== null && b !== null && a === b;
}

export function sameSeriesName(left: string | null | undefined, right: string | null | undefined): boolean {
  if (!left?.trim() || !right?.trim()) return false;
  return normalizeTitleText(left) === normalizeTitleText(right);
}

/** Reads only explicit volume markers or a number immediately following the requested series name. */
export function inferSeriesPositionFromTitle(title: string, seriesName: string | null | undefined): number | null {
  if (!title.trim()) return null;

  if (seriesName?.trim()) {
    const titleTokens = positionTokens(title);
    const seriesTokens = positionTokens(seriesName);

    for (let start = 0; start <= titleTokens.length - seriesTokens.length; start++) {
      if (!seriesTokens.every((token, offset) => titleTokens[start + offset] === token)) continue;

      let position = start + seriesTokens.length;
      if (SERIES_POSITION_MARKERS.has(titleTokens[position] ?? '')) position++;
      const inferred = parseInferredPosition(titleTokens[position]);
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

/** The words of a title as `normalizeTitleText` splits them, except that "3.5" stays one token. */
function positionTokens(value: string): string[] {
  return foldTextForComparison(value).match(POSITION_TOKEN) ?? [];
}

function parseInferredPosition(value: string | undefined): number | null {
  const parsed = parseSeriesPosition(value);
  if (parsed === null) return null;
  return Number.isInteger(parsed) && parsed >= 1900 && parsed <= 2099 ? null : parsed;
}
