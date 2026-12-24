import { finished, pipeline, Transform, type Readable } from 'stream';

export interface EpubRangeOutcome {
  /** When the first byte left the archive, or null when none did. */
  firstByteAt: number | null;
  sent: number;
  /** The reader went away before the end, which is how a player stops a range it no longer needs. */
  aborted: boolean;
  error: Error | null;
}

/**
 * The body handed to the reply: `source` through a pass-through that notes when its first byte left
 * and how much was sent. It buffers rather than reads ahead of the reply, so a reply that attaches
 * late still gets every byte. `done` runs once, when the body has ended, failed or been dropped.
 */
export function watchEpubRange(source: Readable, done: (outcome: EpubRangeOutcome) => void): Readable {
  let firstByteAt: number | null = null;
  let sent = 0;
  const watched = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      firstByteAt ??= Date.now();
      sent += chunk.length;
      callback(null, chunk);
    },
  });
  pipeline(source, watched, () => {});
  finished(watched, (error) => {
    const aborted = (error as NodeJS.ErrnoException | undefined)?.code === 'ERR_STREAM_PREMATURE_CLOSE';
    done({ firstByteAt, sent, aborted, error: error && !aborted ? error : null });
  });
  return watched;
}
