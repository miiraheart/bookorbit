import { Body, Controller, Delete, Get, Headers, Param, ParseIntPipe, Patch, Put, Query, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { CustomThemesService } from './custom-themes.service';
import { CustomThemesSaveDto } from './dto/custom-themes-save.dto';
import { PatchDefaultDto } from './dto/patch-default.dto';
import { PatchPreferenceDto } from './dto/patch-preference.dto';
import { UpsertPreferenceDto } from './dto/upsert-preference.dto';
import { ReaderPreferencesService } from './reader-preferences.service';
import { ChangeTimePipe, SENT_AT_HEADER, answerSave, requestClock, sendServerTime } from './reader-settings-request';

@Controller('reader')
export class ReaderPreferencesController {
  constructor(
    private readonly readerPreferencesService: ReaderPreferencesService,
    private readonly customThemesService: CustomThemesService,
  ) {}

  @Get('preferences/:bookFileId')
  async getPreference(
    @Param('bookFileId', ParseIntPipe) bookFileId: number,
    @CurrentUser() user: RequestUser,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    sendServerTime(reply, requestClock(undefined));
    const pref = await this.readerPreferencesService.getPreference(user, bookFileId);
    return { settings: pref?.settings ?? null, isCustomized: !!pref };
  }

  @Put('preferences/:bookFileId')
  async upsertPreference(
    @Param('bookFileId', ParseIntPipe) bookFileId: number,
    @Body() dto: UpsertPreferenceDto,
    @CurrentUser() user: RequestUser,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const request = requestClock(undefined);
    await this.readerPreferencesService.upsertPreference(user, bookFileId, dto.settings, request);
    return answerSave(reply, request, false, null);
  }

  @Patch('preferences/:bookFileId')
  async patchPreference(
    @Param('bookFileId', ParseIntPipe) bookFileId: number,
    @Body() dto: PatchPreferenceDto,
    @CurrentUser() user: RequestUser,
    @Headers(SENT_AT_HEADER) sentAt: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const request = requestClock(sentAt);
    const settings = await this.readerPreferencesService.patchPreference(user, bookFileId, dto, request);
    return answerSave(reply, request, dto.times !== undefined, settings);
  }

  @Delete('preferences/:bookFileId')
  async deletePreference(
    @Param('bookFileId', ParseIntPipe) bookFileId: number,
    @Query('changedAt', ChangeTimePipe) changedAt: number | undefined,
    @CurrentUser() user: RequestUser,
    @Headers(SENT_AT_HEADER) sentAt: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const request = requestClock(sentAt);
    const settings = await this.readerPreferencesService.deletePreference(user, bookFileId, changedAt, request);
    return answerSave(reply, request, changedAt !== undefined, settings);
  }

  @Get('custom-themes')
  async listCustomThemes(@CurrentUser() user: RequestUser, @Res({ passthrough: true }) reply: FastifyReply) {
    const request = requestClock(undefined);
    sendServerTime(reply, request);
    return { themes: await this.customThemesService.list(user.id, request) };
  }

  @Patch('custom-themes')
  async saveCustomThemes(
    @Body() body: CustomThemesSaveDto,
    @CurrentUser() user: RequestUser,
    @Headers(SENT_AT_HEADER) sentAt: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const request = requestClock(sentAt);
    const saved = await this.customThemesService.save(user.id, body, request);
    sendServerTime(reply, request);
    return saved;
  }

  @Get('defaults')
  async getAllDefaults(@CurrentUser() user: RequestUser, @Res({ passthrough: true }) reply: FastifyReply) {
    const request = requestClock(undefined);
    sendServerTime(reply, request);
    return this.readerPreferencesService.getAllDefaults(user.id, request);
  }

  @Put('defaults/:formatGroup')
  async upsertDefault(
    @Param('formatGroup') formatGroup: string,
    @Body() dto: UpsertPreferenceDto,
    @CurrentUser() user: RequestUser,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const request = requestClock(undefined);
    await this.readerPreferencesService.upsertDefault(user.id, formatGroup, dto.settings, request);
    return answerSave(reply, request, false, null);
  }

  @Patch('defaults/:formatGroup')
  async patchDefault(
    @Param('formatGroup') formatGroup: string,
    @Body() dto: PatchDefaultDto,
    @CurrentUser() user: RequestUser,
    @Headers(SENT_AT_HEADER) sentAt: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const request = requestClock(sentAt);
    const settings = await this.readerPreferencesService.patchDefault(user.id, formatGroup, dto, request);
    return answerSave(reply, request, dto.times !== undefined, settings);
  }

  @Delete('defaults/:formatGroup')
  async deleteDefault(
    @Param('formatGroup') formatGroup: string,
    @Query('changedAt', ChangeTimePipe) changedAt: number | undefined,
    @CurrentUser() user: RequestUser,
    @Headers(SENT_AT_HEADER) sentAt: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const request = requestClock(sentAt);
    const settings = await this.readerPreferencesService.deleteDefault(user.id, formatGroup, changedAt, request);
    return answerSave(reply, request, changedAt !== undefined, settings);
  }
}
