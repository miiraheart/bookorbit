import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { Word, WordExportScope } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { WordsService } from './words.service';

const PAGE = 200;

export interface ExportScope {
  scope: WordExportScope;
  id?: number;
}

/** Every cell quoted; a cell that a spreadsheet would run as a formula is kept as text. */
export function csvCell(value: string | null | undefined): string {
  const text = (value ?? '').replace(/[\r\n]+/g, ' ').trimStart();
  const safe = /^[=+\-@\t]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

const CSV_HEADER = ['lemma', 'word', 'translations', 'status', 'pos', 'sentence', 'book', 'chapter', 'notes', 'definition', 'saved'];

function csvRow(word: Word): string {
  const first = word.occurrences[0];
  return [
    word.lemma,
    first?.surface ?? '',
    word.translations.join(', '),
    word.status,
    word.pos ?? '',
    first?.sentence ?? '',
    first?.bookTitle ?? '',
    first?.chapterTitle ?? '',
    word.notes ?? '',
    word.definition ?? '',
    word.createdAt.slice(0, 10),
  ]
    .map(csvCell)
    .join(',');
}

/** A reader's words as a file, read a page at a time from her own list. */
@Injectable()
export class WordsExportService {
  private readonly logger = new Logger(WordsExportService.name);

  constructor(private readonly words: WordsService) {}

  /** One row per word with the first place it was met, readable by Excel (BOM, CRLF). */
  async csv(user: RequestUser, scope: ExportScope): Promise<string> {
    const startedAt = Date.now();
    this.logger.log(`[words.export] [start] userId=${user.id} scope=${scope.scope} id=${scope.id ?? 'none'} format=csv - export started`);
    const lines = [CSV_HEADER.join(',')];
    try {
      for await (const page of this.pages(user, scope)) for (const word of page) lines.push(csvRow(word));
    } catch (error) {
      this.logger.warn(
        `[words.export] [fail] userId=${user.id} scope=${scope.scope} format=csv durationMs=${Date.now() - startedAt} errorClass=${error instanceof Error ? error.name : 'Error'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - export failed`,
      );
      throw error;
    }
    this.logger.log(
      `[words.export] [end] userId=${user.id} scope=${scope.scope} format=csv words=${lines.length - 1} durationMs=${Date.now() - startedAt} - words exported`,
    );
    return `\ufeff${lines.join('\r\n')}\r\n`;
  }

  private async *pages(user: RequestUser, scope: ExportScope): AsyncGenerator<Word[]> {
    if (scope.scope !== 'all' && !scope.id) throw new NotFoundException('Choose a book or a lesson to export');
    const filter = scope.scope === 'book' ? { bookId: scope.id } : scope.scope === 'session' ? { sessionId: scope.id } : {};
    for (let page = 1; ; page++) {
      const { items, total } = await this.words.list(user, { ...filter, page, pageSize: PAGE });
      yield items;
      if (items.length < PAGE || page * PAGE >= total) return;
    }
  }
}
