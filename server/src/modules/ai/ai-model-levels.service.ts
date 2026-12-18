import { Injectable, Logger } from '@nestjs/common';
import { AI_EFFORTS, type AiEffort, type AiModelList } from '@bookorbit/types';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { AI_ADAPTERS } from './adapters';
import { AiConnectionService, type ResolvedAiConnection } from './ai-connection.service';
import { AiHttpService } from './ai-network';
import { aiProviderTarget } from './ai-provider-target';
import { scrubSecrets } from './ai-scrub';

/** A model list read is kept this long. */
export const AI_MODEL_LEVELS_TTL_MS = 6 * 60 * 60_000;
/** A list that could not be read is not asked for again before this. */
export const AI_MODEL_LEVELS_RETRY_MS = 10 * 60_000;
/** A request waits on the read, so the whole list, every page of it, is given up on sooner than a request would be. */
export const AI_MODEL_LEVELS_TIMEOUT_MS = 15_000;

interface Entry {
  until: number;
  read: Promise<Map<string, AiEffort[] | null> | null>;
}

/**
 * The reasoning levels each model of a connection takes, from the provider's own model list, so a
 * feature's level can be fitted to the model even when the slot was saved before the list said so.
 * One read per connection is shared by every request waiting on it.
 */
@Injectable()
export class AiModelLevels {
  private readonly logger = new Logger(AiModelLevels.name);
  private readonly entries = new Map<string, Entry>();
  private readonly lastGood = new Map<string, Map<string, AiEffort[] | null>>();
  /** Overridden in tests. */
  clock: () => number = () => Date.now();

  constructor(private readonly http: AiHttpService) {}

  /** The levels lowest first, `[]` for a model that takes none, null when the provider does not say. */
  async levelsFor(connection: ResolvedAiConnection & { id: number }, model: string): Promise<AiEffort[] | null> {
    const key = `${connection.id}\u0000${connection.baseUrl}`;
    const now = this.clock();
    let entry = this.entries.get(key);
    if (!entry || entry.until <= now) {
      entry = { until: now + AI_MODEL_LEVELS_TTL_MS, read: this.read(key, connection) };
      this.entries.set(key, entry);
    }
    const models = (await entry.read) ?? this.lastGood.get(key) ?? null;
    if (!models) {
      entry.until = Math.min(entry.until, now + AI_MODEL_LEVELS_RETRY_MS);
      return null;
    }
    return models.get(model) ?? null;
  }

  private async read(key: string, connection: ResolvedAiConnection & { id: number }): Promise<Map<string, AiEffort[] | null> | null> {
    const target = aiProviderTarget(connection);
    const deadline = this.clock() + Math.min(connection.timeoutMs, AI_MODEL_LEVELS_TIMEOUT_MS);
    let list: AiModelList;
    try {
      list = await AI_ADAPTERS[connection.apiType].listModels(target, (request) => {
        const left = deadline - this.clock();
        if (left <= 0) return Promise.reject(new Error('The model list took too long'));
        return this.http.send(request, { networkProfile: connection.networkProfile, timeoutMs: left });
      });
    } catch (err) {
      const error = scrubSecrets(err instanceof Error ? err.message : 'unknown', AiConnectionService.secretsOf(target));
      this.logger.warn(
        `[ai.model_levels] [fail] connectionId=${connection.id} errorClass=${err instanceof Error ? err.name : 'unknown'} error="${sanitizeLogValue(error.slice(0, 200))}" - Model levels could not be read`,
      );
      return null;
    }
    if (!list.listed) return null;
    const models = new Map(list.models.map((model) => [model.id, model.efforts ? sortLevels(model.efforts) : null]));
    this.lastGood.set(key, models);
    return models;
  }
}

function sortLevels(levels: readonly AiEffort[]): AiEffort[] {
  return [...levels].sort((a, b) => AI_EFFORTS.indexOf(a) - AI_EFFORTS.indexOf(b));
}
