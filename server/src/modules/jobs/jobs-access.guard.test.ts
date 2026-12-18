import { ForbiddenException, type ExecutionContext } from '@nestjs/common';

import type { RequestUser } from '../../common/types/request-user';
import type { JobAccess, JobSource } from './job-source';
import { JobSourceRegistry } from './job-source.registry';
import { JobsAccessGuard } from './jobs-access.guard';

function source(type: string, access: (user: RequestUser) => JobAccess): JobSource {
  return { type, access } as unknown as JobSource;
}

function contextFor(user: RequestUser): ExecutionContext {
  return { switchToHttp: () => ({ getRequest: () => ({ user }) }) } as unknown as ExecutionContext;
}

const member = { id: 7, active: true, isSuperuser: false, permissions: [] } as unknown as RequestUser;
const closed = { own: false, all: false };

describe('JobsAccessGuard', () => {
  it('opens the Jobs routes to an account some type lets see its own rows or everyone’s', () => {
    const registry = new JobSourceRegistry();
    registry.register(source('book-merge', () => closed));
    registry.register(source('goodreads-sync', (user) => ({ own: user.active, all: false })));
    expect(new JobsAccessGuard(registry).canActivate(contextFor(member))).toBe(true);

    const managers = new JobSourceRegistry();
    managers.register(source('book-merge', (user) => ({ own: false, all: user.isSuperuser })));
    expect(new JobsAccessGuard(managers).canActivate(contextFor({ ...member, isSuperuser: true } as RequestUser))).toBe(true);
  });

  it('refuses an account no type opens to', () => {
    const registry = new JobSourceRegistry();
    registry.register(source('book-merge', () => closed));
    expect(() => new JobsAccessGuard(registry).canActivate(contextFor(member))).toThrow(ForbiddenException);
    expect(() => new JobsAccessGuard(new JobSourceRegistry()).canActivate(contextFor(member))).toThrow(ForbiddenException);
  });
});
