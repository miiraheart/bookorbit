import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';

import type { RequestUser } from '../../common/types/request-user';
import { JobSourceRegistry } from './job-source.registry';

/**
 * Opens the Jobs routes to anyone a registered type lets see a row, the rule the Jobs socket already
 * uses for its rooms. Each type then decides which rows and actions the viewer gets.
 */
@Injectable()
export class JobsAccessGuard implements CanActivate {
  constructor(private readonly registry: JobSourceRegistry) {}

  canActivate(context: ExecutionContext): boolean {
    const user = context.switchToHttp().getRequest<{ user: RequestUser }>().user;
    if (this.registry.opensFor(user)) return true;
    throw new ForbiddenException('No job is open to this account');
  }
}
