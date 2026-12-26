import { PathMappingService } from './path-mapping.service';
import { BadRequestException, ConflictException, HttpStatus, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { DOWNLOAD_CLIENT_DELIVERY } from '@bookorbit/types';
import type {
  BookRequestDownloadStatus,
  DownloadClientErrorCode,
  DownloadClientReconciliationAttempt,
  DownloadClientReconciliationResult,
} from '@bookorbit/types';

import { BookRequestGateway } from '../book-request.gateway';
import { BookRequestDownloadRepository, type ReconciliationAttemptRow } from '../fulfillment/book-request-download.repository';
import { ownedCategories, type OwnedDownloadClientItem, type ResolvedClientConfig } from './download-client-adapter';
import { DownloadClientConfigService } from './download-client-config.service';
import { DownloadClientRegistry } from './download-client-registry';
import { DownloadOwnershipService } from './download-ownership.service';

const ADOPTABLE_STATES = new Set<OwnedDownloadClientItem['state']>(['queued', 'downloading', 'completed']);

@Injectable()
export class DownloadClientReconciliationService {
  private readonly logger = new Logger(DownloadClientReconciliationService.name);

  constructor(
    private readonly pathMappings: PathMappingService,
    private readonly clients: DownloadClientConfigService,
    private readonly registry: DownloadClientRegistry,
    private readonly downloads: BookRequestDownloadRepository,
    private readonly gateway: BookRequestGateway,
    private readonly ownership: DownloadOwnershipService,
  ) {}

  async reconcile(clientId: number): Promise<DownloadClientReconciliationResult> {
    const config = await this.clients.resolveConfig(clientId);
    const inventory = await this.registry.require(config.adapterType).listOwned(config);
    if (!inventory.supported) {
      return {
        clientId,
        supported: false,
        ownershipMarker: config.category,
        ownershipMarkers: ownedCategories(config),
        truncated: false,
        items: [],
        missingAttempts: [],
      };
    }

    const clientKeys = [...new Set(inventory.items.map((item) => item.clientKey.toLowerCase()))];
    const [tracked, adoptable, active] = await Promise.all([
      this.downloads.findTrackedForClientKeys(clientId, clientKeys),
      this.downloads.findAdoptableForClientKeys(clientKeys),
      inventory.truncated ? Promise.resolve([]) : this.downloads.findActiveForClient(clientId),
    ]);
    const trackedByKey = firstByClientKey(tracked);
    const adoptableByKey = groupByClientKey(adoptable);
    const inventoryKeys = new Set(clientKeys);
    const removable = await this.removableKeys(config, inventory.items);

    return {
      clientId,
      supported: true,
      ownershipMarker: config.category,
      ownershipMarkers: ownedCategories(config),
      truncated: inventory.truncated,
      items: inventory.items.map((item) => ({
        clientKey: item.clientKey.toLowerCase(),
        name: item.name,
        state: item.state,
        progressPercent: item.progressPercent,
        removable: removable.has(item.clientKey.toLowerCase()),
        trackedAttempt: toAttempt(trackedByKey.get(item.clientKey.toLowerCase()) ?? null),
        adoptableAttempts: ADOPTABLE_STATES.has(item.state)
          ? (adoptableByKey.get(item.clientKey.toLowerCase()) ?? []).map((row) => toAttempt(row))
          : [],
      })),
      missingAttempts: active
        .filter((row) => row.download.clientKey !== null && !inventoryKeys.has(row.download.clientKey.toLowerCase()))
        .map((row) => toAttempt(row)),
    };
  }

  async adopt(clientId: number, clientKey: string, downloadId: number): Promise<DownloadClientReconciliationAttempt> {
    const key = normalizeKey(clientKey);
    const config = await this.clients.resolveConfig(clientId);
    const inventory = await this.registry.require(config.adapterType).listOwned(config);
    if (!inventory.supported) throw reconciliationError('DOWNLOAD_CLIENT_RECONCILIATION_UNSUPPORTED', 'This client cannot enumerate owned downloads');

    const item = inventory.items.find((entry) => entry.clientKey.toLowerCase() === key);
    if (!item || !ADOPTABLE_STATES.has(item.state)) {
      throw reconciliationError('DOWNLOAD_CLIENT_RECONCILIATION_NOT_ADOPTABLE', 'That client item is no longer available to adopt');
    }

    const candidates = await this.downloads.findAdoptableForClientKeys([key]);
    const candidate = candidates.find((entry) => entry.download.id === downloadId);
    if (!candidate) {
      throw reconciliationError('DOWNLOAD_CLIENT_RECONCILIATION_NOT_ADOPTABLE', 'That attempt can no longer adopt this client item');
    }

    const status = adoptionStatus(item.state);
    const adopted = await this.downloads.adoptFailedAttempt(downloadId, clientId, key, {
      status,
      progressPercent: item.progressPercent,
      downloadedBytes: item.downloadedBytes,
      totalBytes: item.totalBytes,
      contentPath: item.contentPath,
    });
    if (!adopted) throw new ConflictException('That request changed before the client item could be adopted');

    this.gateway.emitChanged();
    this.logger.log(
      `[download_client.reconcile] [end] clientId=${clientId} downloadId=${downloadId} requestId=${adopted.requestId} key=${key} action=adopt - client item attached to its failed attempt`,
    );
    return toAttempt({ download: adopted, requestTitle: candidate.requestTitle });
  }

  async removeOrphan(clientId: number, clientKey: string, deleteFiles: boolean): Promise<void> {
    const key = normalizeKey(clientKey);
    const config = await this.clients.resolveConfig(clientId);
    const adapter = this.registry.require(config.adapterType);
    const inventory = await adapter.listOwned(config);
    if (!inventory.supported) throw reconciliationError('DOWNLOAD_CLIENT_RECONCILIATION_UNSUPPORTED', 'This client cannot enumerate owned downloads');
    const item = inventory.items.find((entry) => entry.clientKey.toLowerCase() === key);
    if (!item) throw new NotFoundException('That client item no longer exists');

    const tracked = await this.downloads.findTrackedForClientKeys(clientId, [key]);
    if (tracked.length > 0) {
      throw reconciliationError('DOWNLOAD_CLIENT_RECONCILIATION_NOT_ORPHAN', 'That client item is still attached to a download attempt');
    }

    if (!(await this.removableKeys(config, [item])).has(key)) {
      throw reconciliationError(
        'DOWNLOAD_CLIENT_RECONCILIATION_NOT_OWNED',
        'There is no record that BookOrbit added this torrent, so it can only be removed in the download client itself',
      );
    }

    using _paths = await this.pathMappings.beginClientRemoval(adapter, config, key, deleteFiles);
    await adapter.remove(key, config, { deleteFiles });
    await this.ownership.forget(clientId, key);
    this.logger.log(
      `[download_client.reconcile] [end] clientId=${clientId} key=${key} action=remove deleteFiles=${deleteFiles} - orphaned client item removed`,
    );
  }

  /** A category is only a label anybody can apply. A Usenet job is listed by the marker in its own name instead. */
  private async removableKeys(config: ResolvedClientConfig, items: readonly OwnedDownloadClientItem[]): Promise<Set<string>> {
    if (DOWNLOAD_CLIENT_DELIVERY[config.adapterType] !== 'torrent') return new Set(items.map((item) => item.clientKey.toLowerCase()));
    return this.ownership.ownedAmong(config.id, items);
  }
}

function normalizeKey(value: string): string {
  const normalized = value.trim().toLowerCase();
  if (!/^[a-f0-9]{40,64}$/.test(normalized)) throw new BadRequestException('Invalid client key');
  return normalized;
}

function adoptionStatus(state: OwnedDownloadClientItem['state']): Extract<BookRequestDownloadStatus, 'queued' | 'downloading' | 'completed'> {
  if (state === 'queued') return 'queued';
  if (state === 'completed') return 'completed';
  return 'downloading';
}

function firstByClientKey(rows: ReconciliationAttemptRow[]): Map<string, ReconciliationAttemptRow> {
  const result = new Map<string, ReconciliationAttemptRow>();
  for (const row of rows) {
    const key = row.download.clientKey?.toLowerCase();
    if (key && !result.has(key)) result.set(key, row);
  }
  return result;
}

function groupByClientKey(rows: ReconciliationAttemptRow[]): Map<string, ReconciliationAttemptRow[]> {
  const result = new Map<string, ReconciliationAttemptRow[]>();
  for (const row of rows) {
    const key = row.download.clientKey?.toLowerCase();
    if (!key) continue;
    const bucket = result.get(key) ?? [];
    bucket.push(row);
    result.set(key, bucket);
  }
  return result;
}

function toAttempt(row: ReconciliationAttemptRow): DownloadClientReconciliationAttempt;
function toAttempt(row: null): null;
function toAttempt(row: ReconciliationAttemptRow | null): DownloadClientReconciliationAttempt | null;
function toAttempt(row: ReconciliationAttemptRow | null): DownloadClientReconciliationAttempt | null {
  if (!row) return null;
  return {
    downloadId: row.download.id,
    requestId: row.download.requestId,
    requestTitle: row.requestTitle,
    status: row.download.status as BookRequestDownloadStatus,
  };
}

function reconciliationError(errorCode: DownloadClientErrorCode, message: string): BadRequestException {
  return new BadRequestException({ message, errorCode, statusCode: HttpStatus.BAD_REQUEST });
}
