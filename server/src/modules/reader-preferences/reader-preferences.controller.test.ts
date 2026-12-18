import { BadRequestException } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import type { Mocked } from 'vitest';

import type { RequestUser } from '../../common/types/request-user';
import { ReaderPreferencesController } from './reader-preferences.controller';
import { ChangeTimePipe } from './reader-settings-request';
import type { CustomThemesService } from './custom-themes.service';
import { ReaderPreferencesService } from './reader-preferences.service';
import { EMPTY_CONTENT_FILTER_RULES } from '@bookorbit/types';

function makeUser(overrides?: Partial<RequestUser>): RequestUser {
  return {
    id: 7,
    username: 'reader',
    name: 'Reader',
    email: null,
    active: true,
    isSuperuser: false,
    isDefaultPassword: false,
    tokenVersion: 1,
    settings: {},
    avatarUrl: null,
    provisioningMethod: 'local',
    permissions: [],
    ...overrides,

    contentFilters: EMPTY_CONTENT_FILTER_RULES,
  };
}

const NOW = 1_800_000_000_000;
const AT = { now: NOW };

function makeReply() {
  const reply = { header: vi.fn(), status: vi.fn() };
  reply.header.mockReturnValue(reply);
  reply.status.mockReturnValue(reply);
  return reply as typeof reply & FastifyReply;
}

