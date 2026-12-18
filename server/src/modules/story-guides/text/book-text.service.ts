import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';

import { ConcurrencyGate } from '../../../common/utils/concurrency-gate';
import { bookTextConfig } from '../../../config/config';
import { readStoryPrint, type StoryPrintAnswer, type StoryPrintRequest } from '../print/story-print-reader';
import { readBookText, textWorkerFile, type ReadBookTextOptions, type TextWorkerFile } from './book-text-reader';
import type { BookText } from './book-text.types';
import type { LevelText } from './level-text';
import { startTextWorker } from './text-worker';
import { TextWorkerPool } from './text-worker-pool';

export type { LevelProfile, LevelText } from './level-text';

/** Someone waiting on the answer (a build, an import check, a page) goes before work that runs on its own. */
export type BookTextPriority = 'interactive' | 'background';

export interface BookTextReadOptions extends Pick<ReadBookTextOptions, 'sketch' | 'timeoutMs'> {
  priority?: BookTextPriority;
}

/**
 * A book's text, read in a worker thread, for every module that needs it. Each worker may take over a
 * gigabyte, so all of them share one cap; a read's time limit starts when its worker does, not while
 * it waits. Throws `BookTextError` as `readBookText` does.
 */
@Injectable()
export class BookTextService {
  private readonly gate: ConcurrencyGate;
  /** Level workers take one book after another, so a night's run loads the reader once per 25 books. */
  private readonly levelWorkers = new TextWorkerPool<TextWorkerFile, LevelText>(() => startTextWorker(__dirname, 'book-level.worker'));

  constructor(@Inject(bookTextConfig.KEY) config: Pick<ConfigType<typeof bookTextConfig>, 'maxConcurrentWorkers'>) {
    this.gate = new ConcurrencyGate(config.maxConcurrentWorkers);
  }

  read(absolutePath: string, { priority = 'background', ...options }: BookTextReadOptions = {}): Promise<BookText> {
    return this.gate.run(() => readBookText(absolutePath, options), { priority: priority === 'interactive' });
  }

  /**
   * The word profile the reading level measurer reads (measurer version 1), work that runs on its own and so
   * waits behind anyone waiting on an answer. Only the profile crosses from the worker. Throws `BookTextError`.
   */
  async readLevelText(absolutePath: string): Promise<LevelText> {
    const file = await textWorkerFile(absolutePath);
    return this.gate.run(() => this.levelWorkers.answer(file), { priority: false });
  }

  /** A story print of the book, for a guide being placed on it while somebody waits. */
  readPrint(absolutePath: string, request: StoryPrintRequest): Promise<StoryPrintAnswer> {
    return this.gate.run(() => readStoryPrint(absolutePath, request), { priority: true });
  }
}
