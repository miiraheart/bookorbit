import { Injectable } from '@nestjs/common';

import type { BookLevelMeasure } from '../../db/schema';
import { DiscoverLevelsService } from '../discover/discover-levels.service';
import { BookTextError } from '../story-guides/text/book-text.types';
import { BookTextService } from '../story-guides/text/book-text.service';
import { BookLevelsRepository, type MeasureCandidate, type RunCounts } from './book-levels.repository';
import { LEVEL_MEASURER_VERSION, measureProfile, type LevelWordList } from './level-measure';

const BATCH = 100;
/** A book with more of its sections unread than this would get a level biased by what was left out. */
const MAX_FAILED_SECTIONS = 0.1;
const FRENCH = /^(?:fr|fre|fra)(?:[-_].*)?$|^french\b|^fran[cç]ais\b/;

type BookEnd = 'measured' | 'skipped' | 'failed';

export function isFrench(language: string | null): boolean {
  return language !== null && FRENCH.test(language);
}

/** Python's `int(round(x))`: halves go to the even neighbour. */
export function pythonRoundInt(value: number): number {
  const floor = Math.floor(value);
  const rest = value - floor;
  if (rest !== 0.5) return rest < 0.5 ? floor : floor + 1;
  return floor % 2 === 0 ? floor : floor + 1;
}

/**
 * The measuring phase of a reading level run: each book whose last measure no longer holds, one at a time
 * through the text worker at background priority, its outcome stored whatever it is, and a measured level
 * written where "French at my level" and the book's CEFR field read it. A cancel stops it between books.
 */
@Injectable()
export class BookLevelMeasuring {
  constructor(
    private readonly repo: BookLevelsRepository,
    private readonly texts: BookTextService,
    private readonly levels: DiscoverLevelsService,
  ) {}

  /** Counts as they stood when the phase ended, and whether a cancel ended it. */
  async run(runId: number, lexiconId: number, onProgress: () => void): Promise<RunCounts & { cancelled: boolean }> {
    const list = await this.repo.loadLexicon(lexiconId);
    await this.repo.startMeasuring(runId, await this.repo.countStale(LEVEL_MEASURER_VERSION, lexiconId));
    onProgress();
    const counts: RunCounts = { processed: 0, measured: 0, skipped: 0, failed: 0 };
    let after = 0;
    for (
      let batch = await this.repo.nextStale(after, LEVEL_MEASURER_VERSION, lexiconId, BATCH);
      batch.length > 0;
      batch = await this.repo.nextStale(after, LEVEL_MEASURER_VERSION, lexiconId, BATCH)
    ) {
      for (const book of batch) {
        after = book.bookId;
        const end = await this.measure(book, list, lexiconId);
        counts.processed++;
        counts[end]++;
        const stop = await this.repo.progress(runId, counts);
        onProgress();
        if (stop) return { ...counts, cancelled: true };
      }
    }
    return { ...counts, cancelled: false };
  }

  private async measure(book: MeasureCandidate, list: LevelWordList, lexiconId: number): Promise<BookEnd> {
    const base = {
      bookFileId: book.bookFileId,
      bookId: book.bookId,
      fileSize: book.fileSize,
      fileMtime: book.fileMtime,
      language: book.language,
      measurerVersion: LEVEL_MEASURER_VERSION,
      lexiconId,
    };
    const save = async (outcome: BookLevelMeasure['outcome'], end: BookEnd, values: Partial<BookLevelMeasure> = {}): Promise<BookEnd> => {
      await this.repo.saveMeasure({ ...base, ...values, outcome });
      return end;
    };
    if (!isFrench(book.language)) return save('not-french', 'skipped');
    let text;
    try {
      text = await this.texts.readLevelText(book.absolutePath);
    } catch (error) {
      if (error instanceof BookTextError) return save('unreadable', 'failed');
      throw error;
    }
    if (text.sections > 0 && text.failedSections / text.sections > MAX_FAILED_SECTIONS) return save('sections-failed', 'failed');
    const result = measureProfile(text.profile, list);
    if (result.outcome === 'too-little-text') return save('too-little-text', 'skipped', { words: result.words });
    await this.repo.saveMeasure({
      ...base,
      outcome: 'measured',
      words: result.words,
      lemmas: result.lemmas,
      n95: result.n95,
      n98: result.n98,
      cov8k: result.cov8k,
      unknownPerPage: result.unknownPerPage,
      sentenceMean: result.sentenceMean,
      pages: result.pages,
      cefr: result.cefr,
    });
    await this.levels.saveMeasured({
      bookId: book.bookId,
      cefr: result.cefr,
      unknownPerPage: result.unknownPerPage,
      n95: result.n95,
      pagesEst: pythonRoundInt(result.pages),
    });
    return 'measured';
  }
}
