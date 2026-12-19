import 'reflect-metadata';

import { AUDITABLE_KEY, type AuditableOptions } from '../../common/decorators/auditable.decorator';
import { BookRequestBatchController } from './book-complete.controller';

describe('BookRequestBatchController audit record', () => {
  const options = Reflect.getMetadata(AUDITABLE_KEY, BookRequestBatchController.prototype.create) as AuditableOptions;
  const response = { id: 31, action: 'complete', items: [{ key: 'a' }, { key: 'b' }] };
  const req = { body: { action: 'complete', items: [{}, {}] } } as never;

  it('never names a book request by the batch id, and keeps the batch id, action and count in its details', () => {
    expect(options.getResourceId?.(req, response)).toBeUndefined();
    expect(options.getMeta?.(req, response)).toEqual({ batchId: 31, action: 'complete', books: 2 });
  });
});
