import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Reflector } from '@nestjs/core';
import { Request, Response } from 'express';
import {
  ensureRequestContext,
  readClientIp,
  readRequestId,
  readRequestPath,
  RequestWithContext
} from '../infrastructure/operational/request-context';
import { SecurityEventLogger } from '../infrastructure/operational/security-event.logger';
import { PrismaService } from '../prisma/prisma.service';
import { AuthenticatedUser } from './authenticated-user.interface';
import { AuthenticatedWorkspaceResolver } from './authenticated-workspace-resolver';
import { getAccessTokenSecret } from './jwt-config';
import { IS_PUBLIC_KEY } from './public.decorator';
import {
  canWriteWorkspace,
  WorkspaceWriteScope
} from './workspace-write.policy';

type JwtAccessPayload = {
  sub: string;
  email?: string;
  sid?: string;
  type?: 'access';
};

type AuthenticatedRequest = Request & {
  user?: AuthenticatedUser;
  authSessionId?: string;
};

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwtService: JwtService,
    private readonly prisma: PrismaService,
    private readonly authenticatedWorkspaceResolver: AuthenticatedWorkspaceResolver,
    private readonly securityEvents: SecurityEventLogger
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass()
    ]);

    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const response = context.switchToHttp().getResponse<Response>();
    ensureRequestContext(request, response);
    const token = this.extractBearerToken(request.headers.authorization);

    if (!token) {
      this.logAccessDenied(request, 'missing_bearer_token');
      throw new UnauthorizedException('Missing bearer token');
    }

    const resolved = await this.resolveUser(token, request);
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
      const scope = this.reflector.getAllAndOverride(WorkspaceWriteScope, [
        context.getHandler(),
        context.getClass()
      ]);
      const workspace = resolved.user.currentWorkspace;
      const independent =
        scope === 'account' ||
        (scope === 'system' && resolved.user.isSystemAdmin);
      if (
        !independent &&
        (!workspace || !canWriteWorkspace(workspace.tenant, workspace.ledger))
      ) {
        this.logAccessDenied(request, 'workspace_read_only', resolved.user.id);
        throw new ForbiddenException(
          '활성 또는 체험 중인 사업장의 활성 원화 장부에서만 변경할 수 있습니다.'
        );
      }
    }
    request.user = resolved.user;
    request.authSessionId = resolved.sessionId;
    return true;
  }

  private extractBearerToken(
    authorization: string | string[] | undefined
  ): string | null {
    if (typeof authorization !== 'string') {
      return null;
    }

    const [scheme, token] = authorization.trim().split(/\s+/);
    if (scheme?.toLowerCase() !== 'bearer' || !token) {
      return null;
    }

    return token;
  }

  private async resolveUser(
    token: string,
    request: RequestWithContext
  ): Promise<{ user: AuthenticatedUser; sessionId: string }> {
    let payload: JwtAccessPayload;

    try {
      payload = await this.jwtService.verifyAsync<JwtAccessPayload>(token, {
        secret: getAccessTokenSecret()
      });
    } catch {
      this.logAccessDenied(request, 'invalid_access_token');
      throw new UnauthorizedException('Invalid access token');
    }

    if (!payload.sub || !payload.sid || payload.type !== 'access') {
      this.logAccessDenied(request, 'invalid_access_token');
      throw new UnauthorizedException('Invalid access token');
    }

    const session = await this.prisma.authSession.findUnique({
      where: { id: payload.sid }
    });

    if (
      !session ||
      session.userId !== payload.sub ||
      session.revokedAt ||
      session.expiresAt.getTime() <= Date.now()
    ) {
      this.logAccessDenied(request, 'session_not_active', payload.sub);
      throw new UnauthorizedException('Invalid access token');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        email: true,
        name: true,
        status: true,
        isSystemAdmin: true
      }
    });

    if (!user) {
      this.logAccessDenied(request, 'user_not_found', payload.sub);
      throw new UnauthorizedException('User not found');
    }

    if (user.status !== 'ACTIVE') {
      this.logAccessDenied(request, 'user_not_active', payload.sub);
      throw new UnauthorizedException('User not active');
    }

    return {
      user: await this.authenticatedWorkspaceResolver.buildAuthenticatedUser(
        {
          id: user.id,
          email: user.email,
          name: user.name,
          ...(user.isSystemAdmin ? { isSystemAdmin: true } : {})
        },
        {
          tenantId: session.supportTenantId,
          ledgerId: session.supportLedgerId,
          startedAt: session.supportStartedAt
        },
        {
          tenantId: session.currentTenantId,
          ledgerId: session.currentLedgerId
        }
      ),
      sessionId: session.id
    };
  }

  private logAccessDenied(
    request: RequestWithContext,
    reason: string,
    userId?: string
  ): void {
    this.securityEvents.warn('auth.access_denied', {
      requestId: readRequestId(request),
      clientIp: readClientIp(request),
      path: readRequestPath(request),
      reason,
      userId
    });
  }
}
