import type { AuthenticatedUser } from '@personal-erp/contracts';

// 장부가 같더라도 지원 모드와 권한이 바뀌면 이전 데이터와 편집 상태를 버립니다.
export function readSessionCacheScope(user: AuthenticatedUser | null) {
  if (!user) {
    return 'anonymous';
  }

  const workspace = user.currentWorkspace;
  return JSON.stringify([
    user.id,
    user.isSystemAdmin === true,
    workspace?.tenant.id,
    workspace?.tenant.status,
    workspace?.ledger?.id,
    workspace?.ledger?.status,
    workspace?.ledger?.baseCurrency,
    workspace?.membership.id,
    workspace?.membership.role,
    workspace?.membership.status,
    workspace?.supportContext?.enabled === true
  ]);
}

export function readWorkspaceAccess(user: AuthenticatedUser | null) {
  const workspace = user?.currentWorkspace;
  const role =
    workspace?.ledger?.status === 'ACTIVE' &&
    workspace.ledger.baseCurrency === 'KRW' &&
    workspace.membership.status === 'ACTIVE' &&
    (workspace.tenant.status === 'ACTIVE' ||
      workspace.tenant.status === 'TRIAL')
      ? workspace.membership.role
      : null;
  const canManage = role === 'OWNER' || role === 'MANAGER';
  return { canManage, canEdit: canManage || role === 'EDITOR' };
}
