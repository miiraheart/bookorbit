import { Injectable, Logger } from '@nestjs/common';
import type { WordConjugation, WordDirection, WordProviderStatus } from '@bookorbit/types';

import { readBoundedText } from '../../../common/utils/bounded-response';
import { sanitizeLogValue } from '../../../common/utils/log-sanitize.utils';
import { parseConjugation, parseTranslation, ReversoReplyError, type ParsedTranslation } from './reverso.parse';
import { ReversoPacer, ReversoUnavailableError } from './reverso.pacer';

export const REVERSO_TRANSLATE_WORD_URL = 'https://cps.reverso.net/api2/TranslateWord';
export const REVERSO_TRANSLATE_SEGMENT_URL = 'https://cps-api.reverso.net/Api/TranslateSegment';
export const REVERSO_CONJUGATOR_URL = 'https://conjugator.reverso.net/conjugation-french-verb-';
const USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const TIMEOUT_MS = 15_000;
const MAX_BYTES = 2 * 1024 * 1024;

export type ReversoFetch = (input: string, init?: RequestInit) => Promise<Response>;

/** Reverso said to slow down (HTTP 429), and for how long when it said so. */
export class ReversoRateLimitedError extends Error {
  constructor(readonly retryAfterMs: number | undefined) {
    super('Reverso asked to slow down');
    this.name = 'ReversoRateLimitedError';
  }
}

/** `Retry-After` in seconds or as an HTTP date. */
export function retryAfterMs(header: string | null, now = Date.now()): number | undefined {
  if (!header?.trim()) return undefined;
  const seconds = Number(header.trim());
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const at = Date.parse(header);
  return Number.isNaN(at) ? undefined : Math.max(0, at - now);
}

/** The page was not what Reverso normally answers: a block page, a challenge or an error. */
export class ReversoBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReversoBlockedError';
  }
}

/**
 * Reverso's extension backend. It receives the word and its one sentence, nothing else: no book
 * title, no user, no token. Every request goes through the pacer.
 */
@Injectable()
export class ReversoClient {
  private readonly logger = new Logger(ReversoClient.name);
  readonly pacer: ReversoPacer;
  private readonly fetchImpl: ReversoFetch;

  constructor(pacer?: ReversoPacer, fetchImpl?: ReversoFetch) {
    this.pacer = pacer ?? new ReversoPacer();
    this.fetchImpl = fetchImpl ?? ((input, init) => fetch(input, init));
  }

  status(): WordProviderStatus {
    return this.pacer.status();
  }

  /** The reader pressed "Try again now". */
  skipRest(): void {
    this.pacer.skipRest();
  }

  translateWord(word: string, sentence: string, wordPos: number, direction: WordDirection): Promise<ParsedTranslation> {
    const body = {
      Source: sentence,
      Word: word,
      Direction: direction,
      WordPos: String(wordPos),
      PageUrl: '0',
      PageTitle: '0',
      ReversoPage: 'null',
      DeviceId: '0',
      UiLang: 'en',
      Origin: 'chromeextension',
      AccessToken: '',
      AppId: '0',
    };
    return this.call('translate_word', async () => {
      const res = await this.fetchImpl(REVERSO_TRANSLATE_WORD_URL, {
        method: 'POST',
        headers: { 'User-Agent': USER_AGENT, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      return parseTranslation(await readJson(res));
    });
  }

  translateSegment(segment: string, sentence: string, wordPos: number, direction: WordDirection): Promise<ParsedTranslation> {
    const params = new URLSearchParams({ direction, source: sentence, word: segment, wordPos: String(wordPos) });
    return this.call('translate_segment', async () => {
      const res = await this.fetchImpl(`${REVERSO_TRANSLATE_SEGMENT_URL}?${params.toString()}`, {
        headers: { 'User-Agent': USER_AGENT, 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      return parseTranslation(await readJson(res), { emptyIsAnswer: true });
    });
  }

  /**
   * The conjugator resolves an inflected form to its verb (`rendit` gives `rendre`). A word it does
   * not know is a 404: an answer, not a failure, so null.
   */
  conjugation(word: string): Promise<WordConjugation | null> {
    return this.call('conjugation', async () => {
      const res = await this.fetchImpl(`${REVERSO_CONJUGATOR_URL}${encodeURIComponent(word)}.html`, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.status === 404) return null;
      throwIfRateLimited(res);
      if (!res.ok) throw new ReversoBlockedError(`HTTP ${res.status}`);
      return parseConjugation(await readBoundedText(res, MAX_BYTES));
    });
  }

  private async call<T>(what: string, request: () => Promise<T>): Promise<T> {
    const startedAt = Date.now();
    try {
      const result = await this.pacer.run(request);
      this.pacer.markSuccess();
      return result;
    } catch (error) {
      if (error instanceof ReversoUnavailableError) throw error;
      const retryAt = this.pacer.markFailure(error instanceof ReversoRateLimitedError ? error.retryAfterMs : undefined);
      const err = error instanceof Error ? error : new Error(String(error));
      this.logger.warn(
        `[words.reverso] [fail] call=${what} durationMs=${Date.now() - startedAt} errorClass=${err.name} retryAt=${retryAt.toISOString()} error="${sanitizeLogValue(err.message)}" - Reverso unavailable, backing off`,
      );
      throw new ReversoUnavailableError(this.pacer.status());
    }
  }
}

/** A 403, an HTML page or an unreadable body all mean Reverso did not answer as its extension expects. */
async function readJson(res: Response): Promise<unknown> {
  throwIfRateLimited(res);
  if (!res.ok) throw new ReversoBlockedError(`HTTP ${res.status}`);
  const type = res.headers.get('content-type') ?? '';
  const text = await readBoundedText(res, MAX_BYTES);
  if (!type.includes('json') || text.trimStart().startsWith('<')) throw new ReversoBlockedError('Reverso answered with a page, not JSON');
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ReversoReplyError('Reverso sent unreadable JSON');
  }
}

function throwIfRateLimited(res: Response): void {
  if (res.status === 429) throw new ReversoRateLimitedError(retryAfterMs(res.headers.get('retry-after')));
}
