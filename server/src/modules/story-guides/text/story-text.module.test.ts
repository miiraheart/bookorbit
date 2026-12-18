import { Test } from '@nestjs/testing';
import { describe, expect, it, vi } from 'vitest';

import { StoryTextRepository } from '../story-text.repository';
import { StoryTextService } from '../story-text.service';
import { readBookText } from './book-text-reader';
import { BookTextService } from './book-text.service';
import { StoryTextModule } from './story-text.module';

vi.mock('./book-text-reader', () => ({
  readBookText: vi.fn().mockResolvedValue({ kind: 'epub', languages: ['en'], sections: [], sketch: [] }),
}));

describe('StoryTextModule', () => {
  it('gives the story guides their reader, reading with the sketch as before', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [StoryTextModule],
      providers: [StoryTextService, { provide: StoryTextRepository, useValue: {} }],
    }).compile();
    const file = { id: 1, bookId: 2, absolutePath: '/books/a.epub', sizeBytes: 10, mtime: null, format: 'epub' };

    await moduleRef.get(StoryTextService).read(file);

    expect(readBookText).toHaveBeenCalledWith('/books/a.epub', { sketch: true });
  });

  it('reads a book for another module without the sketch unless asked', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [StoryTextModule] }).compile();

    await moduleRef.get(BookTextService).read('/books/b.epub');

    expect(readBookText).toHaveBeenLastCalledWith('/books/b.epub', {});
  });
});
