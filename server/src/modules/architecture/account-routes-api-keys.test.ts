import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { Permission } from '@bookorbit/types';

import { ALLOW_API_KEY_KEY, INTERACTIVE_ONLY_KEY } from '../../common/decorators/api-key-policy.decorator';
import { PERMISSION_KEY } from '../../common/decorators/require-permission.decorator';
import { AppSettingsController } from '../app-settings/app-settings.controller';
import { UserController } from '../user/user.controller';

type Controller = { prototype: object };
type Handler = (...args: unknown[]) => unknown;

function writes(controller: Controller) {
  const prototype = controller.prototype as Record<string, Handler>;
  return Object.getOwnPropertyNames(prototype)
    .filter((name) => name !== 'constructor')
    .map((name) => prototype[name])
    .filter((handler) => {
      const method = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
      return method !== undefined && method !== RequestMethod.GET;
    })
    .map((handler) => ({
      route: `${RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler) as number]} ${Reflect.getMetadata(PATH_METADATA, handler)}`,
      permission: (Reflect.getMetadata(PERMISSION_KEY, handler) ?? Reflect.getMetadata(PERMISSION_KEY, controller)) as unknown,
      closedToKeys: Reflect.getMetadata(INTERACTIVE_ONLY_KEY, handler) === true,
      openedToKeys: Reflect.getMetadata(ALLOW_API_KEY_KEY, handler) === true,
    }));
}

const needs = (permission: unknown, wanted: Permission) => [permission].flat().includes(wanted);

describe('routes that decide who may sign in, and as what', () => {
  it('refuses an API key on every account route that writes', () => {
    const routes = [...writes(UserController), ...writes(AppSettingsController)].filter((entry) => needs(entry.permission, Permission.ManageUsers));

    expect(routes.length).toBeGreaterThan(8);
    expect(routes.filter((entry) => !entry.closedToKeys && !entry.openedToKeys).map((entry) => entry.route)).toEqual([]);
  });

  it('refuses an API key on every sign-in provider and key policy route that writes', () => {
    const routes = writes(AppSettingsController).filter((entry) => / (oidc|api-keys)/.test(entry.route));

    expect(routes.length).toBeGreaterThan(6);
    expect(routes.filter((entry) => !entry.closedToKeys && !entry.openedToKeys).map((entry) => entry.route)).toEqual([]);
  });
});
