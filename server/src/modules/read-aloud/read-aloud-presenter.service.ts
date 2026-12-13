import { Injectable, Optional } from '@nestjs/common';
import type { ReadAloudErrorCode, ReadAloudJob, ReadAloudStageUnit } from '@bookorbit/types';
import { isReadAloudErrorCode, Permission, READ_ALOUD_ACTIVE_JOB_STATUSES } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import type { ReadAloudJobRow } from '../../db/schema';
import { ReadAloudJobRepository, type ReadAloudJobPayload } from './read-aloud-job.repository';
import { ReadAloudPairedEpub } from './read-aloud-paired-epub';

export type ReadAloudViewer = { id: number; isSuperuser: boolean };

const ACTIVE_STATUSES = new Set<string>(READ_ALOUD_ACTIVE_JOB_STATUSES);

export function canManageReadAloudJob(row: Pick<ReadAloudJobRow, 'requestedByUserId'>, viewer: ReadAloudViewer): boolean {
  return viewer.isSuperuser || (row.requestedByUserId != null && row.requestedByUserId === viewer.id);
}

/** Replacing overwrites a file's content for good, which `DELETE /books/files/:fileId` gates the same way. */
export function canReplaceReadAlong(user: { isSuperuser: boolean; permissions: readonly string[] }): boolean {
  return user.isSuperuser || user.permissions.includes(Permission.LibraryDeleteBooks);
}

/**
 * What the read-along routes require: the permission to generate, and no demo restriction (which
 * binds superusers too). For pairing and building done on a person's behalf outside a request.
 */
export function canGenerateReadAlong(user: { isSuperuser: boolean; permissions?: readonly string[] | null }): boolean {
  const permissions = user.permissions ?? [];
  if (permissions.includes(Permission.DemoRestricted)) return false;
  return user.isSuperuser || permissions.includes(Permission.LibraryGenerateReadAloud);
}

@Injectable()
export class ReadAloudPresenter {
  constructor(
    private readonly jobs: ReadAloudJobRepository,
    @Optional() private readonly pairedEpub?: ReadAloudPairedEpub,
  ) {}

  async present(row: ReadAloudJobRow, viewer: ReadAloudViewer): Promise<ReadAloudJob> {
    const input = row.input as ReadAloudJobPayload;
    const inLine = row.status === 'queued' && !row.cancelRequested && row.pausedAt == null;
    const paired = input.epubBookId != null;
    const [positions, requesterName, epubBookTitle] = await Promise.all([
      inLine ? this.jobs.queuePositions([row.id]) : Promise.resolve(null),
      this.jobs.findRequesterName(row.requestedByUserId),
      paired ? this.pairedEbookTitle(row, input.epubBookId!, viewer) : Promise.resolve(null),
    ]);
    const queuePosition = positions?.get(row.id) ?? null;
    const stageDetail =
      row.stageCurrent != null && row.stageTotal != null && row.stageUnit != null
        ? { current: row.stageCurrent, total: row.stageTotal, unit: row.stageUnit as ReadAloudStageUnit }
        : null;
    return {
      id: row.id,
      bookId: row.bookId,
      status: row.status as ReadAloudJob['status'],
      stage: row.stage as ReadAloudJob['stage'],
      progress: row.progress,
      stageDetail,
      queuePosition,
      pausedAt: row.status === 'queued' ? (row.pausedAt?.toISOString() ?? null) : null,
      input: {
        epubFileId: input.epubFileId,
        ...(paired ? { epubBookId: input.epubBookId } : {}),
        audioFileIds: input.audioFileIds,
        language: input.language,
        granularity: input.granularity,
        sourceBytes: input.sourceBytes,
        replaceFileId: row.replaceFileId,
      },
      ...(paired ? { epubBookTitle } : {}),
      decisions: row.decisions,
      outputFileId: row.outputFileId,
      report: row.report,
      warnings: row.warnings,
      coverage: row.coverage ?? null,
      errorCode: this.errorCode(row.errorCode),
      cancelRequested: row.cancelRequested && row.status === 'processing',
      cancellable: ACTIVE_STATUSES.has(row.status) && !row.cancelRequested && row.stage !== 'publishing' && !row.publishApproved,
      device: row.device,
      canManage: canManageReadAloudJob(row, viewer),
      requestedBy: { id: row.requestedByUserId, name: requesterName },
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      startedAt: row.status === 'processing' ? (row.startedAt?.toISOString() ?? null) : null,
      completedAt: row.completedAt?.toISOString() ?? null,
      dismissedAt: row.dismissedAt?.toISOString() ?? null,
      expiresAt: row.status === 'awaiting_review' ? (row.expiresAt?.toISOString() ?? null) : null,
      retryableUntil: row.status === 'failed' ? (row.workExpiresAt?.toISOString() ?? null) : null,
    };
  }

  /**
   * The requester chose that ebook and a job only runs while they can reach it; anyone else sees the
   * title only when they may open the ebook themselves.
   */
  private async pairedEbookTitle(row: ReadAloudJobRow, ebookBookId: number, viewer: ReadAloudViewer): Promise<string | null> {
    const requester = row.requestedByUserId != null && row.requestedByUserId === viewer.id;
    const user = 'permissions' in viewer ? (viewer as RequestUser) : null;
    const canOpen = requester || (user !== null && this.pairedEpub ? await this.pairedEpub.canOpen(ebookBookId, user).catch(() => false) : false);
    return canOpen ? this.jobs.findBookTitle(ebookBookId) : null;
  }

  private errorCode(value: string | null): ReadAloudErrorCode | null {
    if (value == null) return null;
    return isReadAloudErrorCode(value) ? value : 'unknown';
  }
}
