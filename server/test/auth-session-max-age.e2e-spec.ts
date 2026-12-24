import { randomUUID } from 'crypto';

import fastifyCookie from '@fastify/cookie';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { eq } from 'drizzle-orm';
import { hash } from 'bcryptjs';
import { SessionEndCode, type NativeAuthResponse, type NativeCredentials } from '@bookorbit/types';

import { AppModule } from '../src/app.module';
import { DB } from '../src/db';
import * as schema from '../src/db/schema';
import { MetadataService } from '../src/modules/metadata/metadata.service';
import { makeMetadataNoopMock } from './e2e/app-harness';
import type { Db } from './e2e/app-harness';

const DAY = 24 * 60 * 60 * 1000;
const MAX_AGE = 30 * DAY;

function setCookieLines(headers: Record<string, string | string[] | undefined>): string[] {
  const raw = headers['set-cookie'];
  if (!raw) return [];
  return Array.isArray(raw) ? raw : [raw];
}

function cookieLine(headers: Record<string, string | string[] | undefined>, name: string): string | undefined {
  return setCookieLines(headers).find((line) => line.startsWith(`${name}=`));
}

/** An error body minus the fields that differ on every request. */
function withoutRequestFields(body: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(body).filter(([key]) => !['path', 'requestId', 'timestamp'].includes(key)));
}

function cookieValue(headers: Record<string, string | string[] | undefined>, name: string): string | null {
  const line = cookieLine(headers, name);
  return line ? line.split(';', 1)[0].slice(name.length + 1) : null;
}

