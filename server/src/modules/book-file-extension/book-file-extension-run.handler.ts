import { Injectable, type OnModuleInit } from '@nestjs/common';

import type { RequestUser } from '../../common/types/request-user';
import type { BulkRunRow } from '../../db/schema';
import type { BulkItemOutcome, BulkRunEnd, BulkRunHandler, BulkRunItemContext } from '../bulk-runs/bulk-run-handler';
import { BulkRunHandlerRegistry } from '../bulk-runs/bulk-run-handler.registry';
import { BookFileExtensionService, bookFileExtensionDoneEvent, type BookFileExtensionRunState } from './book-file-extension.service';

/** Renames confirmed files to their real extension, or back, as a bulk run that shows in Jobs and can be cancelled there. */
@Injectable()
export class BookFileExtensionRunHandler implements BulkRunHandler<BookFileExtensionRunState>, OnModuleInit {
  readonly kind = 'book-file-extension' as const;

  constructor(
    private readonly registry: BulkRunHandlerRegistry,
    private readonly service: BookFileExtensionService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  prepare(run: BulkRunRow, actor: RequestUser): Promise<{ state: BookFileExtensionRunState } | 'busy'> {
    return this.service.prepareRun(run, actor);
  }

  processItem(id: number, context: BulkRunItemContext<BookFileExtensionRunState>): Promise<BulkItemOutcome> {
    return this.service.processItem(id, context.state);
  }

  finish(run: BulkRunRow, state: BookFileExtensionRunState | null, end: BulkRunEnd): Promise<void> {
    return this.service.finishRun(run, state, end);
  }

  doneEvent(run: BulkRunRow): object {
    return bookFileExtensionDoneEvent(run);
  }

  continuable(): boolean {
    return this.service.isContinuable();
  }
}
