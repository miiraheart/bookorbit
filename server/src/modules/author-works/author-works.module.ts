import { Module } from '@nestjs/common';

import { HardcoverPaceModule } from '../../common/provider-pace/hardcover-pace.module';
import { AuthorsModule } from '../authors/authors.module';
import { BookRequestModule } from '../book-request/book-request.module';
import { LibraryModule } from '../library/library.module';
import { MetadataPreferencesModule } from '../metadata-preferences/metadata-preferences.module';
import { AuthorWorksController } from './author-works.controller';
import { AuthorWorksRepository } from './author-works.repository';
import { AuthorWorksService } from './author-works.service';
import { HardcoverAuthorClient } from './hardcover-author.client';

@Module({
  imports: [AuthorsModule, BookRequestModule, HardcoverPaceModule, LibraryModule, MetadataPreferencesModule],
  controllers: [AuthorWorksController],
  providers: [AuthorWorksRepository, AuthorWorksService, HardcoverAuthorClient],
})
export class AuthorWorksModule {}
