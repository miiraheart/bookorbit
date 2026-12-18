import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { describe, expect, it, vi } from 'vitest';

import { bookTextConfig } from '../../../config/config';
import { STORY_PRINT_READER, type StoryPrintReader } from '../copies/story-guide-copies.service';
import { readStoryPrint } from '../print/story-print-reader';
import { StoryTextRepository } from '../story-text.repository';
import { StoryTextService } from '../story-text.service';
import { readBookText } from './book-text-reader';
import { BookTextService } from './book-text.service';
import { StoryTextModule } from './story-text.module';

vi.mock('../print/story-print-reader', () => ({ readStoryPrint: vi.fn().mockResolvedValue({}) }));
vi.mock('./book-text-reader', () => ({
  readBookText: vi.fn().mockResolvedValue({ kind: 'epub', languages: ['en'], sections: [], sketch: [] }),
}));

const config = () => ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [bookTextConfig] });

describe('StoryTextModule', () => {
  it('gives the story guides their reader, reading with the sketch as before', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [config(), StoryTextModule],
      providers: [StoryTextService, { provide: StoryTextRepository, useValue: {} }],
    }).compile();
    const file = { id: 1, bookId: 2, absolutePath: '/books/a.epub', sizeBytes: 10, mtime: null, format: 'epub' };

    await moduleRef.get(StoryTextService).read(file);

    expect(readBookText).toHaveBeenCalledWith('/books/a.epub', { sketch: true });
  });

  it('reads a book for another module without the sketch unless asked', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [config(), StoryTextModule] }).compile();

    await moduleRef.get(BookTextService).read('/books/b.epub');

    expect(readBookText).toHaveBeenLastCalledWith('/books/b.epub', {});
  });

  it('gives the guide copies and import checks their print reader through the same cap', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [config(), StoryTextModule] }).compile();

    await moduleRef.get<StoryPrintReader>(STORY_PRINT_READER)('/books/c.epub', { chapters: [] } as never);

    expect(readStoryPrint).toHaveBeenCalledWith('/books/c.epub', { chapters: [] });
  });
});
