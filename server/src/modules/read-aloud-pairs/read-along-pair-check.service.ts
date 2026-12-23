import { Injectable, Logger } from '@nestjs/common';

import type { ReadAlongPairEntry } from './read-aloud-pairs-store';
import { ReadAloudPairsRepository, type ReadAlongPairInspection } from './read-aloud-pairs.repository';
import { ReadAlongRelinkProposalsRepository } from './read-along-relink-proposals.repository';

export const READ_ALONG_PAIR_CHECK_BATCH = 500;

export type ReadAlongPairCheckCounts = {
  checked: number;
  refreshed: number;
  proposed: number;
  proposalsKept: number;
  proposalsCleared: number;
  lost: number;
  changedMeanwhile: number;
};

function emptyCounts(): ReadAlongPairCheckCounts {
  return { checked: 0, refreshed: 0, proposed: 0, proposalsKept: 0, proposalsCleared: 0, lost: 0, changedMeanwhile: 0 };
}

function sameEntry(a: ReadAlongPairEntry | undefined, b: ReadAlongPairEntry): boolean {
  return a !== undefined && a.ebookBookId === b.ebookBookId && a.ebookFileId === b.ebookFileId;
}

/**
 * The index job's pair check. A pair whose file is in the same ebook record under a new id gets
 * that id. A pair whose file is now only in another record is not moved: a proposal is stored for
 * a person to accept or dismiss on the read-along page. Each batch is written under the pair lock
 * and skips a pair that changed since it was read.
 */
@Injectable()
export class ReadAlongPairCheckService {
  private readonly logger = new Logger(ReadAlongPairCheckService.name);

  constructor(
    private readonly pairs: ReadAloudPairsRepository,
    private readonly proposals: ReadAlongRelinkProposalsRepository,
  ) {}

  async run(runId: number, progress: (counts: ReadAlongPairCheckCounts) => Promise<void>): Promise<ReadAlongPairCheckCounts> {
    const counts = emptyCounts();
    const store = await this.pairs.read();
    const entries = Object.entries(store.pairs)
      .map(([id, entry]) => [Number(id), entry] as const)
      .sort(([a], [b]) => a - b);
    for (let start = 0; start < entries.length; start += READ_ALONG_PAIR_CHECK_BATCH) {
      const batch = entries.slice(start, start + READ_ALONG_PAIR_CHECK_BATCH);
      const inspections = await this.pairs.inspectPairs(batch);
      const held = await this.proposals.findFor(batch.map(([id]) => id));
      // A batch of sound pairs with no proposal writes nothing, so it does not take the pair lock.
      if (held.length === 0 && [...inspections.values()].every((inspection) => inspection.kind === 'ok' || inspection.kind === 'lost')) {
        counts.checked += batch.length;
        counts.lost += [...inspections.values()].filter((inspection) => inspection.kind === 'lost').length;
      } else await this.checkBatch(runId, batch, inspections, counts);
      await progress(counts);
    }
    counts.proposalsCleared += await this.pairs.update((_store, tx) => this.proposals.deleteOrphans(tx));
    return counts;
  }

  private checkBatch(
    runId: number,
    batch: ReadonlyArray<readonly [number, ReadAlongPairEntry]>,
    inspections: ReadonlyMap<number, ReadAlongPairInspection>,
    counts: ReadAlongPairCheckCounts,
  ): Promise<void> {
    return this.pairs.update(async (current, tx) => {
      const held = new Map(
        (
          await this.proposals.findFor(
            batch.map(([id]) => id),
            tx,
          )
        ).map((row) => [row.audiobookBookId, row.status]),
      );
      const clear: number[] = [];
      for (const [id, seen] of batch) {
        const inspection = inspections.get(id);
        const now = current.pairs[String(id)];
        if (!inspection || !sameEntry(now, seen)) {
          counts.changedMeanwhile += 1;
          continue;
        }
        counts.checked += 1;
        if (inspection.kind === 'relink') {
          const outcome = await this.proposals.put(
            {
              audiobookBookId: id,
              fromEbookBookId: seen.ebookBookId,
              fromEbookFileId: seen.ebookFileId,
              ebookFileHash: seen.fileHash!,
              toEbookBookId: inspection.file.bookId,
              toEbookFileId: inspection.file.id,
              reason: inspection.reason,
              runId,
            },
            tx,
          );
          if (outcome === 'created') {
            counts.proposed += 1;
            this.logger.log(
              `[read_along.relink_propose] [end] runId=${runId} audiobookBookId=${id} fromEbookBookId=${seen.ebookBookId} fromEbookFileId=${seen.ebookFileId} toEbookBookId=${inspection.file.bookId} toEbookFileId=${inspection.file.id} reason=${inspection.reason} - pair file found in another ebook record, move proposed`,
            );
          } else counts.proposalsKept += 1;
          continue;
        }
        // A lost file may come back in the same record, so a dismissal outlives it; a sound pair needs no proposal at all.
        if (held.has(id) && (inspection.kind !== 'lost' || held.get(id) === 'pending')) clear.push(id);
        if (inspection.kind === 'lost') counts.lost += 1;
        if (inspection.kind === 'refresh') {
          current.pairs[String(id)] = { ...now!, ebookFileId: inspection.file.id };
          counts.refreshed += 1;
          this.logger.log(
            `[read_along.pair_file_refresh] [end] runId=${runId} audiobookBookId=${id} ebookBookId=${seen.ebookBookId} fromEbookFileId=${seen.ebookFileId} toEbookFileId=${inspection.file.id} - pair follows its file to a new id in the same ebook record`,
          );
        }
      }
      counts.proposalsCleared += await this.proposals.deleteFor(clear, tx);
    });
  }
}
