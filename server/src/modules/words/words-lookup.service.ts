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
import { ReversoClient } from './reverso/reverso.client';
import { ReversoUnavailableError } from './reverso/reverso.pacer';
import { normalizeWord, verbFormsOf, type ParsedTranslation } from './reverso/reverso.parse';
import { needsSentence, readWord, sentenceReadsAsOther, type VerbMatch } from './reverso/word-reading';
import { WordsCacheRepository } from './words-cache.repository';

const DIRECTION: WordDirection = 'fr-en';
/** Lookups no saved word relies on are forgotten after this long without use. */
export const LOOKUP_CACHE_DAYS = 90;

export function sentenceHash(sentence: string): string {
  return createHash('sha256').update(sentence.replace(/\s+/g, ' ').trim()).digest('hex');
}

/** What a lookup is cached under: the word, its sentence and the direction, never who asked. */
export function lookupKey(word: string, sentence: string, direction: WordDirection = DIRECTION): string {
  return createHash('sha256')
    .update(JSON.stringify({ word: normalizeWord(word), sentence: sentenceHash(sentence), direction }))
    .digest('hex');
}

export function isPhrase(word: string): boolean {
  return /\s/.test(word.trim());
}

/** A verb's table is cached under its infinitive. */
export function conjugationKey(infinitive: string): string {
  return createHash('sha256').update(normalizeWord(infinitive)).digest('hex');
}

function verbKey(word: string): string {
  return createHash('sha256').update(normalizeWord(word)).digest('hex');
}

/** What the conjugator said about one written word: the table it belongs to, if any. */
interface VerbAnswer {
  table: WordConjugation | null;
}

@Injectable()
export class WordsLookupService {
  private readonly logger = new Logger(WordsLookupService.name);

  constructor(
    private readonly reverso: ReversoClient,
    private readonly cache: WordsCacheRepository,
  ) {}

  providerStatus(): WordProviderStatus {
    return this.reverso.status();
  }

  async lookup(request: WordLookupRequest): Promise<WordLookupResult> {
    const word = request.word.replace(/\s+/g, ' ').trim();
    const sentence = request.sentence.replace(/\s+/g, ' ').trim();
    if (!word || word.length > WORD_MAX_LENGTH) throw new BadRequestException('A word of 1 to 120 characters is needed');
    if (sentence.length > WORD_SENTENCE_MAX_LENGTH) throw new BadRequestException('The sentence is too long');
    if (request.retryNow) this.reverso.skipRest();
    const phrase = isPhrase(word);
    const key = lookupKey(word, sentence || word);
    const kind = phrase ? 'segment' : 'translate';
    const wordPos = Math.max(0, Math.min(sentence.length, request.wordPos));
    try {
      const fromCache = await this.cache.take<ParsedTranslation>(kind, key);
      const parsed =
        fromCache ??
        (phrase
          ? await this.reverso.translateSegment(word, sentence || word, wordPos, DIRECTION)
          : await this.reverso.translateWord(word, sentence || word, wordPos, DIRECTION));
      if (!fromCache) await this.cache.put(kind, key, parsed);
      const base = { word, examples: parsed.examples, phrase, provider: this.reverso.status() };
      if (phrase) {
        const plain = { lemma: word, pos: null, verbForms: [], conjugation: null, alsoVerb: null };
        return { ...base, ...plain, translations: parsed.translations, cached: !!fromCache };
      }
      const verb = await this.verbOf(word).catch(unavailableAsNoVerb);
      const sentenceCheck = needsSentence(parsed, verb.match) ? await this.sentenceSaysOther(parsed, word, sentence, wordPos) : null;
      const reading = readWord(word, parsed, verb.match, sentenceCheck?.other ?? false);
      return { ...base, ...reading, provider: this.reverso.status(), cached: !!fromCache && verb.cached && (sentenceCheck?.cached ?? true) };
    } catch (error) {
      if (!(error instanceof ReversoUnavailableError)) throw error;
      return { ...emptyLookup(word, phrase), provider: error.status, cached: false };
    }
  }

  /**
   * Asks Reverso's conjugator about the written word. Its answer counts only when the word is one
   * of the table's forms: for a noun it shows the nearest verb (`maison` gives `mailler`).
   */
  private async verbOf(word: string): Promise<{ match: VerbMatch | null; cached: boolean }> {
    const key = verbKey(word);
    const cached = await this.cache.take<VerbAnswer>('verb', key);
    const table = cached ? cached.table : await this.reverso.conjugation(normalizeWord(word));
    if (!cached) await this.cache.put('verb', key, { table } satisfies VerbAnswer);
    const verbForms = table ? verbFormsOf(table, word) : [];
    if (!table || verbForms.length === 0) return { match: null, cached: !!cached };
    if (!cached) await this.cache.put('conjugation', conjugationKey(table.infinitive), table, true);
    return { match: { table, verbForms }, cached: !!cached };
  }

  /** Reverso's translation of the words around this one, asked only when the reading is ambiguous. */
  private async sentenceSaysOther(
    parsed: ParsedTranslation,
    word: string,
    sentence: string,
    wordPos: number,
  ): Promise<{ other: boolean; cached: boolean }> {
    const key = lookupKey(word, sentence || word);
    const cached = await this.cache.take<ParsedTranslation>('segment', key);
    const segment = cached ?? (await this.reverso.translateSegment(word, sentence || word, wordPos, DIRECTION).catch(unavailableAsNull));
    if (!cached && segment) await this.cache.put('segment', key, segment);
    return { other: sentenceReadsAsOther(parsed, segment), cached: !!cached };
  }

  /** The table a saved verb belongs to, only if a lookup already brought it: no Reverso request. */
  cachedConjugation(lemma: string): Promise<WordConjugation | null> {
    return this.cache.take<WordConjugation>('conjugation', conjugationKey(lemma));
  }

  /** A saved word keeps its lookup for good. */
  async keepLookup(word: string, sentence: string): Promise<void> {
    await this.cache.keep(isPhrase(word) ? 'segment' : 'translate', lookupKey(word, sentence || word));
    if (!isPhrase(word)) await this.cache.keep('verb', verbKey(word));
    if (!isPhrase(word)) await this.cache.keep('segment', lookupKey(word, sentence || word));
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

function emptyLookup(word: string, phrase: boolean): Omit<WordLookupResult, 'provider' | 'cached'> {
  return { word, lemma: word, pos: null, verbForms: [], conjugation: null, alsoVerb: null, translations: [], examples: [], phrase };
}

/** Translations still show when only the conjugator failed. */
function unavailableAsNoVerb(error: unknown): { match: null; cached: false } {
  if (error instanceof ReversoUnavailableError) return { match: null, cached: false };
  throw error;
}

function unavailableAsNull(error: unknown): null {
  if (error instanceof ReversoUnavailableError) return null;
  throw error;
}
