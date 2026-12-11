import { Module } from '@nestjs/common';

import { BookCoverStoreModule } from '../book-cover-store/book-cover-store.module';
import { BookModule } from '../book/book.module';
import { CollectionModule } from '../collection/collection.module';
import { LibraryModule } from '../library/library.module';
import { PlaylistCoverService } from './playlist-cover.service';
import { PlaylistMatchRepository } from './playlist-match.repository';
import { PlaylistTransferService } from './playlist-transfer.service';
import { PlaylistViewService } from './playlist-view.service';
import { PlaylistsController } from './playlists.controller';
import { PlaylistsRepository } from './playlists.repository';
import { PlaylistsService } from './playlists.service';
import { UpNextService } from './up-next.service';

@Module({
  imports: [BookModule, BookCoverStoreModule, LibraryModule, CollectionModule],
  controllers: [PlaylistsController],
  providers: [
    PlaylistsService,
    PlaylistsRepository,
    PlaylistViewService,
    PlaylistTransferService,
    PlaylistMatchRepository,
    PlaylistCoverService,
    UpNextService,
  ],
  exports: [PlaylistsService, PlaylistViewService],
})
export class PlaylistsModule {}
