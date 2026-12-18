import {
  type SeriesGapPosition,
  type SeriesUnit,
  type SeriesUnitClass,
  compareSeriesRuns,
  isUnplacedInSeries,
  seriesRunOf,
  seriesUnitClass,
} from '@bookorbit/types';

import {
  FIRST_MAIN_SERIES_POSITION,
  LAST_NUMBER_SERIES_TOTAL_SOURCES,
  MAX_SERIES_TOTAL_BOOKS,
  normalizeSeriesTotalBooks,
} from '../../../common/utils/series-total-books.utils';

/**
 * A provider total turns "the books you own" into "the books the series has", which is the whole
 * point, but it also lets us name books as missing. Only trust it when nothing about the local
 * data contradicts it, because a false "you are missing #5" is worse than staying quiet.
 */
export function resolveTrustedExpectedMax(
  indices: string[],
  bookCount: number,
  integerIndices: number[],
  expectedBookCount: number | null,
  expectedBookCountSource: string | null,
): number | undefined {
  const expected = normalizeSeriesTotalBooks(expectedBookCount);
  if (expected === undefined) return undefined;

  // An owned book with no usable index would be reported missing, so every book must be numbered.
  if (indices.length !== bookCount) return undefined;
  const outsideMainRun = indices.filter(isOutsideMainRun).length;
  if (integerIndices.length + outsideMainRun !== indices.length) return undefined;
  // A count may include the prequel or the novellas owned, so only a last-number total is read past them.
  if (outsideMainRun > 0 && !LAST_NUMBER_SERIES_TOTAL_SOURCES.includes(expectedBookCountSource ?? '')) return undefined;

  // Owning a book numbered past the total means the total is stale or matched the wrong series.
  if (Math.max(...integerIndices) > expected) return undefined;

  return expected;
}

/** A prequel numbered 0 or a novella numbered between two main books. */
function isOutsideMainRun(idx: string): boolean {
  return /^0+$/.test(idx) || /^\d+\.\d+$/.test(idx);
}

function collectMissing(integerIndices: number[], from: number, to: number): number[] {
  const present = new Set(integerIndices);
  const gaps: number[] = [];
  for (let i = from; i <= to; i++) {
    if (!present.has(i)) {
      gaps.push(i);
    }
  }
  return gaps;
}

/** A whole number past any series length. It makes the line unreadable rather than being dropped, exactly as in `seriesHasGapsSql`. */
function hasOversizedIndex(indices: string[]): boolean {
  return indices.some((idx) => /^\d+$/.test(idx) && Number(idx) > MAX_SERIES_TOTAL_BOOKS);
}

function mainSequencePositions(indices: string[]): number[] {
  return indices
    .filter((idx) => /^\d+$/.test(idx))
    .map((idx) => Number(idx))
    .filter((position) => Number.isSafeInteger(position) && position >= FIRST_MAIN_SERIES_POSITION);
}

/**
 * Numbers the series should have and the library does not. Shared by the series list and the
 * series detail so the two surfaces can never name a different set of missing volumes.
 */
export function computeSeriesGaps(
  indices: string[],
  bookCount: number,
  expectedBookCount: number | null,
  expectedBookCountSource: string | null,
): number[] {
  const integerIndices = mainSequencePositions(indices);
  if (integerIndices.length === 0 || hasOversizedIndex(indices)) return [];

  const min = Math.min(...integerIndices);
  const max = Math.max(...integerIndices);

  const expectedMax = resolveTrustedExpectedMax(indices, bookCount, integerIndices, expectedBookCount, expectedBookCountSource);

  // With no trusted total only interior holes are knowable, and one book has no interior.
  if (expectedMax === undefined) {
    if (integerIndices.length < 2) return [];
    return collectMissing(integerIndices, min, max);
  }

  return collectMissing(integerIndices, 1, expectedMax);
}

/**
 * The numbers the ladder runs between, or undefined when nothing about the series is numbered
 * well enough to draw one. Mirrors {@link computeSeriesGaps} exactly, so a slot the ladder marks
 * missing is always a number the gap list also names.
 */
