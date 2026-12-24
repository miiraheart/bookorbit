import { finished, pipeline, Transform, type Readable } from 'stream';

export interface EpubRangeOutcome {
  /** When the first byte left the archive, or null when none did. */
  firstByteAt: number | null;
  /** Bytes read from the archive into the body; on a dropped reply, up to its buffer more than the reader got. */
  read: number;
  /** The reader went away before the end, which is how a player stops a range it no longer needs. */
  aborted: boolean;
  error: Error | null;
}

/**
 * The body handed to the reply: `source` through a pass-through that notes when its first byte left
 * and how much was read into it. It buffers rather than reads ahead of the reply, so a reply that attaches
 * late still gets every byte. `done` runs once, when the body has ended, failed or been dropped.
 */
export function watchEpubRange(source: Readable, done: (outcome: EpubRangeOutcome) => void): Readable {
  let firstByteAt: number | null = null;
  let read = 0;
  const watched = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      firstByteAt ??= Date.now();
      read += chunk.length;
      callback(null, chunk);
    },
  });
  pipeline(source, watched, () => {});
  finished(watched, (error) => {
    const aborted = (error as NodeJS.ErrnoException | undefined)?.code === 'ERR_STREAM_PREMATURE_CLOSE';
    done({ firstByteAt, read, aborted, error: error && !aborted ? error : null });
  });
  return watched;
}
