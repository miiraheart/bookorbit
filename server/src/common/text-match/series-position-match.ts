import { foldTextForComparison, normalizeTitleText } from './title-match';

// A fraction is one separator between two runs of digits, so "1,2,3" or "10,11,12" is a list of volumes.
const POSITION_NUMBER = String.raw`\d+(?:[.,]\d+(?![.,]?\d))?`;
const EXPLICIT_POSITION = new RegExp(
  String.raw`(?:^|[^\p{L}\p{N}])(?:book|bk|vol(?:ume)?|part)\.?\s*(?:#\s*)?(${POSITION_NUMBER})(?![\p{L}\p{N}])`,
  'giu',
);
const HASH_POSITION = new RegExp(String.raw`(?:^|[^\p{L}\p{N}])#\s*(${POSITION_NUMBER})(?![\p{L}\p{N}])`, 'gu');
const TITLE_WORD = /[\p{L}\p{M}\p{N}]+/gu;
const NUMBER_AFTER_SERIES = new RegExp(
  String.raw`[^\p{L}\p{M}\p{N}]*(?:(?:book|bk|vol|volume|part)[^\p{L}\p{M}\p{N}]+)?(${POSITION_NUMBER})(?![\p{L}\p{N}])`,
  'uy',
);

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

function parseInferredPosition(value: string | undefined): number | null {
  const parsed = parseSeriesPosition(value);
  if (parsed === null) return null;
  return Math.trunc(parsed) >= 1900 && Math.trunc(parsed) <= 2099 ? null : parsed;
}
