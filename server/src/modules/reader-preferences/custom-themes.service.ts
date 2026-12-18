import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { CUSTOM_THEME_ID_PATTERN, isCustomReaderTheme, type CustomReaderTheme } from '@bookorbit/types';
import { z } from 'zod';

import { applyThemeChange, legacyThemeChange, type StoredTheme, type ThemeChange } from './custom-themes-order';
import { CustomThemesRepository, liveThemes, type DefaultsSeen, type Tx } from './custom-themes.repository';
import { customThemeContentSchema } from './reader-comfort.schema';
import { serverTimes } from './reader-settings-clock';
import type { RequestClock } from './reader-settings-ordering';

const themeId = z.string().regex(CUSTOM_THEME_ID_PATTERN);
const changeTime = z.number().int().positive();

const THEMES_PATCH = z
  .object({
    set: z.record(themeId, customThemeContentSchema).optional(),
    unset: z.array(themeId).optional(),
    times: z.record(themeId, changeTime).optional(),
    createOnly: z.array(themeId).optional(),
  })
  .strict();

export interface ThemesSaved {
  settings: Record<string, CustomReaderTheme>;
  refused: string[];
}

function keyedById(themes: CustomReaderTheme[]): Record<string, CustomReaderTheme> {
  return Object.fromEntries(themes.map((theme) => [theme.id, theme]));
}

function clockOf(stored: StoredTheme[]) {
  return { resetAt: null, keyTimes: Object.fromEntries(stored.map((theme) => [theme.themeId, theme.changedAt])) };
}

/**
 * A reader's custom page colours, one row per theme, merged by id so two devices editing the list
 * keep both changes. The list the epub account defaults used to hold is moved in on first use.
 */
@Injectable()
export class CustomThemesService {
  private readonly logger = new Logger(CustomThemesService.name);

  constructor(private readonly repo: CustomThemesRepository) {}

  async list(userId: number, request: RequestClock): Promise<CustomReaderTheme[]> {
    return this.repo.inOrder(userId, request.now, (session) => Promise.resolve(liveThemes(session.stored)));
  }

  async save(userId: number, body: unknown, request: RequestClock): Promise<ThemesSaved> {
    const parsed = THEMES_PATCH.safeParse(body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new BadRequestException(`Invalid custom themes save at "${issue?.path.join('.') || 'body'}": ${issue?.message ?? 'invalid'}`);
    }
    const { set = {}, unset = [], times, createOnly = [] } = parsed.data;
    const keys = [...Object.keys(set), ...unset];
    if (keys.length === 0) throw new BadRequestException('A custom themes save must carry at least one theme in "set" or "unset"');
    if (unset.some((id) => Object.hasOwn(set, id))) throw new BadRequestException('A custom themes save sets and deletes the same theme');
    if (createOnly.some((id) => !Object.hasOwn(set, id))) throw new BadRequestException('"createOnly" names a theme that is not in "set"');
    if (times && keys.some((id) => times[id] === undefined)) {
      throw new BadRequestException('Custom themes "times" must give one time for every theme in "set" and "unset"');
    }

    return this.repo.inOrder(userId, request.now, async (session) => {
      const result = await session.apply((stored, nextPosition) =>
        applyThemeChange(
          stored,
          { set, unset, createOnly, times: serverTimes(keys, times, request.sentAt, request.now, clockOf(stored)) },
          { nextPosition },
        ),
      );
      if (result.refused.length > 0) {
        this.logger.log(`[reader.custom_themes_save] [end] userId=${userId} refused=${result.refused.length} - themes past the limit not saved`);
      }
      return { settings: keyedById(liveThemes(session.stored)), refused: result.refused };
    });
  }

  /**
   * Inside a save of the epub account defaults: moves the old list in if not done yet, applies the
   * list an older client sent whole (a diff that never deletes) and returns the list to answer with.
   * The defaults clock row is already locked by the caller.
   */
  async withinDefaultsSave(tx: Tx, userId: number, defaults: DefaultsSeen, sent: unknown, at: (stored: StoredTheme[]) => number, now: number) {
    const session = await this.repo.session(tx, userId, defaults, now);
    const list = Array.isArray(sent) ? sent.filter(isCustomReaderTheme) : null;
    if (list && list.length > 0) {
      const result = await session.apply((stored, nextPosition) => {
        const change: ThemeChange = legacyThemeChange(stored, list, at(stored));
        return applyThemeChange(stored, change, { nextPosition });
      });
      if (result.refused.length > 0) {
        this.logger.log(`[reader.custom_themes_legacy] [end] userId=${userId} refused=${result.refused.length} - themes past the limit skipped`);
      }
    }
    return liveThemes(session.stored);
  }
}