export function resolveLadderRange(
  indices: string[],
  bookCount: number,
  expectedBookCount: number | null,
  expectedBookCountSource: string | null,
): { from: number; to: number } | undefined {
  const integerIndices = mainSequencePositions(indices);
  if (integerIndices.length === 0 || hasOversizedIndex(indices)) return undefined;

  const min = Math.min(...integerIndices);
  const max = Math.max(...integerIndices);

  const expectedMax = resolveTrustedExpectedMax(indices, bookCount, integerIndices, expectedBookCount, expectedBookCountSource);
  return expectedMax === undefined ? { from: min, to: max } : { from: 1, to: expectedMax };
}

export type SeriesClassGaps = {
  /** The class the volume ladder runs on: volumes, or chapters in a series that has no volumes. */
  ladderClass: SeriesUnitClass;
  /** Missing numbers of the ladder class; only volumes use the expected total. Empty for a chapter ladder with several runs. */
  gaps: number[];
  /**
   * Missing chapter or issue numbers between the lowest and highest owned. Empty when the numbers
   * restart in several runs, where a bare number cannot say which run it is missing from.
   */
  chapterGaps: number[];
  /** Missing chapters and issues with their run, run by run. */
  chapterGapPositions: SeriesGapPosition[];
};

/**
 * Whether the series reads as chapters or issues only. Books with neither a unit nor a number, such
 * as specials, are no volumes of their own, so they do not turn it into a series of two kinds.
 */
export function hasOnlyChapters(members: readonly SeriesGapMember[]): boolean {
  let chapters = false;
  for (const member of members) {
    if (seriesUnitClass(member.unit) === 'chapter') chapters = true;
    else if (!isUnplacedInSeries(member)) return false;
  }
  return chapters;
}

/**
 * Gaps per unit class. A volume and a chapter never share a number line, so v1-10 with c80-100
 * misses nothing, and each run of chapters or issues is a number line of its own, so v2 #1-#3 with
 * v3 #1 misses nothing either. Mirrors `seriesHasGapsSql`: a series has gaps when either line does.
 */
export function computeSeriesClassGaps(
  members: readonly SeriesGapMember[],
  expectedBookCount: number | null,
  expectedBookCountSource: string | null,
): SeriesClassGaps {
  const chapters = members.filter((member) => seriesUnitClass(member.unit) === 'chapter');
  const runs = splitSeriesRuns(chapters);
  const chapterGapPositions = runs.flatMap(({ run, members: inRun }) =>
    computeSeriesGaps(numberedIndices(inRun), inRun.length, null, null).map((index) => ({ index, volumeIndex: run })),
  );
  const chapterGaps = runs.length > 1 ? [] : chapterGapPositions.map((position) => position.index);
  if (hasOnlyChapters(members)) return { ladderClass: 'chapter', gaps: chapterGaps, chapterGaps, chapterGapPositions };
  const volumes = members.filter((member) => seriesUnitClass(member.unit) === 'volume');
  return {
    ladderClass: 'volume',
    gaps: computeSeriesGaps(numberedIndices(volumes), volumes.length, expectedBookCount, expectedBookCountSource),
    chapterGaps,
    chapterGapPositions,
  };
}

export type SeriesGapMember = { seriesIndex: string | null; unit: SeriesUnit | null; volumeIndex?: string | null };

/**
 * Members split by the run their numbers restart in, in run order, with chapters that name no volume
 * last. Volumes and unclassified books are never in a run, so a volume line is always one group.
 */
export function splitSeriesRuns<T extends SeriesGapMember>(members: readonly T[]): { run: string | null; members: T[] }[] {
  const byRun = new Map<string | null, T[]>();
  for (const member of members) {
    const run = seriesRunOf(member.unit, member.volumeIndex);
    const list = byRun.get(run);
    if (list) list.push(member);
    else byRun.set(run, [member]);
  }
  return [...byRun.entries()].sort(([a], [b]) => compareSeriesRuns(a, b)).map(([run, inRun]) => ({ run, members: inRun }));
}

function numberedIndices(members: readonly SeriesGapMember[]): string[] {
  return members.map((member) => member.seriesIndex).filter((index): index is string => index !== null);
}