describe('Absolute session lifetime (e2e)', () => {
  let app: NestFastifyApplication;
  let db: Db;

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MetadataService)
      .useValue(makeMetadataNoopMock())
      .compile();
    app = moduleFixture.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.setGlobalPrefix('api/v1');
    await app.register(fastifyCookie as never);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    db = app.get<Db>(DB);
  });

  afterAll(async () => {
    await app.close();
  });

  async function createUser() {
    const username = `max-age-${randomUUID().replace(/-/g, '')}`;
    const password = 'MaxAgeUser123';
    await db.insert(schema.users).values({
      username,
      name: username,
      email: `${username}@example.com`,
      passwordHash: await hash(password, 4),
      isDefaultPassword: false,
      provisioningMethod: 'local',
    });
    return { username, password };
  }

  async function webLogin() {
    const response = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: await createUser() });
    expect(response.statusCode).toBe(200);
    return { sessionId: response.json<{ sessionId: number }>().sessionId, refreshToken: cookieValue(response.headers, 'refresh_token')! };
  }

  async function nativeLogin() {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { ...(await createUser()), clientKind: 'native', deviceLabel: 'iOS test' },
    });
    expect(response.statusCode).toBe(200);
    return response.json<NativeAuthResponse>();
  }

  /** Moves a sign-in back in time the way the clock would have: start, and expiries capped at the lifetime. */
  async function ageSession(sessionId: number, days: number) {
    const createdAt = new Date(Date.now() - days * DAY);
    const deadline = new Date(createdAt.getTime() + MAX_AGE);
    const expiresAt = deadline.getTime() < Date.now() + 7 * DAY ? deadline : new Date(Date.now() + 7 * DAY);
    await db.update(schema.authSessions).set({ createdAt, expiresAt }).where(eq(schema.authSessions.id, sessionId));
    await db.update(schema.refreshTokens).set({ createdAt, expiresAt }).where(eq(schema.refreshTokens.sessionId, sessionId));
    return deadline;
  }

  function webRefresh(refreshToken: string) {
    return app.inject({ method: 'POST', url: '/api/v1/auth/refresh', headers: { cookie: `refresh_token=${refreshToken}` } });
  }

  function nativeRefresh(refreshToken: string) {
    return app.inject({ method: 'POST', url: '/api/v1/auth/refresh', payload: { refreshToken } });
  }

  it('renews a browser sign-in on day 29, ending its token at day 30 while the cookie keeps the sliding week', async () => {
    const { sessionId, refreshToken } = await webLogin();
    const deadline = await ageSession(sessionId, 29);

    const response = await webRefresh(refreshToken);

    expect(response.statusCode).toBe(200);
    const session = await db.query.authSessions.findFirst({ where: eq(schema.authSessions.id, sessionId) });
    expect(session?.expiresAt.toISOString()).toBe(deadline.toISOString());
    const cookieMaxAge = Number(/Max-Age=(\d+)/i.exec(cookieLine(response.headers, 'refresh_token')!)![1]);
    expect(cookieMaxAge).toBeGreaterThan((6 * DAY) / 1000);
  });

  it('refuses a browser sign-in on day 31 with the lifetime as its reason, clears the cookies and ends the session', async () => {
    const { sessionId, refreshToken } = await webLogin();
    await ageSession(sessionId, 31);

    const response = await webRefresh(refreshToken);

    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({ errorCode: SessionEndCode.MAX_AGE_REACHED, errorMeta: { days: 30 } });
    expect(cookieValue(response.headers, 'refresh_token')).toBe('');
    expect(cookieValue(response.headers, 'access_token')).toBe('');
    const session = await db.query.authSessions.findFirst({ where: eq(schema.authSessions.id, sessionId) });
    expect(session?.revokedAt).not.toBeNull();

    const retry = await webRefresh(refreshToken);
    expect(retry.statusCode).toBe(401);
    expect(retry.json()).toMatchObject({ errorCode: SessionEndCode.MAX_AGE_REACHED });
  });

  it('renews a native sign-in on day 29 and reports the day-30 end in its credentials', async () => {
    const first = await nativeLogin();
    const deadline = await ageSession(first.sessionId, 29);

    const response = await nativeRefresh(first.refreshToken);

    expect(response.statusCode).toBe(200);
    expect(response.json<NativeCredentials>().refreshTokenExpiresAt).toBe(deadline.toISOString());
  });

  it('gives a native app on day 31 the same plain 401 an expired refresh always gave', async () => {
    const first = await nativeLogin();
    await ageSession(first.sessionId, 31);

    const aged = await nativeRefresh(first.refreshToken);

    const expired = await nativeRefresh('b'.repeat(64));
    expect(aged.statusCode).toBe(401);
    expect(expired.statusCode).toBe(401);
    const agedBody = withoutRequestFields(aged.json());
    expect(agedBody).toEqual(withoutRequestFields(expired.json()));
    expect(agedBody).not.toHaveProperty('errorCode');
    expect(setCookieLines(aged.headers)).toEqual([]);
  });

  it('ends a sign-in from before the limit existed at its 30th day, though its stored expiry is later', async () => {
    const first = await nativeLogin();
    const createdAt = new Date(Date.now() - 31 * DAY);
    await db
      .update(schema.authSessions)
      .set({ createdAt, expiresAt: new Date(Date.now() + 5 * DAY) })
      .where(eq(schema.authSessions.id, first.sessionId));
    await db.update(schema.refreshTokens).set({ createdAt }).where(eq(schema.refreshTokens.sessionId, first.sessionId));

    const me = await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { authorization: `Bearer ${first.accessToken}` } });
    expect(me.statusCode).toBe(401);
    expect((await nativeRefresh(first.refreshToken)).statusCode).toBe(401);
  });

  it('still says nothing about the lifetime for a sign-in that simply went unused', async () => {
    const { sessionId, refreshToken } = await webLogin();
    const createdAt = new Date(Date.now() - 31 * DAY);
    const idleEnd = new Date(Date.now() - 10 * DAY);
    await db.update(schema.authSessions).set({ createdAt, expiresAt: idleEnd }).where(eq(schema.authSessions.id, sessionId));
    await db.update(schema.refreshTokens).set({ createdAt, expiresAt: idleEnd }).where(eq(schema.refreshTokens.sessionId, sessionId));

    const response = await webRefresh(refreshToken);
    expect(response.statusCode).toBe(401);
    expect(response.json()).not.toHaveProperty('errorCode');
  });
});
