import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { AuthService, type AuthUser, type Role } from './auth.service';

export const SESSION_COOKIE = 'afb_session';
const PUBLIC = 'afb:public';
const ROLES = 'afb:roles';

export const Public = () => SetMetadata(PUBLIC, true);
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  const req = ctx.switchToHttp().getRequest<Request & { user?: AuthUser }>();
  if (!req.user) throw new UnauthorizedException();
  return req.user;
});

function readCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

/**
 * Global guard: every route requires a session unless marked @Public().
 * Mutating requests must carry `X-AFB-CSRF: 1`; browsers cannot add custom headers to cross-site
 * form posts, so together with SameSite=Lax cookies this blocks CSRF.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly auth: AuthService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.header('x-afb-csrf') !== '1') {
      throw new ForbiddenException({ code: 'CSRF', message: 'Missing request header' });
    }
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC, [ctx.getHandler(), ctx.getClass()])) return true;

    const bearer = req.header('authorization')?.match(/^Bearer (.+)$/)?.[1];
    const token = bearer ?? readCookie(req.header('cookie'), SESSION_COOKIE);
    if (!token) throw new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Please sign in.' });
    req.user = await this.auth.verify(token);

    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES, [ctx.getHandler(), ctx.getClass()]);
    if (roles && !roles.includes(req.user.role)) throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Not allowed' });
    return true;
  }
}
