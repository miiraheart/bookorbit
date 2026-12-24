import { UnauthorizedException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { authConfig } from '../../config/config';
import { SessionEndCode } from '@bookorbit/types';
import { AuthSessionRepository, SESSION_MAX_AGE_REACHED } from './auth-session.repository';
import { AuthSessionService } from './auth-session.service';
import { hashRefreshToken, nextRefreshToken } from './refresh-token.utils';

const secret = 'unit-test-session-secret';
const DAY = 24 * 60 * 60 * 1000;
const user = { id: 9, userId: 1, tokenVersion: 2, authenticationMethod: 'password' };
async function fixture(sessionMaxAgeMs = 30 * DAY) {
  const repository = { create: vi.fn().mockImplementation((data: object) => Promise.resolve({ ...user, ...data })), exchange: vi.fn() };
  const jwt = new JwtService({ secret, signOptions: { expiresIn: '15m', algorithm: 'HS256' } });
  const module = await Test.createTestingModule({
    providers: [
      AuthSessionService,
      { provide: AuthSessionRepository, useValue: repository },
      { provide: JwtService, useValue: jwt },
      {
        provide: authConfig.KEY,
        useValue: { jwtSecret: secret, jwtExpiresIn: '15m', jwtRefreshExpiresIn: '7d', refreshRotationGraceMs: 30_000, sessionMaxAgeMs },
      },
    ],
  }).compile();
  return { service: module.get(AuthSessionService), repository, jwt };
}

describe('AuthSessionService', () => {
  it('issues a scoped JWT and opaque refresh token, storing only the refresh hash', async () => {
    const { service, repository, jwt } = await fixture();
    const result = await service.issue(1, 2, 'password', { clientKind: 'native', deviceLabel: ' iOS ' });
    expect(result.refreshToken).toMatch(/^[a-f0-9]{64}$/);
    expect(repository.create).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 1, tokenVersion: 2, clientKind: 'native', deviceLabel: 'iOS' }),
      hashRefreshToken(result.refreshToken),
      undefined,
    );
    const claims = jwt.verify(result.accessToken);
    expect(claims).toMatchObject({ sub: 1, ver: 2, sid: 9, amr: 'password' });
    expect(result.accessTokenExpiresAt).toBe(new Date(claims.exp * 1000).toISOString());
    expect(result.sessionId).toBe(9);
  });

  it('does not sign when an account changed while login was in flight', async () => {
    const { service, repository, jwt } = await fixture();
    repository.create.mockResolvedValue(null);
    const sign = vi.spyOn(jwt, 'sign');
    await expect(service.issue(1, 2, 'password')).rejects.toThrow(UnauthorizedException);
    expect(sign).not.toHaveBeenCalled();
  });

  it('recovers the identical replacement across independent server instances', async () => {
    const first = await fixture();
    const restarted = await fixture();
    const expiresAt = new Date(Date.now() + 60_000);
    for (const context of [first, restarted]) context.repository.exchange.mockResolvedValue({ session: user, refresh: { expiresAt }, tokenIndex: 1 });
    const raw = 'a'.repeat(64);
    const a = await first.service.refresh(raw, 1, 2, 9);
    const b = await restarted.service.refresh(raw, 1, 2, 9);
    expect(a.refreshToken).toBe(b.refreshToken);
    expect(a.refreshToken).not.toBe(raw);
    expect(b.refreshTokenExpiresAt).toBe(a.refreshTokenExpiresAt);
    expect(first.repository.exchange).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 9,
        userId: 1,
        tokenVersion: 2,
        tokenHashes: expect.arrayContaining([hashRefreshToken(raw), hashRefreshToken(a.refreshToken)]),
      }),
    );
  });

  it('fails closed when rotation or recovery is rejected', async () => {
    const { service, repository } = await fixture();
    repository.exchange.mockResolvedValue(null);
    await expect(service.refresh('a'.repeat(64), 1, 2, 9)).rejects.toThrow(UnauthorizedException);
  });

  it('starts a sign-in with the sliding window, or the lifetime when that is shorter', async () => {
    const long = await fixture();
    const before = Date.now();
    await long.service.issue(1, 2, 'password');
    const longExpiry = long.repository.create.mock.calls[0][0].expiresAt.getTime();
    expect(longExpiry - before).toBeGreaterThanOrEqual(7 * DAY);
    expect(longExpiry - before).toBeLessThan(7 * DAY + 5_000);

    const short = await fixture(2 * DAY);
    await short.service.issue(1, 2, 'password');
    const { createdAt, expiresAt } = short.repository.create.mock.calls[0][0];
    expect(expiresAt.getTime() - createdAt.getTime()).toBe(2 * DAY);
  });

  it('hands the lifetime to the exchange and refuses an aged sign-in with a coded 401', async () => {
    const { service, repository } = await fixture();
    repository.exchange.mockResolvedValue(SESSION_MAX_AGE_REACHED);
    const refusal = await service.refresh('a'.repeat(64), 1, 2, 9).catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(UnauthorizedException);
    expect((refusal as UnauthorizedException).getResponse()).toMatchObject({ errorCode: SessionEndCode.MAX_AGE_REACHED, errorMeta: { days: 30 } });
    expect(repository.exchange).toHaveBeenCalledWith(expect.objectContaining({ maxAgeMs: 30 * DAY }));
  });

  it('ends the access token with the sign-in when that comes first', async () => {
    const { service, repository, jwt } = await fixture();
    const sessionEnd = new Date(Date.now() + 60_000);
    repository.exchange.mockResolvedValue({ session: user, refresh: { expiresAt: sessionEnd }, tokenIndex: 1 });
    const result = await service.refresh('a'.repeat(64), 1, 2, 9);
    const { exp } = jwt.decode<{ exp: number }>(result.accessToken);
    expect(exp * 1000).toBeLessThanOrEqual(sessionEnd.getTime());
    expect(new Date(result.accessTokenExpiresAt).getTime()).toBeLessThanOrEqual(sessionEnd.getTime());
  });

  it('uses a keyed, domain-separated successor rather than a publicly computable hash', () => {
    const token = 'a'.repeat(64);
    expect(nextRefreshToken(token, secret)).not.toBe(hashRefreshToken(token));
    expect(nextRefreshToken(token, secret)).not.toBe(nextRefreshToken(token, 'another-secret'));
  });
});
