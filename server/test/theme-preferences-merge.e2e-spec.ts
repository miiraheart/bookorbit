import { closeE2EContext, createE2EContext, type E2EContext } from './e2e/app-harness';

describe('Theme preferences save', () => {
  let ctx: E2EContext;

  beforeAll(async () => {
    ctx = await createE2EContext({ isolateAppData: true });
  }, 60_000);

  afterAll(async () => {
    if (ctx) await closeE2EContext(ctx);
  });

  function put(settings: Record<string, unknown>) {
    return ctx.app.inject({
      method: 'PUT',
      url: '/api/v1/user-preferences/theme',
      headers: { authorization: `Bearer ${ctx.adminToken}` },
      payload: { settings },
    });
  }

  async function stored() {
    const response = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/user-preferences/theme',
      headers: { authorization: `Bearer ${ctx.adminToken}` },
    });
    expect(response.statusCode).toBe(200);
    return response.json().settings as Record<string, unknown>;
  }

  it('keeps the keys a tab on an older bundle leaves out, and takes the ones it sends', async () => {
    const current = {
      theme: 'dark',
      accent: 'custom',
      customAccent: { h: 200, c: 0.12, l: 0.6 },
      radius: 'rounded',
      background: 'none',
      brightness: 40,
      style: 'glass',
      wallpaper: 'aurora',
      wallpaperBlur: 12,
    };
    expect((await put(current)).statusCode).toBe(200);

    const olderTab = { theme: 'light', accent: 'teal', radius: 'default', background: 'none', brightness: 60 };
    expect((await put(olderTab)).statusCode).toBe(200);

    expect(await stored()).toEqual({ ...current, ...olderTab });
  });

  it('still rejects an unknown key and leaves the stored settings as they were', async () => {
    const before = await stored();

    expect((await put({ ...before, notAThemeKey: true })).statusCode).toBe(400);
    expect(await stored()).toEqual(before);
  });
});
