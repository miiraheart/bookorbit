import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, notExists, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { readAlongPairs, readAlongRelinkProposals, type NewReadAlongRelinkProposalRow, type ReadAlongRelinkProposalRow } from '../../db/schema';
import type { PairsTx } from './read-along-pairs.storage';

type Db = NodePgDatabase<typeof schema>;
type Runner = Pick<Db, 'select' | 'insert' | 'update' | 'delete' | 'execute'>;

/** What the index job wants for one audiobook's proposal; the row's decision is kept when it names the same move. */
export type RelinkProposalWanted = Omit<NewReadAlongRelinkProposalRow, 'status' | 'createdAt' | 'decidedBy' | 'decidedAt'>;

/** Proposed moves of a read-along pair to another ebook record. Writers pass the pair transaction, so a move and its pair change land together. */
@Injectable()
export class ReadAlongRelinkProposalsRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async findFor(audiobookBookIds: readonly number[], runner: Runner = this.db): Promise<ReadAlongRelinkProposalRow[]> {
    if (audiobookBookIds.length === 0) return [];
    return runner
      .select()
      .from(readAlongRelinkProposals)
      .where(inArray(readAlongRelinkProposals.audiobookBookId, [...new Set(audiobookBookIds)]));
  }

  /**
   * A new pending proposal, or the stored one refreshed in place. A dismissal holds while the
   * proposal names the same file and the same book; a different move starts pending again.
   */
  async put(wanted: RelinkProposalWanted, tx: PairsTx): Promise<'created' | 'kept' | 'refreshed'> {
    const [current] = await this.findFor([wanted.audiobookBookId], tx);
    if (!current) {
      await tx.insert(readAlongRelinkProposals).values(wanted);
      return 'created';
    }
    const sameMove = current.fromEbookFileId === wanted.fromEbookFileId && current.toEbookBookId === wanted.toEbookBookId;
    if (
      sameMove &&
      current.toEbookFileId === wanted.toEbookFileId &&
      current.reason === wanted.reason &&
      current.ebookFileHash === wanted.ebookFileHash
    ) {
      return 'kept';
    }
    await tx
      .update(readAlongRelinkProposals)
      .set(sameMove ? { ...wanted } : { ...wanted, status: 'pending', createdAt: new Date(), decidedBy: null, decidedAt: null })
      .where(eq(readAlongRelinkProposals.audiobookBookId, wanted.audiobookBookId));
    return sameMove ? 'refreshed' : 'created';
  }

  async deleteFor(audiobookBookIds: readonly number[], tx: Runner): Promise<number> {
    if (audiobookBookIds.length === 0) return 0;
    const rows = await tx
      .delete(readAlongRelinkProposals)
      .where(inArray(readAlongRelinkProposals.audiobookBookId, [...new Set(audiobookBookIds)]))
      .returning({ id: readAlongRelinkProposals.audiobookBookId });
    return rows.length;
  }

  /** Proposals left by an audiobook that has no pair any more. */
  async deleteOrphans(tx: PairsTx): Promise<number> {
    const rows = await tx
      .delete(readAlongRelinkProposals)
      .where(
        notExists(
          tx
            .select({ one: sql`1` })
            .from(readAlongPairs)
            .where(eq(readAlongPairs.audiobookBookId, readAlongRelinkProposals.audiobookBookId)),
        ),
      )
      .returning({ id: readAlongRelinkProposals.audiobookBookId });
    return rows.length;
  }

  async dismiss(audiobookBookId: number, userId: number, tx: PairsTx): Promise<boolean> {
    const rows = await tx
      .update(readAlongRelinkProposals)
      .set({ status: 'dismissed', decidedBy: userId, decidedAt: new Date() })
      .where(and(eq(readAlongRelinkProposals.audiobookBookId, audiobookBookId), eq(readAlongRelinkProposals.status, 'pending')))
      .returning({ id: readAlongRelinkProposals.audiobookBookId });
    return rows.length > 0;
  }
}
