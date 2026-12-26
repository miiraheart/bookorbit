import { Injectable, Logger } from '@nestjs/common';

import { sanitizeLogValue } from '../../../common/utils/log-sanitize.utils';
import type { DownloadClientAdapter, DownloadStatus, ResolvedClientConfig } from './download-client-adapter';
import { DownloadClientItemRepository } from './download-client-item.repository';

/** `absent` only when the client was asked: without a record there is no reason to ask it. */
export type DownloadClaim = 'owned' | 'unproven' | 'absent';

type SeenItem = Pick<DownloadStatus, 'clientKey' | 'addedMark'>;

/**
 * Whether a torrent sitting in a client is one BookOrbit put there. Other applications share these
 * clients, so nothing is removed or has its files deleted on the strength of its infohash or its
 * category: only on a record written when this app's own add went through.
 *
 * Usenet clients need none of this. Their jobs carry BookOrbit's marker and the client row's id,
 * and the adapters find no job without them.
 */
@Injectable()
export class DownloadOwnershipService {
  private readonly logger = new Logger(DownloadOwnershipService.name);

  constructor(private readonly items: DownloadClientItemRepository) {}

  /** Of the torrents the client reports, the keys of those that are the copies this app added. */
  async ownedAmong(clientId: number, seen: readonly SeenItem[]): Promise<Set<string>> {
    const records = await this.items.find(
      clientId,
      seen.map((item) => item.clientKey.toLowerCase()),
    );
    const marks = new Map(records.map((record) => [record.clientKey, record.addedMark]));
    return new Set(
      seen.filter((item) => isSameCopy(marks.get(item.clientKey.toLowerCase()), item.addedMark)).map((item) => item.clientKey.toLowerCase()),
    );
  }

  /** What is on record, without asking the client: enough to refuse early, never enough to remove. */
  async hasRecord(clientId: number, clientKey: string): Promise<boolean> {
    return (await this.items.find(clientId, [clientKey.toLowerCase()])).length > 0;
  }

  /** Asks the client which copy it holds now, so a record from before a swap cannot vouch for the new one. */
  async claim(adapter: DownloadClientAdapter, config: ResolvedClientConfig, clientKey: string): Promise<DownloadClaim> {
    const key = clientKey.toLowerCase();
    if (!(await this.hasRecord(config.id, key))) return 'unproven';
    const held = (await adapter.status([key], config)).find((status) => status.clientKey.toLowerCase() === key);
    if (!held) {
      await this.noteMissing(config.id, key);
      return 'absent';
    }
    return (await this.ownedAmong(config.id, [held])).has(key) ? 'owned' : 'unproven';
  }

  /** Best-effort: a record that could not be written leaves the torrent unclaimed, which is the safe side. */
  async recordAdded(adapter: DownloadClientAdapter, config: ResolvedClientConfig, clientKey: string): Promise<void> {
    const key = clientKey.toLowerCase();
    const mark = await adapter
      .status([key], config)
      .then((statuses) => statuses.find((status) => status.clientKey.toLowerCase() === key)?.addedMark ?? null)
      .catch(() => null);
    try {
      await this.items.record(config.id, key, mark);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `[download_client.ownership] [fail] clientId=${config.id} key=${key} errorClass=${error instanceof Error ? error.constructor.name : 'Error'} error="${sanitizeLogValue(message)}" - the torrent was added but not recorded, so it will be left in the client`,
      );
    }
  }

  async noteSeen(clientId: number, seen: SeenItem): Promise<void> {
    if (seen.addedMark) await this.items.fillMark(clientId, seen.clientKey.toLowerCase(), seen.addedMark);
  }

  /**
   * A client that is restarting can miss a torrent it still holds. A marked record survives that,
   * because a later copy carries another mark; without a mark nothing would tell the two apart.
   */
  async noteMissing(clientId: number, clientKey: string): Promise<void> {
    await this.items.forgetUnmarked(clientId, clientKey.toLowerCase());
  }

  async forget(clientId: number, clientKey: string): Promise<void> {
    await this.items.forget(clientId, clientKey.toLowerCase());
  }
}

function isSameCopy(recorded: string | null | undefined, reported: string | undefined): boolean {
  if (recorded === undefined) return false;
  return recorded === null || recorded === reported;
}
