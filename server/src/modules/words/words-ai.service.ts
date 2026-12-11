import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { WORD_MAX_LENGTH, WORD_SENTENCE_MAX_LENGTH, type WordAiAnswer, type WordAiRequest, type WordAppInfo } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { AiBudgetService, toMicros } from '../ai/ai-budget.service';
import { AiClient } from '../ai/ai-client.service';
import { isAiError, type AiSlotChoice } from '../ai/ai-client.types';
import { AiLedgerRepository } from '../ai/ai-ledger.repository';
import { aiMonthKey } from '../ai/ai-month';
import { AiSettingsService, type AiSettingsSnapshot } from '../ai/ai-settings.service';
import { sentenceHash } from './words-lookup.service';
import { WordsCacheRepository } from './words-cache.repository';

export const WORDS_AI_FEATURE = 'words';
const PROMPT_VERSION = 1;
const MAX_OUTPUT_TOKENS = 1_200;
const TIMEOUT_MS = 90_000;

const SYSTEM = [
  'You help a learner of French who reads novels with a teacher.',
  'Answer in French, plainly, in at most four short sentences. No lists, no headings, no translation into another language.',
  'Never invent a source.',
].join(' ');

export function wordAiPrompt(request: WordAiRequest): { system: string; user: string } {
  const sentence = request.sentence.trim();
  if (request.kind === 'define') {
    return {
      system: SYSTEM,
      user: `Donne une définition simple du mot « ${request.lemma} » (forme lue : « ${request.word} »), avec sa nature grammaticale et, si utile, son registre.${sentence ? ` Il apparaît dans cette phrase : « ${sentence} »` : ''}`,
    };
  }
  return {
    system: SYSTEM,
    user: `Explique ce que veut dire « ${request.word} » dans cette phrase précise, et pourquoi l'auteur l'a choisi si c'est une tournure particulière : « ${sentence} »`,
  };
}

/** Keyed by everything that shapes the answer, nothing about who asked. */
export function wordAiCacheKey(request: WordAiRequest, choice: Pick<AiSlotChoice, 'connectionId' | 'model'>): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        v: PROMPT_VERSION,
        kind: request.kind,
        lemma: request.lemma.trim().toLowerCase(),
        word: request.kind === 'explain' ? request.word.trim().toLowerCase() : null,
        sentence: sentenceHash(request.sentence),
        connectionId: choice.connectionId,
        model: choice.model,
      }),
    )
    .digest('hex');
}

function hasModel(slot: { connectionId: number | null; model: string | null }): boolean {
  return slot.connectionId !== null && slot.model !== null;
}

/**
 * "Define in French" and "Explain in this sentence": the admin's careful model writes a short
 * answer, only when the reader presses the button. Never called for an ordinary lookup.
 */
@Injectable()
export class WordsAiService {
  private readonly logger = new Logger(WordsAiService.name);

  constructor(
    private readonly ai: AiClient,
    private readonly settings: AiSettingsService,
    private readonly budget: AiBudgetService,
    private readonly ledger: AiLedgerRepository,
    private readonly cache: WordsCacheRepository,
  ) {}

  async appInfo(): Promise<WordAppInfo> {
    const snapshot = await this.settings.snapshot();
    return { aiEnabled: snapshot.features[WORDS_AI_FEATURE].enabled && hasModel(snapshot.slots.careful) };
  }

  async answer(user: RequestUser, request: WordAiRequest): Promise<WordAiAnswer> {
    if (!request.word.trim() || !request.lemma.trim() || request.word.length > WORD_MAX_LENGTH || request.lemma.length > WORD_MAX_LENGTH) {
      throw new BadRequestException('A word and its lemma are needed');
    }
    if (request.sentence.length > WORD_SENTENCE_MAX_LENGTH) throw new BadRequestException('The sentence is too long');
    if (request.kind === 'explain' && !request.sentence.trim()) throw new BadRequestException('Explaining needs the sentence');

    const snapshot = await this.settings.snapshot();
    if (!snapshot.features[WORDS_AI_FEATURE].enabled || !hasModel(snapshot.slots.careful)) {
      throw new ForbiddenException({ message: 'Word definitions by AI are turned off on this server', errorCode: 'WORDS_AI_OFF' });
    }
    const choice = await this.ai.resolveSlot('careful', snapshot);
    const kind = request.kind === 'define' ? 'define' : 'explain';
    const key = wordAiCacheKey(request, choice);
    const cached = await this.cache.take<{ text: string }>(kind, key);
    if (cached) return { kind: request.kind, text: cached.text, cached: true };

    await this.checkReaderCap(user, snapshot, choice);
    try {
      await this.budget.checkRequest({ feature: WORDS_AI_FEATURE, worstCaseMicros: null });
      const prompt = wordAiPrompt(request);
      const startedAt = Date.now();
      const result = await this.ai.complete({
        feature: WORDS_AI_FEATURE,
        slot: 'careful',
        use: choice,
        system: prompt.system,
        user: prompt.user,
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        effort: 'low',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        userId: user.id,
      });
      const text = result.text.trim();
      if (result.finish === 'refused' || result.finish === 'filtered' || !text) {
        throw new HttpException({ message: 'The model gave no answer', errorCode: 'WORDS_AI_EMPTY' }, HttpStatus.UNPROCESSABLE_ENTITY);
      }
      await this.cache.put(kind, key, { text });
      this.logger.log(`[words.ai] [end] userId=${user.id} kind=${request.kind} durationMs=${Date.now() - startedAt} - answer written`);
      return { kind: request.kind, text, cached: false };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (isAiError(error) && error.code === 'budget') {
        throw new ForbiddenException({ message: "This month's AI budget is used up", errorCode: 'WORDS_AI_BUDGET' });
      }
      const err = error instanceof Error ? error : new Error(String(error));
      this.logger.warn(
        `[words.ai] [fail] userId=${user.id} kind=${request.kind} errorClass=${err.name} error="${sanitizeLogValue(err.message)}" - answer failed`,
      );
      throw new HttpException({ message: 'The AI model did not answer', errorCode: 'WORDS_AI_PROVIDER' }, HttpStatus.BAD_GATEWAY);
    }
  }

  private async checkReaderCap(user: RequestUser, snapshot: AiSettingsSnapshot, choice: AiSlotChoice): Promise<void> {
    const settings = snapshot.features[WORDS_AI_FEATURE];
    const dollars = settings.readerMonthlyBudget ?? null;
    const requests = settings.readerRequestsPerMonth ?? null;
    const priced = choice.prices !== null;
    if ((priced && dollars === null) || (!priced && requests === null)) return;
    const spend = await this.ledger.readerSpend(aiMonthKey(new Date()), WORDS_AI_FEATURE, user.id);
    const over = priced ? spend.costMicros >= toMicros(dollars as number) : spend.requests >= (requests as number);
    if (over) throw new ConflictException({ message: "This month's share of AI answers is used up", errorCode: 'WORDS_AI_READER_CAP' });
  }
}
