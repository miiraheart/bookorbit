import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';

import { ConcurrencyGate } from '../../../common/utils/concurrency-gate';
import { bookTextConfig } from '../../../config/config';
import { readStoryPrint, type StoryPrintAnswer, type StoryPrintRequest } from '../print/story-print-reader';
import { readBookText, type ReadBookTextOptions } from './book-text-reader';
import type { BookText } from './book-text.types';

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

  constructor(@Inject(bookTextConfig.KEY) config: Pick<ConfigType<typeof bookTextConfig>, 'maxConcurrentWorkers'>) {
    this.gate = new ConcurrencyGate(config.maxConcurrentWorkers);
  }

  read(absolutePath: string, { priority = 'background', ...options }: BookTextReadOptions = {}): Promise<BookText> {
    return this.gate.run(() => readBookText(absolutePath, options), { priority: priority === 'interactive' });
  }

  /** A story print of the book, for a guide being placed on it while somebody waits. */
  readPrint(absolutePath: string, request: StoryPrintRequest): Promise<StoryPrintAnswer> {
    return this.gate.run(() => readStoryPrint(absolutePath, request), { priority: true });
  }
}
