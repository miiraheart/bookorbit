import { Injectable } from '@nestjs/common';

import { readBookText, type ReadBookTextOptions } from './book-text-reader';
import type { BookText } from './book-text.types';

/** A book's text, read in a worker thread, for every module that needs it. Throws `BookTextError` as `readBookText` does. */
@Injectable()
export class BookTextService {
  read(absolutePath: string, options: Pick<ReadBookTextOptions, 'sketch' | 'timeoutMs'> = {}): Promise<BookText> {
    return readBookText(absolutePath, options);
  }
}
