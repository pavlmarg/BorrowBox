import { HttpStatus, Injectable, type ExecutionContext } from '@nestjs/common';
import { JwtAuthGuard, type AuthUser } from '@borrowbox/auth';
import { adminAccess } from '@borrowbox/contracts';
import { apiError } from '../http/api-error';

/**
 * `/admin/*` (ADR-0031): a valid token, then an admin who signed in within
 * 30 minutes. The services check the same again (`RpcAdminGuard`); this
 * only spares them calls that would be refused anyway.
 */
@Injectable()
export class AdminGuard extends JwtAuthGuard {
  override async canActivate(context: ExecutionContext): Promise<boolean> {
    await super.canActivate(context);
    const user = context.switchToHttp().getRequest<{ user?: AuthUser }>().user;
    const access = user ? adminAccess(user) : 'FORBIDDEN';
    if (access === 'OK') return true;
    throw access === 'FORBIDDEN'
      ? apiError(HttpStatus.FORBIDDEN, 'FORBIDDEN', 'Admins only')
      : apiError(
          HttpStatus.FORBIDDEN,
          'REAUTHENTICATION_REQUIRED',
          'Sign in again to continue',
        );
  }
}