describe('ReaderPreferencesController', () => {
  let service: Mocked<ReaderPreferencesService>;
  let controller: ReaderPreferencesController;
  let themes: Mocked<CustomThemesService>;
  let reply: ReturnType<typeof makeReply>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    service = {
      getPreference: vi.fn(),
      upsertPreference: vi.fn(),
      deletePreference: vi.fn(),
      getAllDefaults: vi.fn(),
      upsertDefault: vi.fn(),
      deleteDefault: vi.fn(),
      patchPreference: vi.fn(),
      patchDefault: vi.fn(),
    } as unknown as Mocked<ReaderPreferencesService>;
    service.getAllDefaults.mockResolvedValue({});
    service.patchPreference.mockResolvedValue(null);
    service.patchDefault.mockResolvedValue(null);

    themes = { list: vi.fn(), save: vi.fn() } as unknown as Mocked<CustomThemesService>;
    controller = new ReaderPreferencesController(service, themes);
    reply = makeReply();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns null settings with isCustomized=false when no per-book preference exists', async () => {
    service.getPreference.mockResolvedValueOnce(null as never);

    const result = await controller.getPreference(9, makeUser({ id: 11 }), reply);

    expect(service.getPreference).toHaveBeenCalledWith(expect.objectContaining({ id: 11 }), 9);
    expect(result).toEqual({ settings: null, isCustomized: false });
  });

  it('returns settings with isCustomized=true when per-book preference exists', async () => {
    const settings = { zoomMode: 'fit-width' };
    service.getPreference.mockResolvedValueOnce({ settings } as never);

    const result = await controller.getPreference(9, makeUser(), reply);

    expect(result).toEqual({ settings, isCustomized: true });
  });

  it('delegates per-book upsert to service', async () => {
    const user = makeUser({ id: 15 });
    const dto = { settings: { customScale: 1.2 } };

    const result = await controller.upsertPreference(5, dto, user, reply);

    expect(service.upsertPreference).toHaveBeenCalledWith(user, 5, dto.settings, AT);
    expect(reply.status).toHaveBeenCalledWith(204);
    expect(result).toBeUndefined();
  });

  it('delegates per-book delete to service', async () => {
    const user = makeUser({ id: 15 });

    const result = await controller.deletePreference(5, undefined, user, undefined, reply);

    expect(service.deletePreference).toHaveBeenCalledWith(user, 5, undefined, AT);
    expect(reply.status).toHaveBeenCalledWith(204);
    expect(result).toBeUndefined();
  });

  it('passes the reset time of a per-book delete to service', async () => {
    const user = makeUser({ id: 15 });

    service.deletePreference.mockResolvedValueOnce({ lineHeight: 2 });

    const result = await controller.deletePreference(5, NOW - 500, user, undefined, reply);

    expect(service.deletePreference).toHaveBeenCalledWith(user, 5, NOW - 500, AT);
    // A timed reset is answered with what the server kept: a newer change made elsewhere survives it.
    expect(reply.status).toHaveBeenCalledWith(200);
    expect(result).toEqual({ settings: { lineHeight: 2 } });
  });

  it('answers a timed defaults reset with what the server kept', async () => {
    service.deleteDefault.mockResolvedValueOnce(null);

    const result = await controller.deleteDefault('pdf', NOW - 500, makeUser({ id: 55 }), undefined, reply);

    expect(service.deleteDefault).toHaveBeenCalledWith(55, 'pdf', NOW - 500, AT);
    expect(reply.status).toHaveBeenCalledWith(200);
    expect(result).toEqual({ settings: null });
  });

  it('returns defaults as a format-group keyed map', async () => {
    service.getAllDefaults.mockResolvedValueOnce({ pdf: { zoomMode: 'fit-page' }, audio: { volume: 0.8 } });

    const result = await controller.getAllDefaults(makeUser({ id: 3 }), reply);

    expect(service.getAllDefaults).toHaveBeenCalledWith(3, expect.objectContaining({ now: expect.any(Number) }));
    expect(result).toEqual({
      pdf: { zoomMode: 'fit-page' },
      audio: { volume: 0.8 },
    });
  });

  it('delegates default upsert to service', async () => {
    const dto = { settings: { scrollMode: 'page', spread: 'none', zoomMode: 'fit-page', customScale: 1, rotation: 0 } };

    const result = await controller.upsertDefault('pdf', dto, makeUser({ id: 55 }), reply);

    expect(service.upsertDefault).toHaveBeenCalledWith(55, 'pdf', dto.settings, AT);
    expect(reply.status).toHaveBeenCalledWith(204);
    expect(result).toBeUndefined();
  });

  it('delegates default delete to service', async () => {
    const result = await controller.deleteDefault('pdf', undefined, makeUser({ id: 55 }), undefined, reply);

    expect(service.deleteDefault).toHaveBeenCalledWith(55, 'pdf', undefined, AT);
    expect(reply.status).toHaveBeenCalledWith(204);
    expect(result).toBeUndefined();
  });

  it('delegates a per-book patch to service, passing both lists through', async () => {
    const user = makeUser({ id: 15 });
    const dto = { set: { isDark: true }, unset: ['themeName'] };

    await controller.patchPreference(5, dto, user, undefined, reply);

    expect(service.patchPreference).toHaveBeenCalledWith(user, 5, dto, AT);
    expect(service.patchPreference.mock.calls[0]?.[2]).toEqual({ set: { isDark: true }, unset: ['themeName'] });
  });

  it('passes an absent set or unset straight through, so the service owns the empty-body rule', async () => {
    const user = makeUser({ id: 15 });

    await controller.patchPreference(5, {}, user, undefined, reply);

    expect(service.patchPreference).toHaveBeenCalledWith(user, 5, {}, AT);
    const change = service.patchPreference.mock.calls[0]?.[2];
    expect(change?.set).toBeUndefined();
    expect(change?.unset).toBeUndefined();
  });

  it('delegates a defaults patch to service', async () => {
    await controller.patchDefault('epub', { set: { isDark: true } }, makeUser({ id: 55 }), undefined, reply);

    expect(service.patchDefault).toHaveBeenCalledWith(55, 'epub', { set: { isDark: true } }, AT);
  });

  it.each([
    ['a per-book patch', () => controller.patchPreference(5, { set: { isDark: true } }, makeUser(), undefined, reply)],
    ['a defaults patch', () => controller.patchDefault('epub', { set: { isDark: true } }, makeUser(), undefined, reply)],
  ])('answers an untimed %s with 204 and no body', async (_label, call) => {
    service.patchPreference.mockResolvedValueOnce({ isDark: true });
    service.patchDefault.mockResolvedValueOnce({ isDark: true });

    const result = await call();

    expect(reply.status).toHaveBeenCalledWith(204);
    expect(reply.status).not.toHaveBeenCalledWith(200);
    expect(result).toBeUndefined();
  });

  it('answers a timed per-book patch with 200 and the settings the server kept', async () => {
    service.patchPreference.mockResolvedValueOnce({ isDark: false, fontSize: 20 });

    const result = await controller.patchPreference(5, { set: { isDark: true }, times: { isDark: NOW - 10 } }, makeUser(), undefined, reply);

    expect(reply.status).toHaveBeenCalledWith(200);
    expect(result).toEqual({ settings: { isDark: false, fontSize: 20 } });
  });

  it('answers a timed defaults patch with 200 and the settings the server kept, even when nothing is kept', async () => {
    service.patchDefault.mockResolvedValueOnce(null);

    const result = await controller.patchDefault('epub', { set: { isDark: true }, times: { isDark: NOW - 10 } }, makeUser(), undefined, reply);

    expect(reply.status).toHaveBeenCalledWith(200);
    expect(result).toEqual({ settings: null });
  });

  const routes: Array<[string, (c: ReaderPreferencesController, r: ReturnType<typeof makeReply>) => Promise<unknown>]> = [
    ['GET preference', (c, r) => c.getPreference(5, makeUser(), r)],
    ['PUT preference', (c, r) => c.upsertPreference(5, { settings: { customScale: 1 } }, makeUser(), r)],
    ['PATCH preference', (c, r) => c.patchPreference(5, { set: { isDark: true } }, makeUser(), undefined, r)],
    ['DELETE preference', (c, r) => c.deletePreference(5, undefined, makeUser(), undefined, r)],
    ['GET defaults', (c, r) => c.getAllDefaults(makeUser(), r)],
    ['PUT default', (c, r) => c.upsertDefault('pdf', { settings: { customScale: 1 } }, makeUser(), r)],
    ['PATCH default', (c, r) => c.patchDefault('pdf', { set: { customScale: 1 } }, makeUser(), undefined, r)],
    ['DELETE default', (c, r) => c.deleteDefault('pdf', undefined, makeUser(), undefined, r)],
  ];

  it.each(routes)('sets the server time header on %s', async (_label, call) => {
    await call(controller, reply);

    expect(reply.header).toHaveBeenCalledWith('x-server-time', String(NOW));
  });

  const sentAtRoutes: Array<[string, (sentAt: string) => Promise<unknown>, () => unknown]> = [
    [
      'PATCH preference',
      (sentAt) => controller.patchPreference(5, { set: { isDark: true } }, makeUser(), sentAt, reply),
      () => service.patchPreference,
    ],
    ['DELETE preference', (sentAt) => controller.deletePreference(5, undefined, makeUser(), sentAt, reply), () => service.deletePreference],
    ['PATCH default', (sentAt) => controller.patchDefault('epub', { set: { isDark: true } }, makeUser(), sentAt, reply), () => service.patchDefault],
    ['DELETE default', (sentAt) => controller.deleteDefault('epub', undefined, makeUser(), sentAt, reply), () => service.deleteDefault],
  ];

  it.each(sentAtRoutes)('passes the x-sent-at header of %s to the service as request.sentAt', async (_label, call, method) => {
    await call(String(NOW - 3000));

    const fn = method() as ReturnType<typeof vi.fn>;
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn.mock.calls[0]?.at(-1)).toEqual({ now: NOW, sentAt: NOW - 3000 });
  });

  it.each(sentAtRoutes)('refuses a non-numeric x-sent-at header on %s before reaching the service', async (_label, call, method) => {
    await expect(call('yesterday')).rejects.toThrow(BadRequestException);

    expect(method()).not.toHaveBeenCalled();
  });
  it('lists the custom page colours with the server time', async () => {
    themes.list.mockResolvedValueOnce([{ id: 'a-1', name: 'Calm', bg: '#f4efe4', fg: '#2b2620', link: '#1f5f8b', highlight: '#ffd54f' }]);
    const result = await controller.listCustomThemes(makeUser({ id: 3 }), reply);
    expect(themes.list).toHaveBeenCalledWith(3, expect.objectContaining({ now: expect.any(Number) }));
    expect(result).toEqual({ themes: [expect.objectContaining({ id: 'a-1' })] });
  });

  it('saves custom page colours with the client send time and answers with what was kept', async () => {
    themes.save.mockResolvedValueOnce({ settings: {}, refused: ['x'] });
    const body = { set: {}, unset: ['a-1'], times: { 'a-1': 5 } };
    const result = await controller.saveCustomThemes(body, makeUser({ id: 3 }), '1000', reply);
    expect(themes.save).toHaveBeenCalledWith(3, body, expect.objectContaining({ sentAt: 1000 }));
    expect(result).toEqual({ settings: {}, refused: ['x'] });
  });
});

describe('ChangeTimePipe', () => {
  const pipe = new ChangeTimePipe();

  it('takes a reset time given in ms, and no time at all', () => {
    expect(pipe.transform('1765900000000')).toBe(1765900000000);
    expect(pipe.transform(undefined)).toBeUndefined();
  });

  it('refuses a time that is not a positive whole number of ms', () => {
    for (const value of ['soon', '0', '-5', '1.5', '']) expect(() => pipe.transform(value)).toThrow(BadRequestException);
  });
});
