import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { type ConfigType } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { randomBytes } from 'crypto';
import { SessionEndCode, type AuthClientOptions, type AuthenticationMethod, type NativeCredentials } from '@bookorbit/types';
import { authConfig } from '../../config/config';
import { AuthSessionRepository, SESSION_MAX_AGE_REACHED, type OidcSessionInput } from './auth-session.repository';
import { hashRefreshToken, nextRefreshToken } from './refresh-token.utils';
import ms, { type StringValue } from 'ms';

const DAY_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class AuthSessionService {
  constructor(
    private readonly repository: AuthSessionRepository,
    private readonly jwt: JwtService,
    @Inject(authConfig.KEY) private readonly config: ConfigType<typeof authConfig>,
  ) {}

  /** The sliding refresh window from `base`, before the absolute session lifetime caps it. */
  expiry(base = new Date()) {
    return new Date(base.getTime() + ms(this.config.jwtRefreshExpiresIn as StringValue));
  }

  /** Sessions signed in before this are past the absolute lifetime, whatever their stored expiry says. */
  oldestAllowedStart(now = new Date()) {
    return new Date(now.getTime() - this.config.sessionMaxAgeMs);
  }

  async issue(
    userId: number,
    tokenVersion: number,
    authenticationMethod: AuthenticationMethod,
    options: AuthClientOptions = {},
    oidc?: OidcSessionInput,
  ) {
    const refreshToken = randomBytes(32).toString('hex');
    const now = new Date();
    const session = await this.repository.create(
      {
        userId,
        tokenVersion,
        authenticationMethod,
        clientKind: options.clientKind ?? 'web',
        deviceLabel: options.deviceLabel?.trim() || null,
        createdAt: now,
        expiresAt: new Date(Math.min(this.expiry(now).getTime(), now.getTime() + this.config.sessionMaxAgeMs)),
      },
      hashRefreshToken(refreshToken),
      oidc,
    );
    if (!session) throw new UnauthorizedException();
    return this.credentials(session, refreshToken, session.expiresAt);
  }

  async refresh(rawToken: string, userId: number, tokenVersion: number, sessionId: number) {
    const tokens = [rawToken];
    for (let hop = 0; hop < 5; hop++) tokens.push(nextRefreshToken(tokens[hop], this.config.jwtSecret));
    const now = new Date();
    const result = await this.repository.exchange({
      sessionId,
      userId,
      tokenVersion,
      tokenHashes: tokens.map(hashRefreshToken),
      now,
      expiresAt: this.expiry(now),
      graceMs: this.config.refreshRotationGraceMs,
      maxAgeMs: this.config.sessionMaxAgeMs,
    });
    if (result === SESSION_MAX_AGE_REACHED)
      throw new UnauthorizedException({
        message: 'Session reached its maximum age',
        errorCode: SessionEndCode.MAX_AGE_REACHED,
        errorMeta: { days: Math.max(1, Math.round(this.config.sessionMaxAgeMs / DAY_MS)) },
      });
    if (!result) throw new UnauthorizedException();
    return this.credentials(result.session, tokens[result.tokenIndex], result.refresh.expiresAt);
  }

  private credentials(
    session: { id: number; userId: number; tokenVersion: number; authenticationMethod: string },
    refreshToken: string,
    expiresAt: Date,
  ): NativeCredentials {
    const claims = { sub: session.userId, ver: session.tokenVersion, amr: session.authenticationMethod, sid: session.id };
    const untilRefreshEnds = expiresAt.getTime() - Date.now();
    const accessToken =
      untilRefreshEnds < ms(this.config.jwtExpiresIn as StringValue)
        ? this.jwt.sign(claims, { expiresIn: Math.max(1, Math.floor(untilRefreshEnds / 1000)) })
        : this.jwt.sign(claims);
    const { exp } = this.jwt.decode<{ exp: number }>(accessToken);
    return {
      accessToken,
      accessTokenExpiresAt: new Date(exp * 1000).toISOString(),
      refreshToken,
      refreshTokenExpiresAt: expiresAt.toISOString(),
      sessionId: session.id,
    };
  }
}
