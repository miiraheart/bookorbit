import { Module } from '@nestjs/common';

import { CommonModule } from '../../common/common.module';
import { SelfWriteRegistryModule } from '../../common/self-write-registry.module';
import { BulkRunsModule } from '../bulk-runs/bulk-runs.module';
import { MetadataModule } from '../metadata/metadata.module';
import { PathModule } from '../path/path.module';
import { BookFileExtensionController } from './book-file-extension.controller';
import { BookFileExtensionExecutorService } from './book-file-extension-executor.service';
import { BookFileExtensionRunHandler } from './book-file-extension-run.handler';
import { BookFileExtensionRepository } from './book-file-extension.repository';
import { BookFileExtensionService } from './book-file-extension.service';

@Module({
  imports: [CommonModule, PathModule, BulkRunsModule, MetadataModule, SelfWriteRegistryModule],
  controllers: [BookFileExtensionController],
  providers: [BookFileExtensionRepository, BookFileExtensionExecutorService, BookFileExtensionService, BookFileExtensionRunHandler],
})
export class BookFileExtensionModule {}
