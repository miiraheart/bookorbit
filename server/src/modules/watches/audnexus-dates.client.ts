import { Injectable, Logger } from '@nestjs/common';

import { fetchWithThrottle } from '../metadata-fetch/fetch-with-throttle';
import { ProviderThrottleError } from '../metadata-fetch/provider-throttle.error';
import { PROVIDER_TIMEOUT_MS } from '../metadata-fetch/providers/provider-constants';
import { buildRequestSignal, sanitizeLogError } from '../metadata-fetch/providers/provider-utils';

const BASE_URL = 'https://api.audnex.us';
const ASIN = /^[A-Z0-9]{10}$/;

export interface AudioEditionFacts {
  releaseDate: string | null;
  narrators: string[];
}

/**
 * Audnexus by ASIN: an audiobook's release date (pre-orders included) and its narrators. It has
 * no series listing, so it only adds detail to volumes Hardcover already found.
 */
@Injectable()
export class AudnexusDatesClient {
  private readonly logger = new Logger(AudnexusDatesClient.name);

  async lookup(asin: string): Promise<AudioEditionFacts | null> {
    const id = asin.trim().toUpperCase();
    if (!ASIN.test(id)) return null;
    const startedAt = Date.now();
    try {
      const res = await fetchWithThrottle(
        `${BASE_URL}/books/${id}`,
        { signal: buildRequestSignal(PROVIDER_TIMEOUT_MS.DEFAULT) },
        { acceptedStatuses: [404] },
      );
      if (!res.ok) {
        this.logger.log(`[audnexus_dates] [end] asin=${id} status=${res.status} durationMs=${Date.now() - startedAt} - no audiobook record`);
        return null;
      }
      const body = (await res.json()) as { releaseDate?: string; narrators?: { name?: string }[] };
      const releaseDate = typeof body.releaseDate === 'string' && /^\d{4}-\d{2}-\d{2}/.test(body.releaseDate) ? body.releaseDate.slice(0, 10) : null;
      const narrators = (body.narrators ?? []).map((narrator) => narrator.name?.trim()).filter((name): name is string => !!name);
      return { releaseDate, narrators };
    } catch (error) {
      if (error instanceof ProviderThrottleError) throw error;
      this.logger.warn(`[audnexus_dates] [fail] asin=${id} durationMs=${Date.now() - startedAt} message="${sanitizeLogError(error)}"`);
      return null;
    }
  }
}
