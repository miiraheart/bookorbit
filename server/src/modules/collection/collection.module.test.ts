import 'reflect-metadata';

vi.mock('../book/book.module', () => ({ BookModule: class BookModule {} }));
vi.mock('../library/library.module', () => ({ LibraryModule: class LibraryModule {} }));

import { MODULE_METADATA } from '@nestjs/common/constants';

import { CollectionController } from './collection.controller';
import { CollectionModule } from './collection.module';
import { CollectionRepository } from './collection.repository';
import { CollectionService } from './collection.service';
import { NextUpController } from './next-up.controller';
import { NextUpListener } from './next-up.listener';
import { NextUpRepository } from './next-up.repository';
import { NextUpService } from './next-up.service';
import { ReadingAttemptEventsModule } from '../user-book-status/reading-attempt-events.module';

describe('CollectionModule', () => {
  it('registers collection controller and providers', () => {
    const controllers = Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, CollectionModule);
    const providers = Reflect.getMetadata(MODULE_METADATA.PROVIDERS, CollectionModule) as Array<unknown>;

    expect(controllers).toEqual([CollectionController, NextUpController]);
    expect(providers).toEqual(expect.arrayContaining([CollectionService, CollectionRepository, NextUpService, NextUpRepository, NextUpListener]));
    expect(Reflect.getMetadata(MODULE_METADATA.IMPORTS, CollectionModule)).toContain(ReadingAttemptEventsModule);
  });
});
