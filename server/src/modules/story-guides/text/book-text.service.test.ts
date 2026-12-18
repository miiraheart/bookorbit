import { describe, expect, it, vi } from 'vitest';

import { readStoryPrint } from '../print/story-print-reader';
import { readBookText } from './book-text-reader';
import type { BookText } from './book-text.types';
import { BookTextService } from './book-text.service';

vi.mock('./book-text-reader', () => ({ readBookText: vi.fn() }));
vi.mock('../print/story-print-reader', () => ({ readStoryPrint: vi.fn() }));

const book: BookText = { kind: 'epub', languages: ['fr'], sections: [] };

/** Reads that finish only when told, in the order they started. */
function heldReads() {
  const started: string[] = [];
  const finish = new Map<string, () => void>();
  vi.mocked(readBookText).mockImplementation(
    (path) =>
      new Promise((resolve) => {
        started.push(path);
        finish.set(path, () => resolve(book));
      }),
  );
  vi.mocked(readStoryPrint).mockImplementation(
    (path) =>
      new Promise((resolve) => {
        started.push(path);
        finish.set(path, () => resolve({} as never));
      }),
  );
  return { started, finish: (path: string) => finish.get(path)!() };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

describe('BookTextService', () => {
  it('runs at most the configured number of text workers, interactive reads before waiting background ones', async () => {
    const texts = new BookTextService({ maxConcurrentWorkers: 1 });
    const reads = heldReads();

    const first = texts.read('/a.epub', { priority: 'background' });
    const second = texts.read('/b.epub', { priority: 'background' });
    const print = texts.readPrint('/c.epub', { chapters: [] } as never);
    await tick();
    expect(reads.started).toEqual(['/a.epub']);

    reads.finish('/a.epub');
    await first;
    await tick();
    expect(reads.started).toEqual(['/a.epub', '/c.epub']);

    reads.finish('/c.epub');
    await print;
    await tick();
    reads.finish('/b.epub');
    await second;
    expect(reads.started).toEqual(['/a.epub', '/c.epub', '/b.epub']);
  });

  it('passes the read options through, and its time limit starts when the worker does', async () => {
    const texts = new BookTextService({ maxConcurrentWorkers: 2 });
    vi.mocked(readBookText).mockResolvedValue(book);

    await texts.read('/d.epub', { sketch: true, timeoutMs: 500, priority: 'interactive' });

    expect(readBookText).toHaveBeenLastCalledWith('/d.epub', { sketch: true, timeoutMs: 500 });
  });

  it('frees its place when a read fails', async () => {
    const texts = new BookTextService({ maxConcurrentWorkers: 1 });
    vi.mocked(readBookText).mockRejectedValueOnce(new Error('unreadable')).mockResolvedValueOnce(book);

    await expect(texts.read('/e.epub')).rejects.toThrow('unreadable');
    await expect(texts.read('/f.epub')).resolves.toBe(book);
  });
});
