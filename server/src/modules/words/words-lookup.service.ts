import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { CronExpression } from '@nestjs/schedule';
import { createHash } from 'node:crypto';
import {
  WORD_MAX_LENGTH,
  WORD_SENTENCE_MAX_LENGTH,
  type WordConjugation,
  type WordDirection,
  type WordLookupRequest,
  type WordLookupResult,
  type WordProviderStatus,
} from '@bookorbit/types';

import { SystemCron } from '../../common/decorators/system-cron.decorator';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { Lemmatizer, normalizeForm } from './lexique/lemmatizer';
import { ReversoClient } from './reverso/reverso.client';
import { ReversoUnavailableError } from './reverso/reverso.pacer';
import type { ParsedTranslation } from './reverso/reverso.parse';
import { WordsCacheRepository } from './words-cache.repository';

const DIRECTION: WordDirection = 'fr-en';
/** Lookups no saved word relies on are forgotten after this long without use. */
export const LOOKUP_CACHE_DAYS = 90;
const INFINITIVE = /^[\p{L}][\p{L}' -]{0,59}$/u;

export function sentenceHash(sentence: string): string {
  return createHash('sha256').update(sentence.replace(/\s+/g, ' ').trim()).digest('hex');
}

/** What a lookup is cached under: the word, its sentence and the direction, never who asked. */
export function lookupKey(word: string, sentence: string, direction: WordDirection = DIRECTION): string {
  return createHash('sha256')
    .update(JSON.stringify({ word: normalizeForm(word), sentence: sentenceHash(sentence), direction }))
    .digest('hex');
}

export function isPhrase(word: string): boolean {
  return /\s/.test(word.trim());
}

@Injectable()
export class WordsLookupService {
  private readonly logger = new Logger(WordsLookupService.name);

  constructor(
    private readonly reverso: ReversoClient,
    private readonly cache: WordsCacheRepository,
    private readonly lemmatizer: Lemmatizer,
  ) {}

  providerStatus(): WordProviderStatus {
    return this.reverso.status();
  }

  async lookup(request: WordLookupRequest): Promise<WordLookupResult> {
    const word = request.word.replace(/\s+/g, ' ').trim();
    const sentence = request.sentence.replace(/\s+/g, ' ').trim();
    if (!word || word.length > WORD_MAX_LENGTH) throw new BadRequestException('A word of 1 to 120 characters is needed');
    if (sentence.length > WORD_SENTENCE_MAX_LENGTH) throw new BadRequestException('The sentence is too long');
    const phrase = isPhrase(word);
    const lemmas = phrase ? [] : this.lemmatizer.lemmas(word);
    const infinitive = phrase ? null : this.lemmatizer.infinitive(lemmas);
    const base = { word, lemmas, phrase, infinitive };
    const key = lookupKey(word, sentence || word);
    const kind = phrase ? 'segment' : 'translate';

    const cached = await this.cache.take<ParsedTranslation>(kind, key);
    if (cached) return { ...base, ...cached, provider: this.reverso.status(), cached: true };

    const wordPos = Math.max(0, Math.min(sentence.length, request.wordPos));
    try {
      const parsed = phrase
        ? await this.reverso.translateSegment(word, sentence || word, wordPos, DIRECTION)
        : await this.reverso.translateWord(word, sentence || word, wordPos, DIRECTION);
      await this.cache.put(kind, key, parsed);
      return { ...base, ...parsed, provider: this.reverso.status(), cached: false };
    } catch (error) {
      if (!(error instanceof ReversoUnavailableError)) throw error;
      return { ...base, translations: [], examples: [], provider: error.status, cached: false };
    }
  }

  /** Conjugation is the same for everyone and never changes, so it is kept for good. */
  async conjugation(infinitive: string): Promise<WordConjugation | null> {
    const verb = normalizeForm(infinitive);
    if (!INFINITIVE.test(verb)) throw new BadRequestException('Not an infinitive');
    const key = createHash('sha256').update(verb).digest('hex');
    const cached = await this.cache.take<WordConjugation>('conjugation', key);
    if (cached) return cached;
    try {
      const conjugation = await this.reverso.conjugation(verb);
      await this.cache.put('conjugation', key, conjugation, true);
      return conjugation;
    } catch (error) {
      if (error instanceof ReversoUnavailableError) return null;
      throw error;
    }
  }

  /** A saved word keeps its lookup for good. */
  async keepLookup(word: string, sentence: string): Promise<void> {
    await this.cache.keep(isPhrase(word) ? 'segment' : 'translate', lookupKey(word, sentence || word));
  }

  @SystemCron(CronExpression.EVERY_DAY_AT_4AM)
  async sweepCache(): Promise<void> {
    try {
      const removed = await this.cache.sweep(new Date(Date.now() - LOOKUP_CACHE_DAYS * 24 * 60 * 60 * 1000));
      if (removed > 0) this.logger.log(`[words.cache] [end] removed=${removed} - swept old lookups`);
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error));
      this.logger.warn(`[words.cache] [fail] errorClass=${err.name} error="${sanitizeLogValue(err.message)}" - could not sweep lookups`);
    }
  }
}
